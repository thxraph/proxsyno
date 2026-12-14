/**
 * SMART self-test status and scheduling for physical disks.
 *
 * Reads the drive's self-test log and execution status via `smartctl`, runs
 * short/long tests on demand, and installs per-disk systemd timers for a
 * recurring schedule. A self-test is internal to the drive and non-destructive.
 *
 * Every disk name is validated against the real block devices before it is used
 * in a device path or a systemd unit name. Schedules and timers are keyed by the
 * disk's stable /dev/disk/by-id name (see diskid.ts) so a reordered disk keeps
 * its schedule; the API still addresses disks by their current kernel name.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { ApiError } from "../util/errors.js";
import { run, CommandNotFoundError } from "../util/exec.js";
import { listBlockDevices } from "./storage.js";
import { DISK_ID_RE, diskKey, keyDevicePath, planKeyMigration, readStableIds, readStableIdsStrict } from "./diskid.js";

export type SmartTestType = "short" | "long";
export type SmartTestFrequency = "disabled" | "weekly" | "monthly";

export interface SmartTestSchedule {
  frequency: SmartTestFrequency;
  type: SmartTestType;
  /** 0=Sunday … 6=Saturday (weekly). */
  weekday: number;
  /** 1..28 day-of-month (monthly). */
  day: number;
  hour: number;
  minute: number;
}

export interface SmartTestResult {
  num: number;
  description: string;
  status: string;
  /** true only when the drive reported "completed without error". */
  passed: boolean;
  lifetimeHours?: number;
}

export interface SmartTestStatus {
  /** Current kernel name, e.g. "sda". */
  disk: string;
  /** Stable /dev/disk/by-id name the schedule is keyed by, when the disk has one. */
  id?: string;
  /** Present while a self-test is executing. */
  running?: { remainingPct: number };
  lastResult?: SmartTestResult;
  history: SmartTestResult[];
  schedule: SmartTestSchedule;
  lastRunMs?: number;
  nextRunMs?: number;
}

const DEFAULT_SCHEDULE: SmartTestSchedule = {
  frequency: "disabled",
  type: "short",
  weekday: 0,
  day: 1,
  hour: 3,
  minute: 0,
};

const DISK_RE = /^[a-zA-Z0-9]([a-zA-Z0-9_-]*[a-zA-Z0-9])?$/;
const SMARTCTL = "/usr/sbin/smartctl";
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// ---------------------------------------------------------------------------
// Schedule store (managed JSON, one entry per disk)
// ---------------------------------------------------------------------------

type ScheduleMap = Record<string, SmartTestSchedule>;

async function readScheduleMap(): Promise<ScheduleMap> {
  try {
    return JSON.parse(await fs.readFile(config.selftestStatePath, "utf8")) as ScheduleMap;
  } catch {
    return {};
  }
}

async function writeScheduleMap(map: ScheduleMap): Promise<void> {
  await fs.mkdir(path.dirname(config.selftestStatePath), { recursive: true });
  const tmp = `${config.selftestStatePath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
  await fs.rename(tmp, config.selftestStatePath);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Physical disks (lsblk type "disk"). */
async function listDiskNames(): Promise<string[]> {
  const devices = await listBlockDevices();
  return devices.filter((d) => d.type === "disk").map((d) => d.name);
}

/** Validates `disk` against the real disks; returns its storage key. */
async function assertKnownDisk(disk: string): Promise<string> {
  if (!DISK_RE.test(disk)) throw ApiError.badRequest(`Invalid disk name: ${disk}`);
  const [disks, ids] = await Promise.all([listDiskNames(), readStableIds()]);
  if (!disks.includes(disk)) throw ApiError.notFound(`Disk not found: ${disk}`);
  return diskKey(disk, ids);
}

// ---------------------------------------------------------------------------
// smartctl parsing
// ---------------------------------------------------------------------------

/**
 * ATA self-test log rows look like:
 *   # 1  Short offline       Completed without error       00%      6161         -
 * with the description and status separated by runs of 2+ spaces.
 */
export function parseSelftestLog(stdout: string): SmartTestResult[] {
  const rows: SmartTestResult[] = [];
  const re = /^#\s*(\d+)\s+(.+?)\s{2,}(.+?)\s{2,}\d+%\s+(\d+)\b/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stdout)) !== null) {
    const status = m[3]!.trim();
    rows.push({
      num: Number.parseInt(m[1]!, 10),
      description: m[2]!.trim(),
      status,
      passed: /without error/i.test(status),
      lifetimeHours: Number.parseInt(m[4]!, 10),
    });
  }
  return rows;
}

/** Execution status → percent remaining while a test runs, else undefined. */
export function parseRunning(stdout: string): number | undefined {
  // NVMe: "Self-test status: ... in progress (NN% completed)". Check this first —
  // its text also contains "self-test in progress", which would match the ATA
  // branch below and mask the completed-percentage.
  const nvme = stdout.match(/self-test.*in progress\s*\((\d+)%\s*complete/i);
  if (nvme) return 100 - Number.parseInt(nvme[1]!, 10);
  // ATA: "Self-test routine in progress..." + "90% of test remaining."
  if (/self-test routine in progress/i.test(stdout) || /self-test in progress/i.test(stdout)) {
    const rem = stdout.match(/(\d+)%\s+of\s+test\s+remaining/i);
    return rem ? Number.parseInt(rem[1]!, 10) : 0;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// systemd timing (best-effort)
// ---------------------------------------------------------------------------

async function showProperty(unit: string, property: string): Promise<string> {
  try {
    const { stdout } = await run("systemctl", ["show", unit, "-p", property, "--value"], {
      allowNonZeroExit: true,
      timeoutMs: 5000,
    });
    return stdout.trim();
  } catch {
    return "";
  }
}

async function toEpochMs(systemdTs: string): Promise<number | undefined> {
  if (!systemdTs) return undefined;
  try {
    const { stdout } = await run("date", ["-d", systemdTs, "+%s"], { timeoutMs: 5000 });
    const sec = Number.parseInt(stdout.trim(), 10);
    return Number.isFinite(sec) ? sec * 1000 : undefined;
  } catch {
    return undefined;
  }
}

async function readTiming(key: string): Promise<{ lastRunMs?: number; nextRunMs?: number }> {
  const [lastRaw, nextRaw] = await Promise.all([
    // The timer's LastTriggerUSec survives reboots (Persistent= stamp); the
    // service's ExecMainExitTimestamp is empty after one.
    showProperty(`${unitBase(key)}.timer`, "LastTriggerUSec"),
    showProperty(`${unitBase(key)}.timer`, "NextElapseUSecRealtime"),
  ]);
  const [lastRunMs, nextRunMs] = await Promise.all([toEpochMs(lastRaw), toEpochMs(nextRaw)]);
  const out: { lastRunMs?: number; nextRunMs?: number } = {};
  if (lastRunMs !== undefined) out.lastRunMs = lastRunMs;
  if (nextRunMs !== undefined) out.nextRunMs = nextRunMs;
  return out;
}

// ---------------------------------------------------------------------------
// Public: status
// ---------------------------------------------------------------------------

async function readDiskStatus(
  disk: string,
  key: string,
  schedule: SmartTestSchedule,
): Promise<SmartTestStatus> {
  let stdout = "";
  try {
    // -l selftest = test log, -c = capabilities/execution status. Non-zero exit
    // is a smartctl status bitmask even on healthy drives, so allow it.
    const res = await run(SMARTCTL, ["-c", "-l", "selftest", `/dev/${disk}`], {
      allowNonZeroExit: true,
      timeoutMs: 15000,
    });
    stdout = res.stdout;
  } catch (err) {
    if (!(err instanceof CommandNotFoundError)) throw err;
    // smartctl missing → report an empty, unscheduled-looking status.
  }

  const history = parseSelftestLog(stdout);
  const timing = await readTiming(key);
  const status: SmartTestStatus = { disk, history, schedule };
  if (DISK_ID_RE.test(key)) status.id = key;
  if (history[0]) status.lastResult = history[0];
  const remaining = parseRunning(stdout);
  if (remaining !== undefined) status.running = { remainingPct: remaining };
  if (timing.lastRunMs !== undefined) status.lastRunMs = timing.lastRunMs;
  if (timing.nextRunMs !== undefined) status.nextRunMs = timing.nextRunMs;
  return status;
}

export async function getSelfTestStatus(): Promise<SmartTestStatus[]> {
  await ensureMigrated();
  const [disks, ids, schedules] = await Promise.all([
    listDiskNames(),
    readStableIds(),
    readScheduleMap(),
  ]);
  return Promise.all(
    disks.map((d) => {
      const key = diskKey(d, ids);
      return readDiskStatus(d, key, schedules[key] ?? DEFAULT_SCHEDULE);
    }),
  );
}

// ---------------------------------------------------------------------------
// Public: scheduling
// ---------------------------------------------------------------------------

export function renderOnCalendar(s: SmartTestSchedule): string | null {
  const time = `${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}:00`;
  if (s.frequency === "weekly") return `${WEEKDAY_NAMES[s.weekday]} *-*-* ${time}`;
  if (s.frequency === "monthly") return `*-*-${String(s.day).padStart(2, "0")} ${time}`;
  return null;
}

/**
 * Unit name (without suffix) for a storage key. Both accepted key shapes — a
 * DISK_ID_RE by-id name or a DISK_RE kernel name — only contain characters
 * valid in a systemd unit name, so the key is used verbatim (readable in
 * `systemctl list-timers`); anything else is refused.
 */
export function unitBase(key: string): string {
  if (!DISK_ID_RE.test(key) && !DISK_RE.test(key)) throw new Error(`Invalid disk key: ${key}`);
  return `proxsyno-selftest-${key}`;
}

/** The .service/.timer pair for a key (pure). */
export function renderUnits(
  key: string,
  type: SmartTestType,
  onCalendar: string,
): { service: string; timer: string } {
  unitBase(key); // throws on an invalid key before it reaches a unit file
  const device = keyDevicePath(key);
  const service =
    "[Unit]\n" +
    `Description=proxsyno SMART ${type} self-test of ${device}\n\n` +
    "[Service]\n" +
    "Type=oneshot\n" +
    `ExecStart=${SMARTCTL} -t ${type} ${device}\n`;
  const timer =
    "[Unit]\n" +
    `Description=proxsyno SMART self-test schedule for ${key}\n\n` +
    "[Timer]\n" +
    `OnCalendar=${onCalendar}\n` +
    "Persistent=true\n\n" +
    "[Install]\n" +
    "WantedBy=timers.target\n";
  return { service, timer };
}

function servicePath(key: string): string {
  return `/etc/systemd/system/${unitBase(key)}.service`;
}
function timerPath(key: string): string {
  return `/etc/systemd/system/${unitBase(key)}.timer`;
}

async function installUnits(key: string, type: SmartTestType, onCalendar: string): Promise<void> {
  const { service, timer } = renderUnits(key, type, onCalendar);
  await fs.writeFile(servicePath(key), service, { mode: 0o644 });
  await fs.writeFile(timerPath(key), timer, { mode: 0o644 });
  await run("systemctl", ["daemon-reload"]);
  await run("systemctl", ["enable", "--now", `${unitBase(key)}.timer`]);
}

async function removeUnits(key: string): Promise<void> {
  await run("systemctl", ["disable", "--now", `${unitBase(key)}.timer`], {
    allowNonZeroExit: true,
  });
  await fs.rm(timerPath(key), { force: true });
  await fs.rm(servicePath(key), { force: true });
  await run("systemctl", ["daemon-reload"]);
}

export async function setSelfTestSchedule(
  disk: string,
  schedule: SmartTestSchedule,
): Promise<SmartTestStatus> {
  await ensureMigrated();
  const key = await assertKnownDisk(disk);
  const onCalendar = renderOnCalendar(schedule);

  await withLock(config.selftestStatePath, async () => {
    const map = await readScheduleMap();
    map[key] = schedule;
    await writeScheduleMap(map);
  });

  if (onCalendar) await installUnits(key, schedule.type, onCalendar);
  else await removeUnits(key);

  return readDiskStatus(disk, key, schedule);
}

// ---------------------------------------------------------------------------
// Migration: kernel-name keys (sdX) → stable by-id keys
// ---------------------------------------------------------------------------

async function unitFilesExist(key: string): Promise<boolean> {
  const exists = (p: string) =>
    fs.access(p).then(
      () => true,
      () => false,
    );
  return (await exists(timerPath(key))) || (await exists(servicePath(key)));
}

/**
 * Re-key legacy schedules onto the stable id of the disk currently at that
 * kernel name and replace their timers. A legacy entry whose disk is gone is
 * dropped (logged with its settings): kept under its sdX key it would later be
 * re-keyed onto whatever disk takes that name next, e.g. its replacement.
 */
async function migrateLegacySchedules(): Promise<void> {
  await withLock(config.selftestStatePath, async () => {
    const map = await readScheduleMap();
    if (Object.keys(map).every((k) => DISK_ID_RE.test(k))) return;
    // Strict: an unreadable by-id dir throws, so the migration is retried.
    const [ids, present] = await Promise.all([readStableIdsStrict(), listDiskNames()]);
    // An id-keyed entry is newer than a legacy one for the same disk.
    const plan = planKeyMigration(map, ids, present, (existing) => existing);
    if (!plan.moved.length && !plan.absent.length) return;

    for (const k of [...plan.moved.map(([from]) => from), ...plan.absent]) {
      if (await unitFilesExist(k)) await removeUnits(k);
    }
    for (const [, to] of plan.moved) {
      const s = plan.map[to]!;
      const onCalendar = renderOnCalendar(s);
      if (onCalendar) await installUnits(to, s.type, onCalendar);
    }
    await writeScheduleMap(plan.map);
    for (const [from, to] of plan.moved) {
      // eslint-disable-next-line no-console
      console.log(`[proxsyno] self-test schedule migrated: ${from} → ${to}`);
    }
    for (const k of plan.absent) {
      // eslint-disable-next-line no-console
      console.warn(`[proxsyno] self-test schedule for absent disk ${k} dropped (${JSON.stringify(map[k])})`);
    }
  });
}

let migration: Promise<void> | null = null;

/** Run the legacy-key migration once per process (retried after a failure). */
export function ensureMigrated(): Promise<void> {
  migration ??= migrateLegacySchedules().catch((err) => {
    // eslint-disable-next-line no-console
    console.error("[proxsyno] self-test schedule migration failed:", err);
    migration = null;
  });
  return migration;
}

// ---------------------------------------------------------------------------
// Public: manual control
// ---------------------------------------------------------------------------

export async function startSelfTest(disk: string, type: SmartTestType): Promise<void> {
  await assertKnownDisk(disk);
  try {
    // smartctl exits non-zero on the status bitmask even when the test starts;
    // detect a genuine "can't start" by looking for the confirmation line.
    const { stdout } = await run(SMARTCTL, ["-t", type, `/dev/${disk}`], {
      allowNonZeroExit: true,
      timeoutMs: 15000,
    });
    if (!/has begun|test( has)? started|testing has begun/i.test(stdout)) {
      if (/can't start|already in progress|previous self-test/i.test(stdout)) {
        throw ApiError.conflict(`A self-test is already running on ${disk}`);
      }
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof CommandNotFoundError) throw ApiError.internal("smartctl is not installed");
    throw err;
  }
}

export async function cancelSelfTest(disk: string): Promise<void> {
  await assertKnownDisk(disk);
  try {
    await run(SMARTCTL, ["-X", `/dev/${disk}`], { allowNonZeroExit: true, timeoutMs: 15000 });
  } catch (err) {
    if (err instanceof CommandNotFoundError) throw ApiError.internal("smartctl is not installed");
    throw err;
  }
}
