/**
 * SMB (smb.conf) and NFS (/etc/exports) share management.
 *
 * smb.conf is only ever edited INSIDE per-share delimited markers:
 *   # >>> proxsyno managed: <name>
 *   ...[name]...
 *   # <<< proxsyno managed: <name>
 * so hand-written sections are never clobbered. Every write is validated with
 * `testparm -s` and rolled back to the previous content on failure.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { ApiError } from "../util/errors.js";
import { run, CommandNotFoundError } from "../util/exec.js";

// Serialise read-modify-write cycles per config file so concurrent share
// mutations can't lose each other's updates.
const SMB_LOCK = "smb.conf";
const NFS_LOCK = "/etc/exports";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SmbShare {
  name: string;
  path: string;
  comment?: string;
  readOnly: boolean;
  guestOk: boolean;
  validUsers: string[];
  /** Users/groups forced to read-only even when the share is writable (`read list`). */
  readList: string[];
  /** When true, deletions go to a `.recycle` bin via vfs_recycle instead of vanishing. */
  recycle: boolean;
  /** When true, advertise the share to macOS Time Machine via the fruit VFS. */
  timeMachine: boolean;
  /**
   * Optional soft usage limit in bytes (0/undefined = none). Advisory only:
   * surfaced as a usage bar / over-limit warning and NOT enforced by the kernel
   * or filesystem. Persisted as a `# proxsyno:quota-bytes = N` comment inside the
   * managed marker block (testparm ignores comments).
   */
  quotaBytes?: number;
  /** true if inside proxsyno markers (editable); false for hand-authored shares. */
  managed: boolean;
}

export interface NfsClient {
  host: string;
  options: string;
}

export interface NfsExport {
  path: string;
  clients: NfsClient[];
}

export interface SharesResponse {
  smb: SmbShare[];
  nfs: NfsExport[];
}

const MARK_START = (name: string): string => `# >>> proxsyno managed: ${name}`;
const MARK_END = (name: string): string => `# <<< proxsyno managed: ${name}`;

// ---------------------------------------------------------------------------
// smb.conf rendering / parsing
// ---------------------------------------------------------------------------

/** Render a single managed block for a share. */
export function renderSmbBlock(s: SmbShare): string {
  const lines: string[] = [];
  lines.push(MARK_START(s.name));
  lines.push(`[${s.name}]`);
  lines.push(`   path = ${s.path}`);
  if (s.comment) lines.push(`   comment = ${s.comment}`);
  lines.push(`   read only = ${s.readOnly ? "yes" : "no"}`);
  lines.push(`   guest ok = ${s.guestOk ? "yes" : "no"}`);
  lines.push("   browseable = yes");
  if (s.validUsers.length > 0) {
    lines.push(`   valid users = ${s.validUsers.join(", ")}`);
  }
  if (s.readList.length > 0) {
    lines.push(`   read list = ${s.readList.join(", ")}`);
  }
  // `vfs objects` must be a SINGLE line — Samba only honours the last one — so
  // collect the modules for every enabled feature and emit one directive.
  const vfsObjects: string[] = [];
  if (s.timeMachine) vfsObjects.push("catia", "fruit", "streams_xattr");
  if (s.recycle) vfsObjects.push("recycle");
  if (vfsObjects.length > 0) {
    lines.push(`   vfs objects = ${vfsObjects.join(" ")}`);
  }
  if (s.timeMachine) {
    // fruit: expose the share as an Apple Time Capsule so macOS offers it as a
    // Time Machine backup target.
    lines.push("   fruit:time machine = yes");
    lines.push("   fruit:metadata = stream");
    lines.push("   fruit:model = TimeCapsule");
  }
  if (s.recycle) {
    // vfs_recycle: deleted files move to <share>/.recycle, keeping the tree and
    // versioned copies so the Files-app recycle browser can restore them.
    lines.push("   recycle:repository = .recycle");
    lines.push("   recycle:keeptree = yes");
    lines.push("   recycle:versions = yes");
    lines.push("   recycle:touch = no");
    lines.push("   recycle:exclude_dir = .recycle");
  }
  // Soft quota is proxsyno metadata, not a Samba directive — store it as a comment
  // so it round-trips through the managed block without upsetting testparm.
  if (s.quotaBytes && s.quotaBytes > 0) {
    lines.push(`   # proxsyno:quota-bytes = ${s.quotaBytes}`);
  }
  lines.push(MARK_END(s.name));
  return lines.join("\n");
}

/** Read smb.conf, returning "" if it does not exist yet. */
async function readSmbConf(): Promise<string> {
  try {
    return await fs.readFile(config.smbConfPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

/**
 * Match a marker as a WHOLE line, so share "foo" never matches the markers of
 * "foobar" (a bare indexOf would).
 */
function markerLineRe(marker: string): RegExp {
  return new RegExp(`^${marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]*$`, "m");
}

/** [start, end) of a managed share's block (markers included), or null if absent. */
function managedBlockRange(content: string, name: string): [number, number] | null {
  const start = markerLineRe(MARK_START(name)).exec(content);
  if (!start) return null;
  const end = markerLineRe(MARK_END(name)).exec(content.slice(start.index));
  if (!end) return null;
  return [start.index, start.index + end.index + end[0].length];
}

/** Remove a managed block (and its trailing newline) from content. */
function removeManagedBlock(content: string, name: string): string {
  const range = managedBlockRange(content, name);
  if (!range) return content;
  // Also swallow a trailing newline, and the blank separator line upsert put
  // before the block, so repeated create/delete doesn't accumulate blank lines.
  const end = content[range[1]] === "\n" ? range[1] + 1 : range[1];
  let before = content.slice(0, range[0]);
  if (before.endsWith("\n\n")) before = before.slice(0, -1);
  return before + content.slice(end);
}

// Samba's own special sections — not user file shares, so we hide them.
const SPECIAL_SECTIONS = new Set(["global", "homes", "printers", "print$"]);

/** Character ranges spanned by proxsyno-managed blocks, used to flag sections. */
function managedRanges(content: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const blockRe = /^# >>> proxsyno managed: (\S+)[ \t]*\n[\s\S]*?\n# <<< proxsyno managed: \1[ \t]*$/gm;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(content)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

/**
 * Parse EVERY SMB share section (minus Samba's special ones), flagging which are
 * proxsyno-managed. Hand-authored shares are surfaced read-only so the user can
 * see what's exported; only managed blocks (inside markers) are editable.
 */
export async function listSmbShares(): Promise<SmbShare[]> {
  const content = await readSmbConf();
  const ranges = managedRanges(content);
  const inManagedRange = (idx: number): boolean => ranges.some(([s, e]) => idx >= s && idx < e);

  // Index every `[section]` header, then slice each section's body up to the next.
  const headerRe = /^[ \t]*\[([^\]]+)\][ \t]*$/gm;
  const headers: Array<{ name: string; headerIdx: number; bodyStart: number }> = [];
  let hm: RegExpExecArray | null;
  while ((hm = headerRe.exec(content)) !== null) {
    headers.push({ name: hm[1]!.trim(), headerIdx: hm.index, bodyStart: headerRe.lastIndex });
  }

  const shares: SmbShare[] = [];
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i]!;
    if (SPECIAL_SECTIONS.has(h.name.toLowerCase())) continue;
    const bodyEnd = i + 1 < headers.length ? headers[i + 1]!.headerIdx : content.length;
    const body = content.slice(h.bodyStart, bodyEnd);
    const getVal = (key: string): string | undefined => {
      const r = body.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, "im"));
      return r ? r[1]!.trim() : undefined;
    };
    const readOnlyRaw = getVal("read only") ?? getVal("writable") ?? getVal("writeable");
    // "writable/writeable = yes" is the inverse of "read only".
    const isWritableKey = getVal("read only") === undefined && (getVal("writable") ?? getVal("writeable")) !== undefined;
    const guestRaw = getVal("guest ok");
    const validUsersRaw = getVal("valid users");
    const readListRaw = getVal("read list");
    const vfsRaw = getVal("vfs objects");
    const splitList = (raw: string | undefined): string[] =>
      raw ? raw.split(/[,\s]+/).map((u) => u.trim()).filter(Boolean) : [];
    const share: SmbShare = {
      name: h.name,
      path: getVal("path") ?? getVal("directory") ?? "",
      readOnly: readOnlyRaw ? (isWritableKey ? !/^(yes|true|1)$/i.test(readOnlyRaw) : /^(yes|true|1)$/i.test(readOnlyRaw)) : false,
      guestOk: guestRaw ? /^(yes|true|1)$/i.test(guestRaw) : false,
      validUsers: splitList(validUsersRaw),
      readList: splitList(readListRaw),
      recycle: vfsRaw ? /\brecycle\b/i.test(vfsRaw) : false,
      timeMachine: (vfsRaw ? /\bfruit\b/i.test(vfsRaw) : false) || /^\s*fruit:time machine\s*=\s*yes\s*$/im.test(body),
      managed: inManagedRange(h.headerIdx),
    };
    const comment = getVal("comment");
    if (comment) share.comment = comment;
    // Soft quota lives in a `# proxsyno:quota-bytes = N` comment (only ever
    // written into managed blocks); ignore zero/absent.
    const quotaRaw = body.match(/^\s*#\s*proxsyno:quota-bytes\s*=\s*(\d+)\s*$/im);
    if (quotaRaw) {
      const q = Number(quotaRaw[1]);
      if (q > 0) share.quotaBytes = q;
    }
    shares.push(share);
  }
  return shares;
}

/** True if a `[name]` section exists OUTSIDE any proxsyno-managed block. */
export function hasUnmanagedSection(content: string, name: string): boolean {
  const ranges = managedRanges(content);
  const headerRe = /^[ \t]*\[([^\]]+)\][ \t]*$/gm;
  let hm: RegExpExecArray | null;
  while ((hm = headerRe.exec(content)) !== null) {
    if (hm[1]!.trim() !== name) continue;
    const idx = hm.index;
    if (!ranges.some(([s, e]) => idx >= s && idx < e)) return true;
  }
  return false;
}

/**
 * Atomically write new smb.conf content: write to a temp file, validate with
 * `testparm -s`, then move into place. On validation/move failure the original
 * file is untouched (we never overwrite before validation passes).
 */
async function writeAndValidateSmbConf(newContent: string): Promise<void> {
  const dir = path.dirname(config.smbConfPath);
  const tmp = path.join(dir, `.proxsyno-smb-${process.pid}-${Date.now()}.tmp`);

  await fs.writeFile(tmp, newContent, { mode: 0o644 });
  try {
    // testparm -s on the candidate file: exits non-zero on syntax errors.
    await run("testparm", ["-s", tmp], { allowNonZeroExit: false });
  } catch (err) {
    await fs.rm(tmp, { force: true });
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal("testparm not found — install the samba package");
    }
    throw ApiError.badRequest(
      "Generated smb.conf failed validation (rolled back): " +
        (err instanceof Error ? err.message : String(err)),
    );
  }

  // Validation passed — move into place atomically (same filesystem).
  try {
    await fs.rename(tmp, config.smbConfPath);
  } catch {
    // Cross-device rename can fail; fall back to copy+unlink.
    await fs.copyFile(tmp, config.smbConfPath);
    await fs.rm(tmp, { force: true });
  }
}

/** Reload smbd so changes take effect, without dropping connections. */
async function reloadSmbd(): Promise<void> {
  // Try systemd reload first; fall back to smbcontrol. Both are best-effort.
  try {
    await run("systemctl", ["reload-or-restart", "smbd"], { timeoutMs: 15000 });
    return;
  } catch (err) {
    if (!(err instanceof CommandNotFoundError)) return; // reload attempted
  }
  try {
    await run("smbcontrol", ["smbd", "reload-config"], { allowNonZeroExit: true });
  } catch {
    /* best-effort */
  }
}

/** Create or replace a managed SMB share, validate, then reload smbd. */
export function upsertSmbShare(share: SmbShare): Promise<SmbShare> {
  return withLock(SMB_LOCK, async () => {
    const original = await readSmbConf();

    // Refuse to shadow a hand-authored [name] section: writing a managed block
    // with the same name would create a duplicate section in smb.conf.
    if (hasUnmanagedSection(original, share.name)) {
      throw ApiError.conflict(
        `An SMB share named "${share.name}" already exists in smb.conf outside proxsyno's control. Rename it or remove it there first.`,
      );
    }

    // Remove any existing managed block for this name, then append the new one.
    let next = removeManagedBlock(original, share.name);
    if (next.length > 0 && !next.endsWith("\n")) next += "\n";
    next += `\n${renderSmbBlock(share)}\n`;

    await writeAndValidateSmbConf(next);
    await reloadSmbd();
    return share;
  });
}

/** Delete a managed SMB share. Throws 404 if not present. */
export function deleteSmbShare(name: string): Promise<void> {
  return withLock(SMB_LOCK, async () => {
    const original = await readSmbConf();
    if (!managedBlockRange(original, name)) {
      throw ApiError.notFound(`SMB share not found: ${name}`);
    }
    const next = removeManagedBlock(original, name);
    await writeAndValidateSmbConf(next);
    await reloadSmbd();
  });
}

/**
 * Parse the byte count from `du -sb` output. Format is `<bytes>\t<path>\n`, so we
 * take the leading integer. Pure/synchronous for unit testing.
 */
export function parseDuBytes(stdout: string): number {
  const m = stdout.match(/^\s*(\d+)/);
  if (!m) throw new Error(`unexpected du output: ${JSON.stringify(stdout.slice(0, 80))}`);
  return Number(m[1]);
}

/**
 * Measure current disk usage (bytes) of a share's configured path via `du -sb`.
 * The path is taken from the share's own smb.conf section (never from the
 * caller), so usage is jailed to the configured directory. This is a display-only
 * measurement — quota ENFORCEMENT (kernel/FS quotas) is deliberately out of scope.
 */
export async function smbShareUsage(name: string): Promise<number> {
  const share = (await listSmbShares()).find((s) => s.name === name);
  if (!share) throw ApiError.notFound(`SMB share not found: ${name}`);
  if (!share.path) throw ApiError.badRequest(`SMB share "${name}" has no path`);
  try {
    // `--` guards against a path that begins with `-`; `-b` reports apparent bytes.
    const { stdout } = await run("du", ["-sb", "--", share.path], { timeoutMs: 120_000 });
    return parseDuBytes(stdout);
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal("du not found — install coreutils");
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// NFS /etc/exports
// ---------------------------------------------------------------------------

async function readExports(): Promise<string> {
  try {
    return await fs.readFile(config.nfsExportsPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw err;
  }
}

/** One logical /etc/exports entry spanning physical lines [start, end). */
export interface ExportsEntry {
  start: number;
  end: number;
  exp: NfsExport;
}

/** Decode exports(5) octal escapes in a path (`\040` = space). */
function decodeExportPath(p: string): string {
  return p.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

/** Encode whitespace and backslashes in a path as exports(5) octal escapes. */
function encodeExportPath(p: string): string {
  // ASCII whitespace + backslash only: exports(5) escapes are single bytes, so
  // anything else (incl. Unicode spaces) is written as-is in UTF-8.
  return p.replace(/[ \t\n\r\v\f\\]/g, (c) => `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}`);
}

/** Parse one logical export line: `<path> host1(opts) host2(opts) ...`. */
function parseExportLine(line: string): NfsExport | null {
  // Match a leading quoted or unquoted path, then the remainder = clients. A
  // bare path with no clients is still an export.
  const m = line.match(/^("([^"]+)"|(\S+))(?:\s+(.*))?$/);
  if (!m) return null;
  const exportPath = decodeExportPath(m[2] ?? m[3] ?? "");
  const rest = m[4] ?? "";

  const clients: NfsClient[] = [];
  // Each client token: host(options) or just host.
  const clientRe = /(\S+?)\(([^)]*)\)|(\S+)/g;
  let cm: RegExpExecArray | null;
  while ((cm = clientRe.exec(rest)) !== null) {
    if (cm[1] !== undefined) {
      clients.push({ host: cm[1], options: cm[2] ?? "" });
    } else if (cm[3] !== undefined) {
      clients.push({ host: cm[3], options: "" });
    }
  }
  return { path: exportPath, clients };
}

/**
 * Parse /etc/exports into logical entries, joining backslash line
 * continuations, and remembering which physical lines each entry spans so
 * edits can touch only those lines. Comments and blank lines are skipped.
 * Paths may be quoted if they contain spaces ("/my dir").
 */
export function parseExports(content: string): ExportsEntry[] {
  const lines = content.split("\n");
  const entries: ExportsEntry[] = [];
  for (let i = 0; i < lines.length; ) {
    const start = i;
    let logical = lines[i++]!;
    if (logical.trim().startsWith("#")) continue;
    while (/\\\s*$/.test(logical)) {
      logical = logical.replace(/\\\s*$/, " ");
      // A comment line ends the entry; it is never part of a continuation.
      if (i >= lines.length || lines[i]!.trim().startsWith("#")) break;
      logical += lines[i++]!;
    }
    const line = logical.trim();
    if (!line) continue;
    const exp = parseExportLine(line);
    if (exp) entries.push({ start, end: i, exp });
  }
  return entries;
}

export async function listNfsExports(): Promise<NfsExport[]> {
  return parseExports(await readExports()).map((e) => e.exp);
}

function renderExportLine(exp: NfsExport): string {
  const pathToken = encodeExportPath(exp.path);
  const clientTokens = exp.clients.map((c) =>
    c.options ? `${c.host}(${c.options})` : c.host,
  );
  return `${pathToken} ${clientTokens.join(" ")}`.trim();
}

/**
 * Replace the export for `exportPath` with `replacement` (or remove it when
 * null), touching only that export's physical line(s); comments and every other
 * line are preserved verbatim. A new export is appended.
 */
export function editExports(content: string, exportPath: string, replacement: string | null): string {
  const matches = parseExports(content).filter((e) => e.exp.path === exportPath);
  if (matches.length === 0) {
    if (replacement === null) return content;
    const base = content.length > 0 && !content.endsWith("\n") ? `${content}\n` : content;
    return `${base}${replacement}\n`;
  }
  const lines = content.split("\n");
  // Splice from the bottom up so earlier indices stay valid; the first
  // occurrence takes the replacement, any duplicates are dropped.
  for (let k = matches.length - 1; k >= 0; k--) {
    const { start, end } = matches[k]!;
    if (k === 0 && replacement !== null) lines.splice(start, end - start, replacement);
    else lines.splice(start, end - start);
  }
  return lines.join("\n");
}

async function writeExports(content: string): Promise<void> {
  const dir = path.dirname(config.nfsExportsPath);
  const tmp = path.join(dir, `.proxsyno-exports-${process.pid}-${Date.now()}.tmp`);
  await fs.writeFile(tmp, content, { mode: 0o644 });
  try {
    await fs.rename(tmp, config.nfsExportsPath);
  } catch {
    await fs.copyFile(tmp, config.nfsExportsPath);
    await fs.rm(tmp, { force: true });
  }
}

/** Apply exports to the running NFS server. */
async function exportfsReload(): Promise<void> {
  try {
    await run("exportfs", ["-ra"], { timeoutMs: 15000 });
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal("exportfs not found — install nfs-kernel-server");
    }
    throw ApiError.badRequest(
      "exportfs -ra failed (rolled back): " + (err instanceof Error ? err.message : String(err)),
    );
  }
}

/**
 * Write new exports content and apply it. If `exportfs -ra` rejects it, restore
 * the previous file (re-applying it best-effort) and surface the error.
 */
async function writeAndApplyExports(original: string, next: string): Promise<void> {
  await writeExports(next);
  try {
    await exportfsReload();
  } catch (err) {
    await writeExports(original);
    await exportfsReload().catch(() => undefined);
    throw err;
  }
}

/** Create or replace an NFS export for a path, then `exportfs -ra`. */
export function upsertNfsExport(exp: NfsExport): Promise<NfsExport> {
  return withLock(NFS_LOCK, async () => {
    const original = await readExports();
    await writeAndApplyExports(original, editExports(original, exp.path, renderExportLine(exp)));
    return exp;
  });
}

/** Delete the NFS export for a path. Throws 404 if absent. */
export function deleteNfsExport(exportPath: string): Promise<void> {
  return withLock(NFS_LOCK, async () => {
    const original = await readExports();
    if (!parseExports(original).some((e) => e.exp.path === exportPath)) {
      throw ApiError.notFound(`NFS export not found: ${exportPath}`);
    }
    await writeAndApplyExports(original, editExports(original, exportPath, null));
  });
}

export async function listShares(): Promise<SharesResponse> {
  const [smb, nfs] = await Promise.all([listSmbShares(), listNfsExports()]);
  return { smb, nfs };
}

// Exposed for potential diagnostics/tests.
