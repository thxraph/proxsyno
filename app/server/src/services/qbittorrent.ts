/**
 * qBittorrent WebUI (API v2) integration — a SECOND Download Station backend
 * alongside the built-in aria2/wget fetcher (services/downloads.ts).
 *
 * We drive an EXISTING qBittorrent instance over HTTP only (no shell). The
 * connection URL is configured via QBITTORRENT_URL and, per the secrets rule,
 * credentials come from the environment (QBITTORRENT_USER / QBITTORRENT_PASS) —
 * never hardcoded. Auth is a cookie session: POST /api/v2/auth/login returns an
 * `SID` cookie which we cache and re-send; a 403 triggers one transparent
 * re-login.
 *
 * Like the Frigate reverse proxy (services/surveillance.ts), getQbStatus()
 * degrades gracefully to {available:false} instead of throwing when qBittorrent
 * is unconfigured or unreachable, so the UI can show a friendly setup note.
 *
 * Torrents are normalized to a task shape compatible with the built-in
 * DownloadJob so the frontend can render both backends uniformly.
 */
import { config } from "../config.js";
import { ApiError } from "../util/errors.js";
import type { DownloadStatus } from "./downloads.js";

const TIMEOUT_MS = 8_000;

export type QbAction = "pause" | "resume" | "remove";

/** Normalized torrent — mirrors the built-in DownloadJob where it makes sense. */
export interface QbTorrent {
  hash: string;
  name: string;
  status: DownloadStatus;
  bytesTotal: number;
  bytesDone: number;
  /** Download speed in bytes/sec (0 unless actively downloading). */
  speed: number;
  /** Completion fraction in [0, 1], straight from qBittorrent. */
  progress: number;
  /** Epoch ms the torrent was added (0 if unknown). */
  addedAt: number;
  /** Raw qBittorrent state string (e.g. "stalledUP"), for reference. */
  state: string;
}

export interface QbStatus {
  /** qBittorrent answered — torrents are meaningful. */
  available: boolean;
  /** QBITTORRENT_URL is set (vs. the feature being switched off entirely). */
  configured: boolean;
  /** Base URL for an "open qBittorrent" link (empty when unconfigured). */
  ui: string;
  torrents: QbTorrent[];
  /** Populated when configured but unreachable/unauthenticated. */
  error?: string;
}

/** The subset of GET /api/v2/torrents/info fields we consume. */
export interface RawTorrent {
  hash: string;
  name: string;
  size: number;
  completed: number;
  progress: number;
  dlspeed: number;
  state: string;
  added_on: number;
}

// ---------------------------------------------------------------------------
// Pure normalizer (unit-tested — no I/O)
// ---------------------------------------------------------------------------

/**
 * Collapse qBittorrent's many state strings onto the five DownloadStatus values
 * the UI already understands. A finished torrent (progress 1) reads as "done"
 * regardless of whether it is still seeding.
 */
export function mapQbState(state: string, progress: number): DownloadStatus {
  if (state === "error" || state === "missingFiles") return "error";
  if (progress >= 1) return "done";
  if (state.startsWith("paused") || state.startsWith("stopped")) return "paused";
  if (state === "downloading" || state === "forcedDL" || state === "stalledDL" || state === "metaDL") {
    return "active";
  }
  // queuedDL, checkingDL, checkingResumeData, allocating, moving, …
  return "queued";
}

export function normalizeTorrent(t: RawTorrent): QbTorrent {
  const progress = Number.isFinite(t.progress) ? t.progress : 0;
  const status = mapQbState(t.state, progress);
  return {
    hash: t.hash,
    name: t.name,
    status,
    bytesTotal: Number(t.size) || 0,
    bytesDone: Number(t.completed) || 0,
    speed: status === "active" ? Number(t.dlspeed) || 0 : 0,
    progress,
    addedAt: Number(t.added_on) > 0 ? Number(t.added_on) * 1000 : 0,
    state: t.state,
  };
}

// ---------------------------------------------------------------------------
// HTTP client (cookie session)
// ---------------------------------------------------------------------------

function settings() {
  return {
    base: config.qbittorrentUrl.replace(/\/+$/, ""),
    user: config.qbittorrentUser,
    pass: config.qbittorrentPass,
  };
}

export function isConfigured(): boolean {
  return config.qbittorrentUrl.trim() !== "";
}

let sid: string | null = null;

async function timedFetch(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function login(): Promise<void> {
  const { base, user, pass } = settings();
  const res = await timedFetch(`${base}/api/v2/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      // qBittorrent's CSRF guard checks Referer/Origin against its own host.
      Referer: base + "/",
    },
    body: new URLSearchParams({ username: user, password: pass }).toString(),
  });
  if (res.status === 403) {
    throw new Error("qBittorrent refused login (banned IP or CSRF check)");
  }
  const text = (await res.text()).trim();
  if (!res.ok || text !== "Ok.") {
    throw new Error("qBittorrent authentication failed — check QBITTORRENT_USER/PASS");
  }
  // Node's fetch (undici) exposes multiple Set-Cookie headers via getSetCookie().
  const cookies = res.headers.getSetCookie?.() ?? [];
  const joined = cookies.join("; ") || res.headers.get("set-cookie") || "";
  const m = /SID=([^;]+)/.exec(joined);
  if (!m) throw new Error("qBittorrent did not return a session cookie");
  sid = m[1];
}

/** Authenticated request with one transparent re-login on a 403. */
async function qbFetch(path: string, init: RequestInit = {}, allowRetry = true): Promise<Response> {
  const { base } = settings();
  if (!sid) await login();
  const res = await timedFetch(`${base}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), Cookie: `SID=${sid}`, Referer: base + "/" },
  });
  if (res.status === 403 && allowRetry) {
    sid = null;
    await login();
    return qbFetch(path, init, false);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Public API (consumed by routes/downloads.ts)
// ---------------------------------------------------------------------------

export async function getQbStatus(): Promise<QbStatus> {
  if (!isConfigured()) {
    return { available: false, configured: false, ui: "", torrents: [] };
  }
  const { base } = settings();
  try {
    const res = await qbFetch("/api/v2/torrents/info");
    if (!res.ok) throw new Error(`qBittorrent list failed (HTTP ${res.status})`);
    const raw = (await res.json()) as RawTorrent[];
    return { available: true, configured: true, ui: base, torrents: raw.map(normalizeTorrent) };
  } catch (err) {
    return {
      available: false,
      configured: true,
      ui: base,
      torrents: [],
      error: err instanceof Error ? err.message : "qBittorrent is unreachable",
    };
  }
}

/** Add one or more torrents by magnet URI or http(s) .torrent URL. */
export async function addQbTorrent(urls: string): Promise<void> {
  if (!isConfigured()) throw ApiError.badRequest("qBittorrent is not configured");
  // /torrents/add expects multipart/form-data; FormData lets fetch build it.
  const form = new FormData();
  form.append("urls", urls);
  let res: Response;
  try {
    res = await qbFetch("/api/v2/torrents/add", { method: "POST", body: form });
  } catch (err) {
    throw ApiError.badRequest(
      err instanceof Error ? `qBittorrent unreachable: ${err.message}` : "qBittorrent unreachable",
    );
  }
  const text = (await res.text()).trim();
  if (!res.ok || text === "Fails.") {
    throw ApiError.badRequest("qBittorrent rejected the torrent (bad URL/magnet?)");
  }
}

/**
 * qBittorrent 5.x (WebAPI 2.11) renamed torrents/pause→stop and resume→start
 * and dropped the old names. Try the new name first, fall back on a 404.
 */
const ACTION_ENDPOINTS: Record<QbAction, string[]> = {
  pause: ["stop", "pause"],
  resume: ["start", "resume"],
  remove: ["delete"],
};

export async function actionQbTorrent(hash: string, action: QbAction): Promise<void> {
  if (!isConfigured()) throw ApiError.badRequest("qBittorrent is not configured");
  const params = new URLSearchParams({ hashes: hash });
  // Only drop the qBittorrent list entry; downloaded files are left on disk,
  // matching the built-in backend's "remove" semantics.
  if (action === "remove") params.set("deleteFiles", "false");
  let res!: Response;
  try {
    for (const endpoint of ACTION_ENDPOINTS[action]) {
      res = await qbFetch(`/api/v2/torrents/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      });
      if (res.status !== 404) break;
    }
  } catch (err) {
    throw ApiError.badRequest(
      err instanceof Error ? `qBittorrent unreachable: ${err.message}` : "qBittorrent unreachable",
    );
  }
  if (!res.ok) throw ApiError.badRequest(`qBittorrent ${action} failed (HTTP ${res.status})`);
}
