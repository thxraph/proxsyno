/**
 * Auth middleware + request typing. Every route except /api/auth/login and
 * /api/health is mounted behind `requireAuth`.
 */
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { ApiError } from "../util/errors.js";
import { verifySession, type SessionUser } from "./jwt.js";
import { isActive } from "../services/sessions.js";

// Augment Express's Request so handlers can read req.user with full typing.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
      /** The verified session's jti (for session listing/revocation). */
      sessionId?: string;
    }
  }
}

/** Extract + verify the session cookie, attaching req.user. 401 otherwise. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[config.cookieName] as string | undefined;
  if (!token) {
    next(ApiError.unauthorized());
    return;
  }
  const verified = verifySession(token);
  // Fail closed: a valid signature is not enough — the session must still be in
  // the registry (not revoked / logged out / expired-and-pruned).
  if (!verified || !isActive(verified.jti)) {
    next(ApiError.unauthorized("Invalid or expired session"));
    return;
  }
  req.user = {
    name: verified.name,
    groups: verified.groups,
    role: verified.role,
    isAdmin: verified.isAdmin,
  };
  req.sessionId = verified.jti;
  next();
}

// GET/HEAD/OPTIONS are read-only; everything else mutates.
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Reject mutating requests from read-only ("viewer") sessions. Mount right after
 * `requireAuth` so it guards every resource router centrally — the app uses REST
 * verbs faithfully, so a method check is a sound authorization boundary. Auth
 * self-service (logout, own 2FA) lives on the `/auth` router mounted *before*
 * this guard and is intentionally still available to viewers.
 */
export function requireWriter(req: Request, _res: Response, next: NextFunction): void {
  if (req.user?.role === "viewer" && !READ_METHODS.has(req.method.toUpperCase())) {
    next(new ApiError(403, "read_only", "This account has read-only (viewer) access."));
    return;
  }
  next();
}

