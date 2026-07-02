/**
 * Background system-metrics recorder. Unlike the per-connection /ws/system
 * sampler (2s live resolution, gone on disconnect), this runs on its own timer
 * regardless of connected clients and persists a compact CPU/mem/net ring to
 * disk, so Dashboard history survives reloads and reaches back 24h/7d.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { SystemSampler } from "./system.js";

export type MetricsRange = "1h" | "24h" | "7d";

export interface MetricsPoint {
  t: number; // epoch ms
  cpu: number; // 0-100
  memPct: number; // 0-100
  rxBps: number; // summed across interfaces
  txBps: number;
}

export interface MetricsHistory {
  range: MetricsRange;
  intervalSec: number;
  points: MetricsPoint[];
}

export const RANGE_MS: Record<MetricsRange, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

const RETENTION_MS = RANGE_MS["7d"];
// Safety cap independent of the interval, in case a short interval is configured.
const HARD_CAP = 25_000;
// Points returned per history query — enough for a smooth line, small payload.
const DOWNSAMPLE_TARGET = 400;

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Drop points older than the retention window, then hard-cap the length. */
export function trimOld(
  points: MetricsPoint[],
  nowMs: number,
  retentionMs: number = RETENTION_MS,
  hardCap: number = HARD_CAP,
): MetricsPoint[] {
  const cutoff = nowMs - retentionMs;
  let out = points.filter((p) => p.t >= cutoff);
  if (out.length > hardCap) out = out.slice(out.length - hardCap);
  return out;
}

/** Bucket-average down to at most `target` points, preserving spikes better
 *  than plain decimation. Each output point averages one contiguous chunk. */
export function downsample(points: MetricsPoint[], target: number): MetricsPoint[] {
  if (points.length <= target) return points;
  const stride = Math.ceil(points.length / target);
  const out: MetricsPoint[] = [];
  for (let i = 0; i < points.length; i += stride) {
    const chunk = points.slice(i, i + stride);
    let cpu = 0;
    let memPct = 0;
    let rxBps = 0;
    let txBps = 0;
    for (const p of chunk) {
      cpu += p.cpu;
      memPct += p.memPct;
      rxBps += p.rxBps;
      txBps += p.txBps;
    }
    const n = chunk.length;
    out.push({
      t: chunk[n - 1]!.t,
      cpu: round1(cpu / n),
      memPct: round1(memPct / n),
      rxBps: Math.round(rxBps / n),
      txBps: Math.round(txBps / n),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Recorder (module-level singleton, mirrors the notification evaluator)
// ---------------------------------------------------------------------------

let ring: MetricsPoint[] = [];
let sampler: SystemSampler | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function load(): Promise<void> {
  try {
    const raw = JSON.parse(await fs.readFile(config.metricsStatePath, "utf8")) as unknown;
    if (Array.isArray(raw)) {
      ring = trimOld(
        raw.filter(
          (p): p is MetricsPoint =>
            !!p &&
            typeof p.t === "number" &&
            typeof p.cpu === "number" &&
            typeof p.memPct === "number" &&
            typeof p.rxBps === "number" &&
            typeof p.txBps === "number",
        ),
        Date.now(),
      );
    }
  } catch {
    ring = [];
  }
}

async function save(): Promise<void> {
  await fs.mkdir(path.dirname(config.metricsStatePath), { recursive: true });
  const tmp = `${config.metricsStatePath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(ring), { mode: 0o600 });
  await fs.rename(tmp, config.metricsStatePath);
}

async function tick(): Promise<void> {
  if (!sampler) return;
  const s = await sampler.sample();
  const memPct = s.mem.totalKb > 0 ? round1((s.mem.usedKb / s.mem.totalKb) * 100) : 0;
  const rxBps = s.net.reduce((a, n) => a + n.rxBps, 0);
  const txBps = s.net.reduce((a, n) => a + n.txBps, 0);
  ring.push({ t: s.tsMs, cpu: s.cpuPct, memPct, rxBps, txBps });
  ring = trimOld(ring, s.tsMs);
  await save();
}

export function getHistory(range: MetricsRange): MetricsHistory {
  const cutoff = Date.now() - RANGE_MS[range];
  const inRange = ring.filter((p) => p.t >= cutoff);
  return {
    range,
    intervalSec: config.metricsIntervalSec,
    points: downsample(inRange, DOWNSAMPLE_TARGET),
  };
}

/** Start the recorder; returns a stop function. Safe to call once at boot. */
export function startMetricsRecorder(): () => void {
  sampler = new SystemSampler();
  void load().then(() => {
    // Prime the sampler so the first recorded point has real deltas, not zeros.
    void sampler?.sample();
  });
  timer = setInterval(() => {
    tick().catch((err) => {
      // eslint-disable-next-line no-console
      console.error("[proxsyno] metrics sample failed:", err);
    });
  }, config.metricsIntervalSec * 1000);
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
    sampler = null;
  };
}
