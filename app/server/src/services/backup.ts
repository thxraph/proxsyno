/**
 * Scheduled backup jobs (Hyper-Backup-lite). Each job rsyncs a local source
 * directory into a local destination on a systemd timer. Job *config* lives in
 * one managed JSON (this server is the only writer); each job's *run history*
 * is an append-only JSONL, appended both by in-process "run now" and by the
 * timer-invoked CLI (backup-run.ts) — so there is no cross-process read-modify-
 * write on a shared file.
 *
 * rsync is always invoked via the execFile args-array wrapper (never a shell
 * string), so source/dest paths can't inject. Only authenticated admins reach
 * these routes; sources/dests are absolute system paths, same trust model as
 * the Samba share editor.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { ApiError } from "../util/errors.js";
import { run } from "../util/exec.js";

export type BackupFrequency = "disabled" | "daily" | "weekly" | "monthly";

export interface BackupSchedule {
  frequency: BackupFrequency;
  /** 0=Sunday … 6=Saturday (weekly). */
  weekday: number;
  /** 1..28 day-of-month (monthly). */
  day: number;
  hour: number;
  minute: number;
}

export interface BackupRun {
  startMs: number;
  endMs: number;
  ok: boolean;
  exitCode: number;
  /** Bytes transferred, parsed from rsync --stats when available. */
  bytes?: number;
  /** Short summary or first error line. */
  message?: string;
}

/** Stored, user-editable definition of a job (no run state). */
export interface BackupJobConfig {
  name: string;
  source: string;
  dest: string;
  /** rsync --delete (mirror: remove files at dest not present at source). */
  mirror: boolean;
  schedule: BackupSchedule;
}

/** Job as returned by the API: config + attached run state. */
export interface BackupJob extends BackupJobConfig {
  history: BackupRun[];
  lastRun?: BackupRun;
  nextRunMs?: number;
}

const HISTORY_LIMIT = 20;
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// backup.js lives in dist/services/; the CLI runner compiles to dist/backup-run.js.
const distDir = path.dirname(fileURLToPath(import.meta.url));
const runnerPath = path.join(distDir, "..", "backup-run.js");

function unitBase(name: string): string {
  return `proxsyno-backup-${name}`;
}

// ---------------------------------------------------------------------------
// Config store (single managed JSON — this process is the only writer)
// ---------------------------------------------------------------------------

type ConfigMap = Record<string, BackupJobConfig>;

async function readConfigMap(): Promise<ConfigMap> {
  try {
    return JSON.parse(await fs.readFile(config.backupsStatePath, "utf8")) as ConfigMap;
  } catch {
    return {};
  }
}

async function writeConfigMap(map: ConfigMap): Promise<void> {
  await fs.mkdir(path.dirname(config.backupsStatePath), { recursive: true });
  const tmp = `${config.backupsStatePath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
  await fs.rename(tmp, config.backupsStatePath);
}

/** Read a single job config (used by the CLI runner too). */
export async function getJobConfig(name: string): Promise<BackupJobConfig | undefined> {
  return (await readConfigMap())[name];
}

// ---------------------------------------------------------------------------
// Run history (append-only JSONL, one file per job)
// ---------------------------------------------------------------------------

function runsPath(name: string): string {
  return path.join(config.backupRunsDir, `${name}.jsonl`);
}

async function appendRun(name: string, r: BackupRun): Promise<void> {
  await fs.mkdir(config.backupRunsDir, { recursive: true });
  await fs.appendFile(runsPath(name), `${JSON.stringify(r)}\n`, { mode: 0o600 });
}

/** Most recent runs, newest first (capped). */
async function readRuns(name: string): Promise<BackupRun[]> {
  let text: string;
  try {
    text = await fs.readFile(runsPath(name), "utf8");
  } catch {
    return [];
  }
  const runs: BackupRun[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      runs.push(JSON.parse(line) as BackupRun);
    } catch {
      /* skip a malformed line */
    }
  }
  return runs.reverse().slice(0, HISTORY_LIMIT);
}

// ---------------------------------------------------------------------------
// systemd timing (best-effort; absent units yield no timestamp)
// ---------------------------------------------------------------------------

async function nextRunMs(name: string): Promise<number | undefined> {
  try {
    const { stdout } = await run(
      "systemctl",
      ["show", `${unitBase(name)}.timer`, "-p", "NextElapseUSecRealtime", "--value"],
      { allowNonZeroExit: true, timeoutMs: 5000 },
    );
    const raw = stdout.trim();
    if (!raw || raw === "0") return undefined;
    // systemd prints a localized timestamp `date -d` understands, unlike Date.parse.
    const { stdout: sec } = await run("date", ["-d", raw, "+%s"], { timeoutMs: 5000 });
    const n = Number.parseInt(sec.trim(), 10);
    return Number.isFinite(n) ? n * 1000 : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// systemd unit install / removal
// ---------------------------------------------------------------------------

/** systemd OnCalendar for a schedule, or null when disabled. */
export function renderOnCalendar(s: BackupSchedule): string | null {
  const time = `${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}:00`;
  if (s.frequency === "daily") return `*-*-* ${time}`;
  if (s.frequency === "weekly") return `${WEEKDAY_NAMES[s.weekday]} *-*-* ${time}`;
  if (s.frequency === "monthly") return `*-*-${String(s.day).padStart(2, "0")} ${time}`;
  return null;
}

function servicePath(name: string): string {
  return `${config.systemdDir}/${unitBase(name)}.service`;
}
function timerPath(name: string): string {
  return `${config.systemdDir}/${unitBase(name)}.timer`;
}

async function installUnits(job: BackupJobConfig, onCalendar: string): Promise<void> {
  const service =
    "[Unit]\n" +
    `Description=proxsyno backup job ${job.name}\n\n` +
    "[Service]\n" +
    "Type=oneshot\n" +
    "Nice=15\n" +
    "IOSchedulingClass=idle\n" +
    "EnvironmentFile=-/etc/proxsyno/proxsyno.env\n" +
    `ExecStart=${process.execPath} ${runnerPath} ${job.name}\n`;
  const timer =
    "[Unit]\n" +
    `Description=proxsyno backup schedule for ${job.name}\n\n` +
    "[Timer]\n" +
    `OnCalendar=${onCalendar}\n` +
    "Persistent=true\n\n" +
    "[Install]\n" +
    "WantedBy=timers.target\n";
  await fs.writeFile(servicePath(job.name), service, { mode: 0o644 });
  await fs.writeFile(timerPath(job.name), timer, { mode: 0o644 });
  await run("systemctl", ["daemon-reload"]);
  await run("systemctl", ["enable", "--now", `${unitBase(job.name)}.timer`]);
}

async function removeUnits(name: string): Promise<void> {
  await run("systemctl", ["disable", "--now", `${unitBase(name)}.timer`], {
    allowNonZeroExit: true,
  });
  await fs.rm(timerPath(name), { force: true });
  await fs.rm(servicePath(name), { force: true });
  await run("systemctl", ["daemon-reload"]);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Guard source/dest before they reach rsync or a mkdir. */
async function validatePaths(source: string, dest: string): Promise<void> {
  const src = path.resolve(source);
  const dst = path.resolve(dest);
  if (src === dst) throw ApiError.badRequest("Source and destination must differ");
  // Destination inside source would make rsync copy into itself.
  if (dst === src || dst.startsWith(`${src}/`)) {
    throw ApiError.badRequest("Destination cannot be inside the source");
  }
  let st;
  try {
    st = await fs.stat(src);
  } catch {
    throw ApiError.badRequest(`Source does not exist: ${source}`);
  }
  if (!st.isDirectory()) throw ApiError.badRequest(`Source is not a directory: ${source}`);
}

// ---------------------------------------------------------------------------
// Public: read
// ---------------------------------------------------------------------------

async function attach(cfg: BackupJobConfig): Promise<BackupJob> {
  const [history, next] = await Promise.all([readRuns(cfg.name), nextRunMs(cfg.name)]);
  const job: BackupJob = { ...cfg, history };
  if (history[0]) job.lastRun = history[0];
  if (next !== undefined) job.nextRunMs = next;
  return job;
}

export async function listBackupJobs(): Promise<BackupJob[]> {
  const map = await readConfigMap();
  return Promise.all(Object.values(map).map(attach));
}

// ---------------------------------------------------------------------------
// Public: create / update / delete
// ---------------------------------------------------------------------------

/** Create or replace a job by name. `expectExisting` gates create-vs-update. */
export async function upsertBackupJob(
  cfg: BackupJobConfig,
  expectExisting: boolean,
): Promise<BackupJob> {
  await validatePaths(cfg.source, cfg.dest);

  await withLock(config.backupsStatePath, async () => {
    const map = await readConfigMap();
    const exists = cfg.name in map;
    if (expectExisting && !exists) throw ApiError.notFound(`No backup job: ${cfg.name}`);
    if (!expectExisting && exists) throw ApiError.conflict(`Backup job already exists: ${cfg.name}`);
    map[cfg.name] = cfg;
    await writeConfigMap(map);
  });

  const onCalendar = renderOnCalendar(cfg.schedule);
  if (onCalendar) await installUnits(cfg, onCalendar);
  else await removeUnits(cfg.name);

  return attach(cfg);
}

export async function deleteBackupJob(name: string): Promise<void> {
  await withLock(config.backupsStatePath, async () => {
    const map = await readConfigMap();
    if (!(name in map)) throw ApiError.notFound(`No backup job: ${name}`);
    delete map[name];
    await writeConfigMap(map);
  });
  await removeUnits(name);
  await fs.rm(runsPath(name), { force: true });
}

// ---------------------------------------------------------------------------
// Public: execute (shared by "run now" and the timer-invoked CLI)
// ---------------------------------------------------------------------------

/** Parse rsync --stats "Total transferred file size: N bytes". */
export function parseRsyncBytes(stdout: string): number | undefined {
  const m = stdout.match(/Total transferred file size:\s*([\d,]+)\s*bytes/);
  if (!m) return undefined;
  const n = Number.parseInt(m[1]!.replace(/,/g, ""), 10);
  return Number.isFinite(n) ? n : undefined;
}

export async function runBackupJob(name: string): Promise<BackupRun> {
  const cfg = await getJobConfig(name);
  if (!cfg) throw ApiError.notFound(`No backup job: ${name}`);

  const startMs = Date.now();
  let run_: BackupRun;
  try {
    await fs.mkdir(cfg.dest, { recursive: true });
    const args = ["-a", "--stats"];
    if (cfg.mirror) args.push("--delete");
    // Trailing slash on the source copies its *contents* into dest.
    args.push(`${cfg.source.replace(/\/+$/, "")}/`, `${cfg.dest.replace(/\/+$/, "")}/`);
    const res = await run("rsync", args, { allowNonZeroExit: true, timeoutMs: 6 * 60 * 60 * 1000 });
    // rsync 24 = "some files vanished before transfer" — treat as success-with-note.
    const ok = res.code === 0 || res.code === 24;
    run_ = {
      startMs,
      endMs: Date.now(),
      ok,
      exitCode: res.code,
      ...(parseRsyncBytes(res.stdout) !== undefined ? { bytes: parseRsyncBytes(res.stdout) } : {}),
      message: ok
        ? res.code === 24
          ? "Completed (some files vanished during copy)"
          : "Completed"
        : (res.stderr.split("\n").find((l) => l.trim()) ?? `rsync exited ${res.code}`).slice(0, 200),
    };
  } catch (err) {
    run_ = {
      startMs,
      endMs: Date.now(),
      ok: false,
      exitCode: -1,
      message: (err as Error).message.slice(0, 200),
    };
  }
  await appendRun(name, run_);
  return run_;
}
