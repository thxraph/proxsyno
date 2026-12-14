/**
 * Session token signing/verifying. Tokens are short-lived JWTs carrying the
 * authenticated user's name, groups, and admin flag. The secret comes from env.
 */
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

export type Role = "admin" | "viewer";

export interface SessionUser {
  name: string;
  groups: string[];
  /** "viewer" is read-only; "admin" has full write access. */
  role: Role;
  /** Convenience mirror of `role === "admin"`, kept for existing call sites. */
  isAdmin: boolean;
}

interface SessionClaims extends SessionUser {
  /** standard claims added by jsonwebtoken: iat, exp, jti */
  jti?: string;
}

/** A verified token: the user payload plus the session id used for revocation. */
export interface VerifiedSession extends SessionUser {
  jti: string;
}

export function signSession(user: SessionUser, jti: string): string {
  return jwt.sign(user, config.jwtSecret, {
    algorithm: "HS256",
    expiresIn: config.sessionTtlSec,
    issuer: "proxsyno",
    subject: user.name,
    jwtid: jti,
  });
}

// ---------------------------------------------------------------------------
// Pending-2FA token: bridges the password step and the TOTP step of login. It
// is NOT a session — a distinct issuer/purpose means it can never be accepted by
// verifySession (different issuer) and vice-versa.
// ---------------------------------------------------------------------------

const PENDING_ISSUER = "proxsyno-2fa";

export function signPending2fa(username: string): string {
  return jwt.sign({ purpose: "2fa" }, config.jwtSecret, {
    algorithm: "HS256",
    expiresIn: config.twoFactorPendingTtlSec,
    issuer: PENDING_ISSUER,
    subject: username,
    jwtid: randomUUID(),
  });
}

export interface PendingTwoFactor {
  username: string;
  jti: string;
  exp: number; // unix seconds
}

// jti → exp of pending tokens already exchanged for a session (single use).
const consumedPending = new Map<string, number>();

/** Returns the pending login if the token is valid and unused, else null. */
export function verifyPending2fa(token: string): PendingTwoFactor | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret, {
      issuer: PENDING_ISSUER,
      algorithms: ["HS256"],
    }) as { purpose?: string; sub?: string; jti?: string; exp?: number };
    if (decoded.purpose !== "2fa" || typeof decoded.sub !== "string") return null;
    if (typeof decoded.jti !== "string" || typeof decoded.exp !== "number") return null;
    if (consumedPending.has(decoded.jti)) return null;
    return { username: decoded.sub, jti: decoded.jti, exp: decoded.exp };
  } catch {
    return null;
  }
}

/** Mark a pending token used; false if it already was (test-and-set). */
export function consumePending2fa(jti: string, exp: number): boolean {
  const now = Math.floor(Date.now() / 1000);
  for (const [k, e] of consumedPending) if (e <= now) consumedPending.delete(k);
  if (consumedPending.has(jti)) return false;
  consumedPending.set(jti, exp);
  return true;
}

/** Undo consumePending2fa after a failed code, so the user can retry. */
export function releasePending2fa(jti: string): void {
  consumedPending.delete(jti);
}

/** Verify a token; returns the user payload (+ jti) or null if invalid/expired. */
export function verifySession(token: string): VerifiedSession | null {
  try {
    // Pin the algorithm so a forged token can't downgrade to "none"/another alg.
    const decoded = jwt.verify(token, config.jwtSecret, {
      issuer: "proxsyno",
      algorithms: ["HS256"],
    }) as SessionClaims;
    if (typeof decoded.name !== "string" || !Array.isArray(decoded.groups)) return null;
    if (typeof decoded.jti !== "string") return null;
    // Role is always set at signing time; treat anything other than an explicit
    // "viewer" as admin only when the legacy isAdmin flag agrees, else viewer
    // (fail safe — a malformed token never silently gains write access).
    const role: Role =
      decoded.role === "viewer"
        ? "viewer"
        : decoded.role === "admin"
          ? "admin"
          : decoded.isAdmin
            ? "admin"
            : "viewer";
    return {
      name: decoded.name,
      groups: decoded.groups,
      role,
      isAdmin: role === "admin",
      jti: decoded.jti,
    };
  } catch {
    return null;
  }
}
