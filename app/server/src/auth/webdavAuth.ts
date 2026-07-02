/**
 * HTTP Basic authentication for the WebDAV service. WebDAV clients (Finder,
 * Explorer, rclone, davfs2) can't drive the cookie/JWT + 2FA login flow, so the
 * mount authenticates each request with Basic credentials verified against the
 * same host PAM stack and the same admin/viewer policy as the web login.
 *
 * Hardening parity with the login route:
 *  - the shared brute-force limiter (auth/rateLimit) locks after repeated fails;
 *  - accounts with 2FA enabled are refused (password-only Basic auth would
 *    otherwise bypass their second factor);
 *  - a short-lived, in-memory cache of *successful* credential hashes avoids a
 *    PAM round-trip on every request in a client's burst (listings fire many).
 */
import type { NextFunction, Request, Response } from "express";
import { createHash } from "node:crypto";
import { pamLogin } from "./pam.js";
import { resolveUser } from "./roles.js";
import { loginKeys, recordFailure, recordSuccess, retryAfterMs } from "./rateLimit.js";
import { isTwoFactorEnabled } from "../services/twofactor.js";
import type { Role } from "./jwt.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by requireWebdavAuth once Basic credentials are verified. */
      davRole?: Role;
    }
  }
}

// Positive-result cache: sha256(user:pass) → {role, expiresAt}. Kept small (a
// single mount = a single credential) and short (a changed/disabled password
// takes effect within TTL). Never caches failures — those must keep hitting the
// rate limiter.
const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { role: Role; user: string; expiresAt: number }>();

function credHash(user: string, pass: string): string {
  return createHash("sha256").update(`${user}\0${pass}`).digest("hex");
}

function challenge(res: Response, status = 401, message = "Authentication required"): void {
  res.setHeader("WWW-Authenticate", 'Basic realm="proxsyno WebDAV", charset="UTF-8"');
  res.status(status).type("text/plain").send(message);
}

/** Decode an `Authorization: Basic` header into {user, pass}, or null. */
function parseBasic(header: string | undefined): { user: string; pass: string } | null {
  if (!header || !/^Basic /i.test(header)) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  } catch {
    return null;
  }
  const i = decoded.indexOf(":");
  if (i < 0) return null;
  return { user: decoded.slice(0, i), pass: decoded.slice(i + 1) };
}

export async function requireWebdavAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const creds = parseBasic(req.headers.authorization);
  if (!creds || !creds.user || !creds.pass) {
    challenge(res);
    return;
  }
  const { user, pass } = creds;

  const ip = req.ip ?? "unknown";
  const keys = loginKeys(ip, user);
  const wait = retryAfterMs(keys);
  if (wait > 0) {
    res.setHeader("Retry-After", String(Math.ceil(wait / 1000)));
    res.status(429).type("text/plain").send("Too many failed attempts. Try again later.");
    return;
  }

  // Warm cache: a recently-verified credential skips PAM + the group/2FA lookups.
  const hash = credHash(user, pass);
  const hit = cache.get(hash);
  if (hit && hit.expiresAt > Date.now()) {
    req.davRole = hit.role;
    next();
    return;
  }

  const ok = await pamLogin(user, pass);
  if (!ok) {
    recordFailure(keys);
    challenge(res);
    return;
  }

  const { role } = await resolveUser(user);
  if (!role) {
    // Valid password but the account may not sign in (not admin/viewer).
    recordFailure(keys);
    challenge(res, 403, "This account is not permitted to sign in.");
    return;
  }

  if (await isTwoFactorEnabled(user)) {
    // Don't let password-only Basic auth undercut the user's second factor.
    challenge(res, 401, "WebDAV is unavailable for accounts with two-factor authentication enabled.");
    return;
  }

  recordSuccess(keys);
  cache.set(hash, { role, user, expiresAt: Date.now() + CACHE_TTL_MS });
  req.davRole = role;
  next();
}
