/**
 * Per-disk SMART history: a background recorder that samples each disk's
 * temperature and reallocated-sector count on a slow timer and persists a
 * per-disk ring to disk, so the Storage page can graph trends over 7–30 days.
 *
 * smartctl wakes drives, so this samples infrequently (default 30 min). The
 * notification evaluator already reads SMART every 5 min, so this adds no new
 * spin-down pressure. This process is the only writer of the state file.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { listBlockDevices, getSmart } from "./storage.js";

export type SmartHistoryRange = "7d" | "30d";

export interface SmartHistoryPoint {
  t: number; // epoch ms
  tempC?: number;
  realloc?: number; // reallocated sector count
}

export interface DiskHistory {
  disk: string;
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

let ring: HistoryMap = {};
let timer: ReturnType<typeof setInterval> | null = null;

async function load(): Promise<void> {
  try {
    const raw = JSON.parse(await fs.readFile(config.smartHistoryStatePath, "utf8")) as HistoryMap;
    const now = Date.now();
    const out: HistoryMap = {};
    for (const [disk, points] of Object.entries(raw)) {
      if (Array.isArray(points)) out[disk] = trimOld(points as SmartHistoryPoint[], now);
    }
    ring = out;
  } catch {
    ring = {};
  }
}

async function save(): Promise<void> {
  await fs.mkdir(path.dirname(config.smartHistoryStatePath), { recursive: true });
  const tmp = `${config.smartHistoryStatePath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(ring), { mode: 0o600 });
  await fs.rename(tmp, config.smartHistoryStatePath);
}

async function tick(): Promise<void> {
  const disks = (await listBlockDevices()).filter((d) => d.type === "disk");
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
    const list = ring[d.name] ?? [];
    list.push(point);
    ring[d.name] = trimOld(list, now);
  }
  await save();
}

export function getSmartHistory(range: SmartHistoryRange): SmartHistory {
  const cutoff = Date.now() - RANGE_MS[range];
  const disks: DiskHistory[] = Object.entries(ring).map(([disk, points]) => ({
    disk,
    points: downsample(
      points.filter((p) => p.t >= cutoff),
      DOWNSAMPLE_TARGET,
    ),
  }));
  disks.sort((a, b) => a.disk.localeCompare(b.disk));
  return { range, intervalSec: config.smartHistoryIntervalSec, disks };
}

/** Start the recorder; returns a stop function. */
export function startSmartHistoryRecorder(): () => void {
  void load().then(() => {
    // First sample shortly after boot (don't block startup or hammer at once).
    setTimeout(() => {
      tick().catch((err) => {
        // eslint-disable-next-line no-console
        console.error("[proxsyno] smart history sample failed:", err);
      });
    }, 30_000).unref();
  });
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
