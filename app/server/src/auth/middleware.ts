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
  req.user = { name: verified.name, groups: verified.groups, isAdmin: verified.isAdmin };
  req.sessionId = verified.jti;
  next();
}

