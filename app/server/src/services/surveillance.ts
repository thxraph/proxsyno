/**
 * Frigate NVR integration. The backend acts as an authenticated reverse proxy
 * so the browser never needs direct access to Frigate (which runs in LXC 100,
 * default http://127.0.0.1:5000 — override with FRIGATE_URL).
 *
 * We dial Frigate with node:http/https (mirroring services/pveconsole.ts),
 * never forwarding the caller's session cookie. Image/video endpoints are
 * *streamed* through (piped, not buffered); JSON endpoints are read fully.
 *
 * If Frigate is unreachable (LXC stopped) getStatus() returns {available:false}
 * instead of throwing, so the UI can show a friendly "start LXC 100" state.
 */
import http from "node:http";
import https from "node:https";
import { config } from "../config.js";

const base = new URL(config.frigateUrl);
const client = base.protocol === "https:" ? https : http;

// Short timeouts: Frigate is on the loopback/LAN. Snapshots can be a touch
// slower than JSON, but we never want a hung LXC to wedge a request for long.
const JSON_TIMEOUT_MS = 5_000;
const MEDIA_TIMEOUT_MS = 10_000;

export interface SurveillanceStatus {
  available: boolean;
  version?: string;
  cameras?: string[];
  /** Base URL of the Frigate web UI, for an "open Frigate" link. */
  ui: string;
}

// Minimal shape of the bits of /api/config we read.
interface FrigateConfig {
  cameras?: Record<string, unknown>;
}

/**
 * GET a path on Frigate and resolve with the live response stream. The path is
 * always built from string literals + already-validated tokens by the router,
 * so it stays on the Frigate origin; we assert that as cheap defense-in-depth.
 */
function frigateRequest(path: string, timeoutMs: number): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, base);
    if (url.origin !== base.origin) {
      reject(new Error("refusing to proxy off-origin path"));
      return;
    }
    const req = client.request(
      {
        protocol: base.protocol,
        hostname: base.hostname,
        port: base.port,
        method: "GET",
        path: url.pathname + url.search,
        // Deliberately send NO headers from the caller (no cookies/auth).
      },
      resolve,
    );
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error("frigate request timed out")));
    req.end();
  });
}

async function readBody(res: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function frigateJson<T>(path: string): Promise<T> {
  const res = await frigateRequest(path, JSON_TIMEOUT_MS);
  const body = await readBody(res);
  if (res.statusCode !== 200) {
    throw new Error(`frigate ${path} -> ${res.statusCode ?? "no status"}`);
  }
  return JSON.parse(body) as T;
}

/** Best-effort Frigate version; undefined on any failure. */
async function readVersion(): Promise<string | undefined> {
  try {
    const res = await frigateRequest("/api/version", JSON_TIMEOUT_MS);
    const text = (await readBody(res)).trim();
    if (res.statusCode === 200 && text) return text;
  } catch {
    // version is best-effort; config alone proves availability.
  }
  return undefined;
}

/** Probe Frigate; never throws. {available:false} when the LXC is down. */
export async function getStatus(): Promise<SurveillanceStatus> {
  try {
    const [cfg, version] = await Promise.all([
      frigateJson<FrigateConfig>("/api/config"),
      readVersion(),
    ]);
    return {
      available: true,
      version,
      cameras: Object.keys(cfg.cameras ?? {}),
      ui: config.frigateUrl,
    };
  } catch {
    return { available: false, ui: config.frigateUrl };
  }
}

/**
 * A Frigate event (GET /api/events) normalised to proxsyno's camelCase shape.
 * Times are epoch seconds. `endTime` is null while a detection is still active;
 * `durationSec` is then null too.
 */
export interface SurveillanceEvent {
  id: string;
  camera: string;
  label: string;
  subLabel: string | null;
  startTime: number;
  endTime: number | null;
  durationSec: number | null;
  hasClip: boolean;
  hasSnapshot: boolean;
  zones: string[];
}

/**
 * Pure normaliser: turn Frigate's raw /api/events payload into SurveillanceEvent[].
 * Skips any row missing the fields we depend on (id/camera/label/start_time), so
 * a partial/garbage row can never crash the UI. Kept side-effect free for tests.
 */
export function normalizeEvents(raw: unknown): SurveillanceEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: SurveillanceEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || r.id === "") continue;
    if (typeof r.camera !== "string" || typeof r.label !== "string") continue;
    if (typeof r.start_time !== "number" || !Number.isFinite(r.start_time)) continue;
    const endTime =
      typeof r.end_time === "number" && Number.isFinite(r.end_time) ? r.end_time : null;
    out.push({
      id: r.id,
      camera: r.camera,
      label: r.label,
      subLabel: typeof r.sub_label === "string" && r.sub_label ? r.sub_label : null,
      startTime: r.start_time,
      endTime,
      durationSec: endTime !== null ? Math.max(0, Math.round(endTime - r.start_time)) : null,
      hasClip: r.has_clip === true,
      hasSnapshot: r.has_snapshot === true,
      zones: Array.isArray(r.zones) ? r.zones.filter((z): z is string => typeof z === "string") : [],
    });
  }
  return out;
}

/** Distinct object labels across a set of events, sorted for a stable filter list. */
export function distinctLabels(events: SurveillanceEvent[]): string[] {
  return [...new Set(events.map((e) => e.label))].sort();
}

/** Fetch + normalise Frigate events. `path` is built by the router from validated params. */
export async function listEvents(path: string): Promise<SurveillanceEvent[]> {
  return normalizeEvents(await frigateJson<unknown>(path));
}

/**
 * Derive the distinct object types from recent events (Frigate exposes no stable
 * labels endpoint across versions, so we mine a generous sample of events).
 */
export async function listLabels(): Promise<string[]> {
  return distinctLabels(await listEvents("/api/events?limit=500"));
}

export interface PipeResult {
  ok: boolean;
}

/**
 * Stream a Frigate path through to an Express response. Copies the upstream
 * status + Content-Type and pipes the bytes (never buffers whole videos).
 * Resolves {ok:false} if Frigate is unreachable BEFORE any bytes are written,
 * so the caller can render a clean error; once piping starts we own the socket.
 */
export function pipeFrigate(
  path: string,
  res: import("express").Response,
  timeoutMs = MEDIA_TIMEOUT_MS,
): Promise<PipeResult> {
  return new Promise((resolve) => {
    frigateRequest(path, timeoutMs).then(
      (upstream) => {
        res.status(upstream.statusCode ?? 502);
        const ct = upstream.headers["content-type"];
        if (typeof ct === "string") res.setHeader("Content-Type", ct);
        const len = upstream.headers["content-length"];
        if (typeof len === "string") res.setHeader("Content-Length", len);
        upstream.on("error", () => res.destroy());
        upstream.pipe(res);
        resolve({ ok: true });
      },
      () => resolve({ ok: false }),
    );
  });
}
