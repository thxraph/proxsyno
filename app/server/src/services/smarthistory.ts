/**
 * Per-disk SMART history: a background recorder that samples each disk's
 * temperature and reallocated-sector count on a slow timer and persists a
 * per-disk ring to disk, so the Storage page can graph trends over 7–30 days.
 *
 * smartctl wakes drives, so this samples infrequently (default 30 min). The
 * notification evaluator already reads SMART every 5 min, so this adds no new
 * spin-down pressure. This process is the only writer of the state file.
 *
 * Rings are keyed by the disk's stable /dev/disk/by-id name (see diskid.ts), so
 * a reordered disk keeps its own history and a disk that is gone keeps its
 * (aging-out) history, shown as absent.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { listBlockDevices, getSmart } from "./storage.js";
import { DISK_ID_RE, diskKey, planKeyMigration, readStableIds, readStableIdsStrict } from "./diskid.js";

export type SmartHistoryRange = "7d" | "30d";

export interface SmartHistoryPoint {
  t: number; // epoch ms
  tempC?: number;
  realloc?: number; // reallocated sector count
}

export interface DiskHistory {
  /** Current kernel name, or the last one seen when the disk is absent. */
  disk: string;
  /** Stable /dev/disk/by-id name the ring is keyed by, when the disk has one. */
  id?: string;
  /** Whether the disk is currently attached. */
  present: boolean;
  points: SmartHistoryPoint[];
}

export interface SmartHistory {
  range: SmartHistoryRange;
  intervalSec: number;
  disks: DiskHistory[];
}

export const RANGE_MS: Record<SmartHistoryRange, number> = {
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const RETENTION_MS = RANGE_MS["30d"];
const HARD_CAP = 5_000;
const DOWNSAMPLE_TARGET = 300;

/** Drop points older than the retention window, then hard-cap the length. */
export function trimOld(
  points: SmartHistoryPoint[],
  nowMs: number,
  retentionMs: number = RETENTION_MS,
  hardCap: number = HARD_CAP,
): SmartHistoryPoint[] {
  const cutoff = nowMs - retentionMs;
  let out = points.filter((p) => p.t >= cutoff);
  if (out.length > hardCap) out = out.slice(out.length - hardCap);
  return out;
}

/** Bucket-average temperature; take the last reallocated count per bucket
 *  (it's a monotonic counter, so averaging would blur a real jump). */
export function downsample(points: SmartHistoryPoint[], target: number): SmartHistoryPoint[] {
  if (points.length <= target) return points;
  const stride = Math.ceil(points.length / target);
  const out: SmartHistoryPoint[] = [];
  for (let i = 0; i < points.length; i += stride) {
    const chunk = points.slice(i, i + stride);
    const last = chunk[chunk.length - 1]!;
    const temps = chunk.map((p) => p.tempC).filter((v): v is number => v !== undefined);
    const point: SmartHistoryPoint = { t: last.t };
    if (temps.length) {
      point.tempC = Math.round((temps.reduce((a, b) => a + b, 0) / temps.length) * 10) / 10;
    }
    if (last.realloc !== undefined) point.realloc = last.realloc;
    out.push(point);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Recorder (module-level singleton, mirrors the metrics recorder)
// ---------------------------------------------------------------------------

type HistoryMap = Record<string, SmartHistoryPoint[]>;

/**
 * On-disk format. Version 1 (legacy) was a bare HistoryMap keyed by kernel
 * name; version 2 is keyed by storage key, with each key's last kernel name.
 */
interface HistoryFileV2 {
  version: 2;
  disks: HistoryMap;
  names: Record<string, string>;
}

let ring: HistoryMap = {};
let names: Record<string, string> = {};
let timer: ReturnType<typeof setInterval> | null = null;
// False until the state file has been read (and, if legacy, migrated). While
// false nothing is sampled or saved, so a failed disk lookup at boot can never
// overwrite the history file with an empty ring; the next tick retries load().
let loaded = false;

function mergePoints(a: SmartHistoryPoint[], b: SmartHistoryPoint[]): SmartHistoryPoint[] {
  return [...a, ...b].sort((x, y) => x.t - y.t);
}

/**
 * Turn a parsed state file into a v2 state (pure). A legacy file's keys move to
 * the stable id of the disk currently at that kernel name; keys of absent disks
 * stay under their kernel name (they age out). Runs once: the result is v2.
 */
export function migrateHistory(
  raw: unknown,
  ids: Map<string, string>,
  present: string[],
): { state: HistoryFileV2; moved: [string, string][]; absent: string[]; migrated: boolean } {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (obj.version === 2) {
    const v2 = obj as unknown as HistoryFileV2;
    return {
      state: { version: 2, disks: v2.disks ?? {}, names: v2.names ?? {} },
      moved: [],
      absent: [],
      migrated: false,
    };
  }
  const legacy: HistoryMap = {};
  for (const [k, v] of Object.entries(obj)) if (Array.isArray(v)) legacy[k] = v as SmartHistoryPoint[];
  const plan = planKeyMigration(legacy, ids, present, mergePoints);
  const disks = plan.map;
  const outNames: Record<string, string> = {};
  for (const k of Object.keys(disks)) outNames[k] = k;
  for (const [from, to] of plan.moved) outNames[to] = from;
  for (const k of plan.absent) {
    disks[k] = legacy[k]!;
    outNames[k] = k;
  }
  return {
    state: { version: 2, disks, names: outNames },
    moved: plan.moved,
    absent: plan.absent,
    migrated: true,
  };
}

async function load(): Promise<void> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(config.smartHistoryStatePath, "utf8"));
  } catch {
    ring = {};
    names = {};
    loaded = true;
    return;
  }
  // Strict: an unreadable by-id dir throws (load is retried next tick) rather
  // than filing every disk under its kernel name for good.
  const [ids, present] = await Promise.all([readStableIdsStrict(), listDiskNames()]);
  const { state, moved, absent, migrated } = migrateHistory(raw, ids, present);
  const now = Date.now();
  const out: HistoryMap = {};
  for (const [key, points] of Object.entries(state.disks)) {
    if (Array.isArray(points)) out[key] = trimOld(points, now);
  }
  ring = out;
  names = state.names;
  if (migrated) {
    for (const [from, to] of moved) {
      // eslint-disable-next-line no-console
      console.log(`[proxsyno] smart history migrated: ${from} → ${to}`);
    }
    if (absent.length) {
      // eslint-disable-next-line no-console
      console.warn(`[proxsyno] smart history of absent disk(s) kept as-is: ${absent.join(", ")}`);
    }
    await save();
  }
  loaded = true;
}

// Single-flight: the boot load and an early tick must not migrate twice.
let loading: Promise<void> | null = null;
function loadOnce(): Promise<void> {
  loading ??= load().finally(() => {
    loading = null;
  });
  return loading;
}

async function save(): Promise<void> {
  await fs.mkdir(path.dirname(config.smartHistoryStatePath), { recursive: true });
  const tmp = `${config.smartHistoryStatePath}.tmp`;
  const state: HistoryFileV2 = { version: 2, disks: ring, names };
  await fs.writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
  await fs.rename(tmp, config.smartHistoryStatePath);
}

async function listDiskNames(): Promise<string[]> {
  return (await listBlockDevices()).filter((d) => d.type === "disk").map((d) => d.name);
}

async function tick(): Promise<void> {
  if (!loaded) await loadOnce();
  const [disks, ids] = await Promise.all([
    listBlockDevices().then((all) => all.filter((d) => d.type === "disk")),
    readStableIds(),
  ]);
  const now = Date.now();
  for (const d of disks) {
    let info;
    try {
      info = await getSmart(d.name);
    } catch {
      continue; // skip a disk that fails to read this round
    }
    const point: SmartHistoryPoint = { t: now };
    if (info.temperatureC !== undefined) point.tempC = info.temperatureC;
    if (info.reallocatedSectors !== undefined) point.realloc = info.reallocatedSectors;
    // Nothing useful parsed → don't store an empty point.
    if (point.tempC === undefined && point.realloc === undefined) continue;
    const key = diskKey(d.name, ids);
    const list = ring[key] ?? [];
    list.push(point);
    ring[key] = trimOld(list, now);
    names[key] = d.name;
  }
  // Drop keys whose ring has fully aged out (e.g. a long-gone disk).
  for (const key of Object.keys(ring)) {
    const kept = trimOld(ring[key]!, now);
    if (kept.length) ring[key] = kept;
    else {
      delete ring[key];
      delete names[key];
    }
  }
  await save();
}

export async function getSmartHistory(range: SmartHistoryRange): Promise<SmartHistory> {
  const cutoff = Date.now() - RANGE_MS[range];
  const [present, ids] = await Promise.all([listDiskNames(), readStableIds()]);
  const presentKeys = new Map(present.map((n) => [diskKey(n, ids), n]));
  const disks: DiskHistory[] = [];
  for (const [key, points] of Object.entries(ring)) {
    const current = presentKeys.get(key);
    const h: DiskHistory = {
      disk: current ?? names[key] ?? key,
      present: current !== undefined,
      points: downsample(
        points.filter((p) => p.t >= cutoff),
        DOWNSAMPLE_TARGET,
      ),
    };
    if (DISK_ID_RE.test(key)) h.id = key;
    // An absent disk with nothing in range is just noise.
    if (h.present || h.points.length) disks.push(h);
  }
  // Present disks first, each group by name.
  disks.sort((a, b) => Number(b.present) - Number(a.present) || a.disk.localeCompare(b.disk));
  return { range, intervalSec: config.smartHistoryIntervalSec, disks };
}

/** Start the recorder; returns a stop function. */
export function startSmartHistoryRecorder(): () => void {
  loadOnce().catch((err) => {
    // eslint-disable-next-line no-console
    console.error("[proxsyno] smart history load failed (will retry):", err);
  });
  // First sample shortly after boot (don't block startup or hammer at once).
  // tick() re-attempts the load first if it failed above.
  setTimeout(() => {
    tick().catch((err) => {
      // eslint-disable-next-line no-console
      console.error("[proxsyno] smart history sample failed:", err);
    });
  }, 30_000).unref();
  timer = setInterval(() => {
    tick().catch((err) => {
      // eslint-disable-next-line no-console
      console.error("[proxsyno] smart history sample failed:", err);
    });
  }, config.smartHistoryIntervalSec * 1000);
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
}
