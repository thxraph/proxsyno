/**
 * Scheduled guest backups. Each job runs `vzdump <vmid> --storage <s> --mode
 * snapshot --compress zstd --prune-backups keep-last=N|keep-all=1` on a systemd timer,
 * mirroring the rsync backup-job service (services/backup.ts). Job *config*
 * lives in one managed JSON (this server is the only writer); each job's *run
 * history* is an append-only JSONL, appended both by in-process "run now" and by
 * the timer-invoked CLI (guestbackup-run.ts) — so there is no cross-process
 * read-modify-write on a shared file.
 *
 * vzdump is always invoked via the execFile args-array wrapper (never a shell
 * string). vmid is a positive integer, the storage id and job name are charset-
 * validated at the route, so nothing user-supplied can inject.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { ApiError } from "../util/errors.js";
import { run } from "../util/exec.js";

export type GuestBackupFrequency = "disabled" | "daily" | "weekly" | "monthly";

export interface GuestBackupSchedule {
  frequency: GuestBackupFrequency;
  /** 0=Sunday … 6=Saturday (weekly). */
  weekday: number;
  /** 1..28 day-of-month (monthly). */
  day: number;
  hour: number;
  minute: number;
}

export interface GuestBackupRun {
  startMs: number;
  endMs: number;
  ok: boolean;
  exitCode: number;
  /** Short summary or first error line. */
  message?: string;
}

/** Stored, user-editable definition of a job (no run state). */
export interface GuestBackupJobConfig {
  name: string;
  /** Target guest id (qemu VM or LXC). */
  vmid: number;
  /** Proxmox storage id the dump is written to. */
  storage: string;
  /** Retain the last N dumps for this guest (0 = keep all). */
  keep: number;
  schedule: GuestBackupSchedule;
}

/** Job as returned by the API: config + attached run state. */
export interface GuestBackupJob extends GuestBackupJobConfig {
  history: GuestBackupRun[];
  lastRun?: GuestBackupRun;
  nextRunMs?: number;
}

const HISTORY_LIMIT = 20;
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// guestbackup.js lives in dist/services/; the CLI runner compiles to
// dist/guestbackup-run.js (one level up), so climb out of services/.
const distDir = path.dirname(fileURLToPath(import.meta.url));
const runnerPath = path.join(distDir, "..", "guestbackup-run.js");

function unitBase(name: string): string {
  return `proxsyno-guestbackup-${name}`;
}

// ---------------------------------------------------------------------------
// Config store (single managed JSON — this process is the only writer)
// ---------------------------------------------------------------------------

type ConfigMap = Record<string, GuestBackupJobConfig>;

async function readConfigMap(): Promise<ConfigMap> {
  try {
    return JSON.parse(await fs.readFile(config.guestBackupsStatePath, "utf8")) as ConfigMap;
  } catch {
    return {};
  }
}

async function writeConfigMap(map: ConfigMap): Promise<void> {
  await fs.mkdir(path.dirname(config.guestBackupsStatePath), { recursive: true });
  const tmp = `${config.guestBackupsStatePath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
  await fs.rename(tmp, config.guestBackupsStatePath);
}

/** Read a single job config (used by the CLI runner too). */
export async function getJobConfig(name: string): Promise<GuestBackupJobConfig | undefined> {
  return (await readConfigMap())[name];
}

// ---------------------------------------------------------------------------
// Run history (append-only JSONL, one file per job)
// ---------------------------------------------------------------------------

function runsPath(name: string): string {
  return path.join(config.guestBackupRunsDir, `${name}.jsonl`);
}

async function appendRun(name: string, r: GuestBackupRun): Promise<void> {
  await fs.mkdir(config.guestBackupRunsDir, { recursive: true });
  await fs.appendFile(runsPath(name), `${JSON.stringify(r)}\n`, { mode: 0o600 });
}

/** Most recent runs, newest first (capped). */
async function readRuns(name: string): Promise<GuestBackupRun[]> {
  let text: string;
  try {
    text = await fs.readFile(runsPath(name), "utf8");
  } catch {
    return [];
  }
  const runs: GuestBackupRun[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      runs.push(JSON.parse(line) as GuestBackupRun);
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
export function renderOnCalendar(s: GuestBackupSchedule): string | null {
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

async function installUnits(job: GuestBackupJobConfig, onCalendar: string): Promise<void> {
  const service =
    "[Unit]\n" +
    `Description=proxsyno guest backup job ${job.name} (vmid ${job.vmid})\n\n` +
    "[Service]\n" +
    "Type=oneshot\n" +
    "Nice=15\n" +
    "IOSchedulingClass=idle\n" +
    "EnvironmentFile=-/etc/proxsyno/proxsyno.env\n" +
    `ExecStart=${process.execPath} ${runnerPath} ${job.name}\n`;
  const timer =
    "[Unit]\n" +
    `Description=proxsyno guest backup schedule for ${job.name}\n\n` +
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
// Public: read
// ---------------------------------------------------------------------------

async function attach(cfg: GuestBackupJobConfig): Promise<GuestBackupJob> {
  const [history, next] = await Promise.all([readRuns(cfg.name), nextRunMs(cfg.name)]);
  const job: GuestBackupJob = { ...cfg, history };
  if (history[0]) job.lastRun = history[0];
  if (next !== undefined) job.nextRunMs = next;
  return job;
}

export async function listGuestBackupJobs(): Promise<GuestBackupJob[]> {
  const map = await readConfigMap();
  return Promise.all(Object.values(map).map(attach));
}

// ---------------------------------------------------------------------------
// Public: create / update / delete
// ---------------------------------------------------------------------------

/** Create or replace a job by name. `expectExisting` gates create-vs-update. */
export async function upsertGuestBackupJob(
  cfg: GuestBackupJobConfig,
  expectExisting: boolean,
): Promise<GuestBackupJob> {
  await withLock(config.guestBackupsStatePath, async () => {
    const map = await readConfigMap();
    const exists = cfg.name in map;
    if (expectExisting && !exists) throw ApiError.notFound(`No guest backup job: ${cfg.name}`);
    if (!expectExisting && exists) {
      throw ApiError.conflict(`Guest backup job already exists: ${cfg.name}`);
    }
    map[cfg.name] = cfg;
    await writeConfigMap(map);
  });

  const onCalendar = renderOnCalendar(cfg.schedule);
  if (onCalendar) await installUnits(cfg, onCalendar);
  else await removeUnits(cfg.name);

  return attach(cfg);
}

export async function deleteGuestBackupJob(name: string): Promise<void> {
  await withLock(config.guestBackupsStatePath, async () => {
    const map = await readConfigMap();
    if (!(name in map)) throw ApiError.notFound(`No guest backup job: ${name}`);
    delete map[name];
    await writeConfigMap(map);
  });
  await removeUnits(name);
  await fs.rm(runsPath(name), { force: true });
}

// ---------------------------------------------------------------------------
// Public: execute (shared by "run now" and the timer-invoked CLI)
// ---------------------------------------------------------------------------

/** Build the vzdump argument vector for a job (pure — never a shell string). */
export function buildVzdumpArgs(cfg: GuestBackupJobConfig): string[] {
  const args = [
    String(cfg.vmid),
    "--storage",
    cfg.storage,
    "--mode",
    "snapshot",
    "--compress",
    "zstd",
  ];
  // Retention: keep only the newest N dumps for this guest after the run. 0 must
  // be explicit, or vzdump falls back to the storage's own prune policy.
  args.push("--prune-backups", cfg.keep > 0 ? `keep-last=${cfg.keep}` : "keep-all=1");
  return args;
}

/**
 * Pick the line explaining a failed vzdump. vzdump logs INFO progress to
 * stderr, so prefer an ERROR line, else the last non-empty output line.
 */
export function vzdumpFailureMessage(stderr: string, stdout: string, code: number): string {
  const lines = `${stderr}\n${stdout}`.split("\n").filter((l) => l.trim());
  const line =
    lines.find((l) => /^\s*ERROR:/.test(l)) ??
    lines.find((l) => l.includes("ERROR")) ??
    stderr.split("\n").reverse().find((l) => l.trim()) ??
    stdout.split("\n").reverse().find((l) => l.trim()) ??
    `vzdump exited ${code}`;
  return line.trim().slice(0, 200);
}

export async function runGuestBackupJob(name: string): Promise<GuestBackupRun> {
  const cfg = await getJobConfig(name);
  if (!cfg) throw ApiError.notFound(`No guest backup job: ${name}`);

  const startMs = Date.now();
  let run_: GuestBackupRun;
  try {
    const res = await run("vzdump", buildVzdumpArgs(cfg), {
      allowNonZeroExit: true,
      timeoutMs: 6 * 60 * 60 * 1000,
    });
    const ok = res.code === 0;
    run_ = {
      startMs,
      endMs: Date.now(),
      ok,
      exitCode: res.code,
      message: ok ? "Completed" : vzdumpFailureMessage(res.stderr, res.stdout, res.code),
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
