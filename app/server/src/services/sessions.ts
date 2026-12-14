/**
 * Server-side session registry. JWTs stay the auth token, but each carries a
 * `jti` recorded here so sessions can be *listed* and *revoked* — something a
 * purely stateless JWT can't do. `isActive` is synchronous (called per request
 * in requireAuth); persistence to disk is async and best-effort.
 *
 * Fail-closed: a token whose jti is absent from the registry is treated as
 * revoked. (So on first deploy of this feature, existing tokens are rejected
 * and everyone re-logs in — the intended one-time cost of gaining revocation.)
 */
import { promises as fs, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { config } from "../config.js";

export interface SessionRecord {
  jti: string;
  user: string;
  ip: string;
  userAgent: string;
  iat: number; // unix seconds
  exp: number; // unix seconds
}

const sessions = new Map<string, SessionRecord>();

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

// Load persisted sessions synchronously at boot (dropping any already expired)
// so the very first request can check revocation without an async hop.
try {
  const raw = JSON.parse(readFileSync(config.sessionsStatePath, "utf8")) as SessionRecord[];
  const now = nowSec();
  if (Array.isArray(raw)) {
    for (const r of raw) {
      if (r && typeof r.jti === "string" && typeof r.exp === "number" && r.exp > now) {
        sessions.set(r.jti, r);
      }
    }
  }
} catch {
  // No file yet / unreadable — start empty.
}

let writeChain: Promise<void> = Promise.resolve();
function persist(): void {
  const snapshot = JSON.stringify([...sessions.values()]);
  writeChain = writeChain.then(async () => {
    const tmp = config.sessionsStatePath + ".tmp";
    try {
      await fs.writeFile(tmp, snapshot, { mode: 0o600 });
      await fs.rename(tmp, config.sessionsStatePath);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("[proxsyno] sessions persist failed:", err);
    }
  });
}

/** Register a new session; returns its generated jti for embedding in the JWT. */
export function createSession(rec: Omit<SessionRecord, "jti">): string {
  const jti = randomUUID();
  sessions.set(jti, { jti, ...rec });
  persist();
  return jti;
}

/** True if jti names a live (non-revoked, non-expired) session. */
export function isActive(jti: string | undefined): boolean {
  if (!jti) return false;
  const r = sessions.get(jti);
  if (!r) return false;
  if (r.exp <= nowSec()) {
    sessions.delete(jti);
    persist();
    notifyRevoked(jti);
    return false;
  }
  return true;
}

// Notified with each revoked jti, so holders of long-lived connections (open
// WebSockets) can tear them down — revocation otherwise only bites per request.
const revokeListeners = new Set<(jti: string) => void>();
export function onRevoke(listener: (jti: string) => void): void {
  revokeListeners.add(listener);
}
function notifyRevoked(jti: string): void {
  for (const l of revokeListeners) {
    try {
      l(jti);
    } catch {
      /* a failing listener must not block revocation */
    }
  }
}

/** The live record for a jti, if any. */
export function getSession(jti: string): SessionRecord | undefined {
  return isActive(jti) ? sessions.get(jti) : undefined;
}

export function revoke(jti: string): boolean {
  const existed = sessions.delete(jti);
  if (existed) {
    persist();
    notifyRevoked(jti);
  }
  return existed;
}

/** Revoke every session belonging to a user (e.g. after a password change). */
export function revokeUser(user: string): number {
  let n = 0;
  for (const [jti, r] of sessions) {
    if (r.user === user) {
      sessions.delete(jti);
      notifyRevoked(jti);
      n++;
    }
  }
  if (n > 0) persist();
  return n;
}

/**
 * Drop expired sessions, notifying revoke listeners so their open WebSockets
 * close too (call periodically — expiry otherwise only bites per request).
 * Returns how many were pruned.
 */
export function pruneExpired(): number {
  const now = nowSec();
  let n = 0;
  for (const [jti, r] of sessions) {
    if (r.exp <= now) {
      sessions.delete(jti);
      notifyRevoked(jti);
      n++;
    }
  }
  if (n > 0) persist();
  return n;
}

/** Live sessions, newest first. Prunes expired records as a side effect. */
export function listSessions(): SessionRecord[] {
  pruneExpired();
  return [...sessions.values()].sort((a, b) => b.iat - a.iat);
}
