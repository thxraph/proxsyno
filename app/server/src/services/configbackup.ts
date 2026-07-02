/**
 * Config export / import (disaster recovery).
 *
 * Export builds a gzip tar of everything proxsyno owns — the whole config dir
 * (JSON state, secrets env, TLS certs) plus the system smb.conf and NFS exports
 * it edits — and streams it to the client. Import validates and restores such a
 * tarball back into place. A service restart is required to pick up the change;
 * we NEVER restart automatically.
 *
 * Security (this is the risky half — see CLAUDE.md rule #1 and #2):
 *  - tar is always invoked with an ARGS ARRAY (never a shell string).
 *  - Every member of an uploaded archive is validated BEFORE extraction:
 *      · must be a relative path (no leading "/") within an allowed prefix,
 *      · must contain no ".." segment or NUL,
 *      · must be a regular file or directory (symlink/hardlink/device members,
 *        which could redirect extraction outside the temp dir, are refused).
 *  - Extraction goes to a throwaway temp dir; only then are the validated,
 *    allowed paths moved into place. The archive is never extracted straight to /.
 */
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { spawn } from "node:child_process";
import type { Response } from "express";
import { config } from "../config.js";
import { ApiError } from "../util/errors.js";
import { run, CommandNotFoundError } from "../util/exec.js";

/** Manifest placed at the archive root (informational; skipped on import). */
export const MANIFEST_NAME = "proxsyno-backup-manifest.json";

/** Max size accepted for an uploaded import archive. */
export const IMPORT_MAX_BYTES = 256 * 1024 * 1024;

const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

interface BackupSource {
  /** Absolute path on disk. */
  abs: string;
  /** Path relative to "/" as it appears in the archive, e.g. "etc/proxsyno". */
  rel: string;
  kind: "dir" | "file";
}

/** Absolute path -> its archive-relative (to "/") form. */
function relFromRoot(abs: string): string {
  return path.relative("/", path.resolve(abs));
}

/**
 * The paths a backup includes, derived entirely from config.ts so there is a
 * single source of truth: the whole managed config dir (recursive) plus the two
 * system files proxsyno edits (smb.conf, /etc/exports).
 */
export function backupSources(): BackupSource[] {
  return [
    { abs: config.configDir, rel: relFromRoot(config.configDir), kind: "dir" },
    { abs: config.smbConfPath, rel: relFromRoot(config.smbConfPath), kind: "file" },
    { abs: config.nfsExportsPath, rel: relFromRoot(config.nfsExportsPath), kind: "file" },
  ];
}

/** Archive-relative prefixes an imported entry is allowed to fall under. */
export function allowedPrefixes(): string[] {
  return backupSources().map((s) => s.rel);
}

/**
 * True if a tar member path is safe to restore: a relative path (no leading
 * slash), free of any ".." segment or NUL, that resolves within one of the
 * allowed prefixes — or is the manifest at the archive root. Pure; unit-tested.
 */
export function isSafeTarEntry(entry: string, prefixes: readonly string[]): boolean {
  if (!entry) return false;
  if (entry.includes("\0")) return false;
  // Absolute paths would let tar escape the -C directory.
  if (entry.startsWith("/")) return false;
  // Normalise: drop a leading "./", collapse slashes, drop a trailing "/".
  const norm = entry.replace(/^\.\//, "").replace(/\/+/g, "/").replace(/\/+$/, "");
  if (!norm) return false;
  // Any ".." segment is a traversal attempt.
  if (norm.split("/").some((seg) => seg === "..")) return false;
  // The manifest lives at the archive root and is informational.
  if (norm === MANIFEST_NAME) return true;
  return prefixes.some((p) => norm === p || norm.startsWith(`${p}/`));
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/**
 * Stream a gzip tar of the config to `res` as a file download. tar reads from
 * "/" so members are relative and the archive is portable; sources that don't
 * exist are skipped (tar errors on a missing member). A manifest is appended.
 */
export async function streamConfigExport(res: Response): Promise<void> {
  const present: string[] = [];
  for (const s of backupSources()) {
    try {
      await fs.access(s.abs);
      present.push(s.rel);
    } catch {
      /* absent — leave it out */
    }
  }

  const manifestDir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-backup-"));
  const manifest = {
    tool: "proxsyno",
    version: config.version,
    createdAt: new Date().toISOString(),
    includes: present,
  };
  await fs.writeFile(path.join(manifestDir, MANIFEST_NAME), JSON.stringify(manifest, null, 2));

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/gzip");
  res.setHeader("Content-Disposition", `attachment; filename="proxsyno-config-${stamp}.tar.gz"`);

  // ARGS ARRAY — no shell. `-C /` then the relative members; `-C manifestDir`
  // appends the manifest at the archive root.
  const args = [
    "-czf",
    "-",
    "--numeric-owner",
    "-C",
    "/",
    ...present,
    "-C",
    manifestDir,
    MANIFEST_NAME,
  ];
  const child = spawn("tar", args, { stdio: ["ignore", "pipe", "pipe"] });

  let stderr = "";
  child.stderr.on("data", (d: Buffer) => {
    stderr += d.toString("utf8");
  });
  child.stdout.pipe(res);

  await new Promise<void>((resolve) => {
    child.on("error", (err) => {
      if (!res.headersSent) {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: { code: "internal_error", message: `tar failed: ${msg}` } });
      } else {
        res.end();
      }
      resolve();
    });
    child.on("close", (code) => {
      if (code !== 0 && !res.headersSent) {
        res
          .status(500)
          .json({ error: { code: "internal_error", message: `tar exited ${code}: ${stderr.trim()}` } });
      } else {
        res.end();
      }
      resolve();
    });
    // Client hung up — kill tar so it can't linger.
    res.on("close", () => {
      child.kill();
      resolve();
    });
  }).finally(() => {
    void fs.rm(manifestDir, { recursive: true, force: true });
  });
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface ImportResult {
  /** Absolute paths that were restored. */
  restored: string[];
  restartRequired: true;
}

/** Atomically replace a single file: copy alongside the target, then rename. */
async function restoreFile(src: string, dest: string): Promise<void> {
  const dir = path.dirname(dest);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.proxsyno-restore-${process.pid}-${Date.now()}`);
  await fs.copyFile(src, tmp);
  await fs.rename(tmp, dest);
}

/**
 * Atomically swap a directory into place: move the current one aside, rename the
 * new one in, then drop the old copy. Restores the original on failure. Falls
 * back to a recursive copy if src and dest are on different filesystems.
 */
async function restoreDir(src: string, dest: string): Promise<void> {
  const backup = `${dest}.bak-${Date.now()}`;
  let movedAside = false;
  try {
    await fs.rename(dest, backup);
    movedAside = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  try {
    await fs.rename(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EXDEV") {
      await fs.cp(src, dest, { recursive: true });
    } else {
      if (movedAside) await fs.rename(backup, dest).catch(() => {});
      throw err;
    }
  }
  if (movedAside) await fs.rm(backup, { recursive: true, force: true });
}

/**
 * Validate an uploaded gzip-tar and restore the proxsyno config it contains.
 * Throws ApiError (400) on any malformed/unsafe archive. Does NOT restart.
 */
export async function importConfigArchive(tarballPath: string): Promise<ImportResult> {
  // 1. Gzip magic bytes.
  const fd = await fs.open(tarballPath, "r");
  try {
    const head = Buffer.alloc(2);
    await fd.read(head, 0, 2, 0);
    if (!head.equals(GZIP_MAGIC)) {
      throw ApiError.badRequest("Not a gzip archive (bad magic bytes)");
    }
  } finally {
    await fd.close();
  }

  const prefixes = allowedPrefixes();

  // 2. List member names and reject if any is unsafe — BEFORE extracting.
  let listing;
  try {
    listing = await run("tar", ["-tzf", tarballPath], { timeoutMs: 60_000 });
  } catch (err) {
    if (err instanceof CommandNotFoundError) throw ApiError.internal("tar not found");
    throw ApiError.badRequest(
      "Could not read archive: " + (err instanceof Error ? err.message : String(err)),
    );
  }
  const entries = listing.stdout.split("\n").map((l) => l.replace(/\r$/, "")).filter(Boolean);
  if (entries.length === 0) throw ApiError.badRequest("Archive is empty");
  for (const e of entries) {
    if (!isSafeTarEntry(e, prefixes)) {
      throw ApiError.badRequest(`Refusing unsafe archive entry: ${e}`);
    }
  }

  // 3. Reject anything but regular files ("-") and directories ("d"). The type
  //    is column 0 of the verbose listing, so paths-with-spaces don't confuse it.
  //    A symlink/hardlink member could redirect extraction outside the temp dir.
  const verbose = await run("tar", ["-tzvf", tarballPath], { timeoutMs: 60_000 });
  for (const line of verbose.stdout.split("\n")) {
    if (!line.trim()) continue;
    const type = line[0];
    if (type !== "-" && type !== "d") {
      throw ApiError.badRequest(
        "Archive contains a non-regular member (symlink/hardlink/device) — refused",
      );
    }
  }

  // 4. Extract into a throwaway dir on the SAME filesystem as the config dir so
  //    the final moves are atomic renames, then move validated paths into place.
  const parent = path.dirname(path.resolve(config.configDir));
  const workDir = await fs.mkdtemp(path.join(parent, ".proxsyno-import-"));
  try {
    await run("tar", ["-xzf", tarballPath, "-C", workDir, "--no-same-owner"], {
      timeoutMs: 120_000,
    });

    const restored: string[] = [];
    for (const s of backupSources()) {
      const src = path.join(workDir, s.rel);
      try {
        await fs.access(src);
      } catch {
        continue; // not present in this archive
      }
      if (s.kind === "dir") await restoreDir(src, s.abs);
      else await restoreFile(src, s.abs);
      restored.push(s.abs);
    }
    if (restored.length === 0) {
      throw ApiError.badRequest("Archive contained no restorable proxsyno config");
    }
    return { restored, restartRequired: true };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
