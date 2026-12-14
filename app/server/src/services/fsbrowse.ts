/**
 * Path-jailed file browser. Security rule #2: every path the client supplies is
 * resolved and its realpath verified to stay inside `config.filesRoot`. We
 * reject `..` traversal and refuse to follow symlinks that escape the jail.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { ApiError } from "../util/errors.js";

const ROOT = config.filesRoot;

export interface DirEntry {
  name: string;
  type: "file" | "dir" | "symlink";
  sizeBytes: number;
  mtimeMs: number;
  mode: number;
}

export interface DirListing {
  path: string;
  entries: DirEntry[];
}

export interface SearchHit extends DirEntry {
  /** Absolute path of the hit inside the jail. */
  path: string;
}

export interface SearchResult {
  path: string;
  query: string;
  hits: SearchHit[];
  /** True when the walk hit a result/scan cap before finishing. */
  truncated: boolean;
}

// Caps keep a search over a huge tree bounded: stop after this many hits, and
// never scan more than this many entries total (protects against pathological
// deep trees). Both surface as `truncated`.
const MAX_HITS = 500;
const MAX_SCANNED = 50_000;

/** True if `child` is the same as or nested under `parent`. */
export function isInside(parent: string, child: string): boolean {
  if (child === parent) return true;
  const withSep = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child.startsWith(withSep);
}

/**
 * Resolve a client path to an absolute path INSIDE the jail without touching the
 * filesystem. Rejects traversal that lands outside the root. Used for ops that
 * may target a not-yet-existing path (mkdir, upload, rename target).
 */
export function resolveInsideJail(clientPath: string): string {
  if (typeof clientPath !== "string" || clientPath.length === 0) {
    throw ApiError.badRequest("path is required");
  }
  if (clientPath.includes("\0")) {
    throw ApiError.badRequest("path contains a null byte");
  }

  // Treat the path as relative to ROOT when not absolute; if absolute, it must
  // already be within ROOT. path.resolve collapses any "." / ".." segments.
  const candidate = path.isAbsolute(clientPath)
    ? path.resolve(clientPath)
    : path.resolve(ROOT, clientPath);

  if (!isInside(ROOT, candidate)) {
    throw ApiError.forbidden("Path escapes the file browser root");
  }
  return candidate;
}

/**
 * Like resolveInsideJail, but also verifies the REAL path (after following any
 * symlinks) is still inside the jail. Used for ops on existing targets so a
 * symlink inside the jail can't point out of it.
 */
export async function resolveExistingInsideJail(clientPath: string): Promise<string> {
  const candidate = resolveInsideJail(clientPath);
  let real: string;
  try {
    real = await fs.realpath(candidate);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw ApiError.notFound("Path does not exist");
    }
    throw err;
  }
  if (!isInside(ROOT, real)) {
    throw ApiError.forbidden("Path resolves outside the file browser root (symlink escape)");
  }
  return real;
}

/**
 * Resolve the PARENT of a target that may not exist yet (for mkdir/rename/upload).
 * The parent must already exist and pass the realpath jail check; the basename is
 * then appended. Prevents symlinked parents from escaping the jail.
 */
export async function resolveParentInsideJail(clientPath: string): Promise<string> {
  const candidate = resolveInsideJail(clientPath);
  const parent = path.dirname(candidate);
  const base = path.basename(candidate);
  if (!base || base === "." || base === "..") {
    throw ApiError.badRequest("Invalid target name");
  }
  let realParent: string;
  try {
    realParent = await fs.realpath(parent);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw ApiError.notFound("Parent directory does not exist");
    }
    throw err;
  }
  if (!isInside(ROOT, realParent)) {
    throw ApiError.forbidden("Parent resolves outside the file browser root");
  }
  return path.join(realParent, base);
}

/**
 * Resolve an existing ENTRY for ops on the entry itself (delete, rename/move
 * source): the parent's realpath must be inside the jail, but the final
 * component is NOT followed, so a symlink is acted on as a link (never its
 * target — and a link pointing out of the jail can still be removed). Returns
 * ROOT for the root itself so callers can refuse it.
 */
export async function resolveEntryInsideJail(clientPath: string): Promise<string> {
  if (resolveInsideJail(clientPath) === ROOT) return ROOT;
  const entry = await resolveParentInsideJail(clientPath);
  try {
    await fs.lstat(entry);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw ApiError.notFound("Path does not exist");
    }
    throw err;
  }
  return entry;
}

function classify(stats: import("node:fs").Stats | import("node:fs").Dirent): "file" | "dir" | "symlink" {
  if (stats.isSymbolicLink()) return "symlink";
  if (stats.isDirectory()) return "dir";
  return "file";
}

export async function listDir(clientPath: string): Promise<DirListing> {
  const dir = await resolveExistingInsideJail(clientPath);
  const st = await fs.stat(dir);
  if (!st.isDirectory()) {
    throw ApiError.badRequest("Path is not a directory");
  }

  const dirents = await fs.readdir(dir, { withFileTypes: true });
  const entries: DirEntry[] = await Promise.all(
    dirents.map(async (d): Promise<DirEntry> => {
      const full = path.join(dir, d.name);
      try {
        // lstat so we report symlinks as symlinks rather than their target.
        const s = await fs.lstat(full);
        return {
          name: d.name,
          type: classify(s),
          sizeBytes: s.size,
          mtimeMs: Math.round(s.mtimeMs),
          mode: s.mode & 0o7777,
        };
      } catch {
        // Unreadable entry (e.g. permission) — surface name with zeros.
        return { name: d.name, type: "file", sizeBytes: 0, mtimeMs: 0, mode: 0 };
      }
    }),
  );

  // Directories first, then case-insensitive name order.
  entries.sort((a, b) => {
    if (a.type === "dir" && b.type !== "dir") return -1;
    if (a.type !== "dir" && b.type === "dir") return 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return { path: dir, entries };
}

/**
 * Recursively search under `clientPath` for entries whose name contains `query`
 * (case-insensitive substring). Symlinks are never followed — a symlinked
 * directory could point out of the jail or form a cycle — so the walk stays
 * jailed by construction and cannot loop. Bounded by MAX_HITS / MAX_SCANNED.
 */
export async function searchDir(clientPath: string, query: string): Promise<SearchResult> {
  const base = await resolveExistingInsideJail(clientPath);
  const st = await fs.stat(base);
  if (!st.isDirectory()) {
    throw ApiError.badRequest("Search path is not a directory");
  }

  const needle = query.toLowerCase();
  const hits: SearchHit[] = [];
  let scanned = 0;
  let truncated = false;

  // Iterative BFS over a queue of directories to avoid deep recursion.
  const queue: string[] = [base];
  while (queue.length > 0) {
    if (hits.length >= MAX_HITS || scanned >= MAX_SCANNED) {
      truncated = true;
      break;
    }
    const dir = queue.shift()!;
    let dirents: import("node:fs").Dirent[];
    try {
      dirents = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable dir (permission/race) — skip it
    }
    for (const d of dirents) {
      scanned++;
      const full = path.join(dir, d.name);
      let s: import("node:fs").Stats;
      try {
        s = await fs.lstat(full);
      } catch {
        continue;
      }
      const type = classify(s);
      if (d.name.toLowerCase().includes(needle)) {
        hits.push({
          name: d.name,
          type,
          sizeBytes: s.size,
          mtimeMs: Math.round(s.mtimeMs),
          mode: s.mode & 0o7777,
          path: full,
        });
        if (hits.length >= MAX_HITS) {
          truncated = true;
          break;
        }
      }
      // Descend into real subdirectories only (never symlinks).
      if (type === "dir") queue.push(full);
    }
  }

  hits.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
  return { path: base, query, hits, truncated };
}

/** Resolve a file for download, returning its absolute path + basename. */
export async function resolveFileForDownload(
  clientPath: string,
): Promise<{ absPath: string; filename: string }> {
  const abs = await resolveExistingInsideJail(clientPath);
  const st = await fs.stat(abs);
  if (st.isDirectory()) {
    throw ApiError.badRequest("Cannot download a directory");
  }
  return { absPath: abs, filename: path.basename(abs) };
}

/**
 * Resolve a file for preview: like download, but also returns the on-disk size so
 * the route can enforce per-kind caps (text truncation / PDF refusal) without a
 * second stat. Jail + symlink checks are identical to download's.
 */
export async function resolveFileForPreview(
  clientPath: string,
): Promise<{ absPath: string; filename: string; sizeBytes: number }> {
  const abs = await resolveExistingInsideJail(clientPath);
  const st = await fs.stat(abs);
  if (st.isDirectory()) {
    throw ApiError.badRequest("Cannot preview a directory");
  }
  return { absPath: abs, filename: path.basename(abs), sizeBytes: st.size };
}

/** Resolve a directory the client wants to upload INTO (must exist). */
export async function resolveUploadDir(clientPath: string): Promise<string> {
  const dir = await resolveExistingInsideJail(clientPath);
  const st = await fs.stat(dir);
  if (!st.isDirectory()) {
    throw ApiError.badRequest("Upload target is not a directory");
  }
  return dir;
}

export async function makeDir(clientPath: string): Promise<string> {
  const target = await resolveParentInsideJail(clientPath);
  try {
    await fs.mkdir(target, { recursive: false, mode: 0o755 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      throw ApiError.conflict("Directory already exists");
    }
    throw err;
  }
  return target;
}

export async function deletePath(clientPath: string): Promise<void> {
  // The entry itself, not its realpath: deleting a symlink removes the link.
  const target = await resolveEntryInsideJail(clientPath);
  if (target === ROOT) {
    throw ApiError.forbidden("Refusing to delete the file browser root");
  }
  // recursive + force handles both files and directory trees, still jailed.
  await fs.rm(target, { recursive: true, force: true });
}

export async function copyPath(fromClient: string, toClient: string): Promise<{ from: string; to: string }> {
  const from = await resolveExistingInsideJail(fromClient);
  if (from === ROOT) {
    throw ApiError.forbidden("Refusing to copy the file browser root");
  }
  const to = await resolveParentInsideJail(toClient);
  try {
    // recursive handles dirs; errorOnExist refuses to clobber an existing target
    // (force:false is required for errorOnExist to fire).
    await fs.cp(from, to, { recursive: true, errorOnExist: true, force: false });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ERR_FS_CP_EEXIST" || code === "EEXIST") {
      throw ApiError.conflict("Target already exists");
    }
    if (code === "ERR_FS_CP_EINVAL") {
      throw ApiError.badRequest("Cannot copy a folder into itself");
    }
    throw err;
  }
  return { from, to };
}

/**
 * Validate a zip selection: `baseClient` must be an existing jailed directory and
 * every `name` a direct child of it (no slashes / traversal) whose realpath is
 * still inside the jail. Returns the resolved base dir + the vetted names so the
 * route can spawn `zip` with `cwd=baseDir` and relative names. `zip -y` stores
 * nested symlinks as links (never follows them), so no content escapes the jail.
 */
export async function resolveZipSelection(
  baseClient: string,
  names: string[],
): Promise<{ baseDir: string; names: string[] }> {
  const baseDir = await resolveExistingInsideJail(baseClient);
  const st = await fs.stat(baseDir);
  if (!st.isDirectory()) {
    throw ApiError.badRequest("Zip base is not a directory");
  }
  if (names.length === 0) {
    throw ApiError.badRequest("No items selected");
  }
  for (const name of names) {
    if (!name || name === "." || name === ".." || name.includes("/") || name.includes("\0")) {
      throw ApiError.badRequest("Invalid item name in selection");
    }
    // Defence-in-depth against argv injection: a name beginning with "-" could be
    // parsed by `zip` as an option (the route also passes a `--` terminator).
    if (name.startsWith("-")) {
      throw ApiError.badRequest("Item name may not start with '-'");
    }
    // Confirms the child exists and its realpath stays inside the jail.
    await resolveExistingInsideJail(path.join(baseDir, name));
  }
  return { baseDir, names };
}

export async function renamePath(fromClient: string, toClient: string): Promise<{ from: string; to: string }> {
  // The entry itself, not its realpath: renaming a symlink renames the link.
  const from = await resolveEntryInsideJail(fromClient);
  if (from === ROOT) {
    throw ApiError.forbidden("Refusing to rename the file browser root");
  }
  const to = await resolveParentInsideJail(toClient);
  // Renaming to its own name is a no-op.
  if (to === from) return { from, to };
  if (isInside(from, to)) {
    throw ApiError.badRequest("Cannot move a folder into itself");
  }
  // rename(2) silently replaces an existing file, so check first (lstat: a
  // dangling symlink at the target still counts as existing). The same inode
  // at a case-variant `to` is the source itself — a case-only rename on a
  // case-insensitive FS. (Two hard links with different names stay a conflict:
  // rename(2) between them would silently do nothing.)
  const toStat = await fs.lstat(to).catch(() => null);
  if (toStat) {
    const fromStat = await fs.lstat(from);
    // On a case-sensitive FS, `to` may be a separate hard link whose name
    // differs only in case: it's literally listed, so it's a real conflict.
    const sameEntry =
      toStat.dev === fromStat.dev &&
      toStat.ino === fromStat.ino &&
      from.toLowerCase() === to.toLowerCase() &&
      !(await fs.readdir(path.dirname(to))).includes(path.basename(to));
    if (!sameEntry) {
      throw ApiError.conflict("Target already exists");
    }
  }
  try {
    await fs.rename(from, to);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "ENOTEMPTY") {
      throw ApiError.conflict("Target already exists");
    }
    if (code === "EINVAL") {
      throw ApiError.badRequest("Cannot move a folder into itself");
    }
    throw err;
  }
  return { from, to };
}
