/**
 * Auth routes: PAM login → JWT cookie, logout, and session introspection.
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { pamLogin } from "../auth/pam.js";
import { resolveUser } from "../auth/roles.js";
import {
  signSession,
  verifySession,
  signPending2fa,
  verifyPending2fa,
  consumePending2fa,
  releasePending2fa,
  type SessionUser,
  type Role,
} from "../auth/jwt.js";
import { requireAuth } from "../auth/middleware.js";
import { loginKeys, totpKeys, recordFailure, recordSuccess, retryAfterMs } from "../auth/rateLimit.js";
import { createSession, getSession, listSessions, revoke } from "../services/sessions.js";
import {
  isTwoFactorEnabled,
  getTwoFactorStatus,
  startSetup,
  enable as enable2fa,
  disable as disable2fa,
  verifyLogin as verify2fa,
} from "../services/twofactor.js";
import { ApiError, asyncHandler } from "../util/errors.js";

export const authRouter = Router();

export const loginSchema = z.object({
  // Constrain to a real Unix-username shape: first char alnum/underscore (so a
  // value can never be read as a `-flag` by the id/getent argv calls), no
  // whitespace or control chars. PAM would reject anything odd anyway; this is
  // defence-in-depth at the edge.
  username: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/, "Invalid username"),
  password: z.string().min(1).max(1024),
});

/** Cookie options shared by set + clear so they match (clearing needs same attrs). */
function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: config.cookieSecure, // HTTPS-only cookie; off by default for the HTTP MVP
    path: "/",
    maxAge: config.sessionTtlSec * 1000,
  };
}

/** Register a session, set the cookie, and respond `{ user }`. */
function issueSession(
  req: Request,
  res: Response,
  username: string,
  groups: string[],
  role: Role,
): void {
  const user: SessionUser = { name: username, groups, role, isAdmin: role === "admin" };
  const iat = Math.floor(Date.now() / 1000);
  const jti = createSession({
    user: username,
    ip: req.ip ?? "unknown",
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 256),
    iat,
    exp: iat + config.sessionTtlSec,
  });
  const token = signSession(user, jti);
  res.cookie(config.cookieName, token, cookieOptions());
  res.status(200).json({ user });
}

// POST /api/auth/login
authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    const keys = loginKeys(req.ip ?? "unknown", username);

    // Brute-force guard: refuse while locked out, before touching PAM.
    const locked = retryAfterMs(keys);
    if (locked > 0) {
      const secs = Math.ceil(locked / 1000);
      res.setHeader("Retry-After", String(secs));
      throw ApiError.tooManyRequests(
        "Too many failed login attempts. Try again later.",
      );
    }

    const ok = await pamLogin(username, password);
    if (!ok) {
      recordFailure(keys);
      // Generic message: never reveal whether the username exists.
      throw ApiError.unauthorized("Invalid username or password");
    }

    const { groups, role } = await resolveUser(username);
    if (!role) {
      // Authenticated but unauthorized: still counts toward the lockout so the
      // endpoint can't be probed without limit.
      recordFailure(keys);
      const allowed = config.viewerGroup
        ? `root, or members of '${config.adminGroup}' or '${config.viewerGroup}'`
        : `root or members of the '${config.adminGroup}' group`;
      throw ApiError.forbidden(`Login restricted to ${allowed}`);
    }

    // Password + authorization OK. If the account has 2FA, don't issue a session
    // yet — hand back a short-lived pending token and require the TOTP step. The
    // failure budget is reset only once that step succeeds.
    if (await isTwoFactorEnabled(username)) {
      res.status(200).json({ twoFactorRequired: true, pendingToken: signPending2fa(username) });
      return;
    }

    recordSuccess(keys);
    issueSession(req, res, username, groups, role);
  }),
);

export const totpLoginSchema = z.object({
  pendingToken: z.string().min(1),
  code: z.string().min(1).max(32),
});

// POST /api/auth/login/totp — second step of a 2FA login.
authRouter.post(
  "/login/totp",
  asyncHandler(async (req, res) => {
    const { pendingToken, code } = totpLoginSchema.parse(req.body);
    const pending = verifyPending2fa(pendingToken);
    if (!pending) throw ApiError.unauthorized("Two-factor session expired; sign in again");
    const { username } = pending;

    const keys = totpKeys(req.ip ?? "unknown", username);
    const locked = retryAfterMs(keys);
    if (locked > 0) {
      res.setHeader("Retry-After", String(Math.ceil(locked / 1000)));
      throw ApiError.tooManyRequests("Too many attempts. Try again later.");
    }

    // Single-use: claim the pending token (synchronous test-and-set) BEFORE
    // verifying, so a concurrent second submit fails without spending a TOTP
    // step or recovery code. A wrong code releases it for another try.
    if (!consumePending2fa(pending.jti, pending.exp)) {
      throw ApiError.unauthorized("Two-factor session expired; sign in again");
    }
    if (!(await verify2fa(username, code))) {
      releasePending2fa(pending.jti);
      recordFailure(keys);
      throw ApiError.unauthorized("Incorrect code");
    }

    // Re-check authorization at issue time (group membership may have changed).
    const { groups, role } = await resolveUser(username);
    if (!role) {
      recordFailure(keys);
      throw ApiError.forbidden("Account is not permitted to sign in");
    }

    recordSuccess(keys);
    issueSession(req, res, username, groups, role);
  }),
);

// POST /api/auth/logout
authRouter.post("/logout", (req, res) => {
  // Revoke the current session so a leaked token can't be replayed before exp.
  const token = req.cookies?.[config.cookieName] as string | undefined;
  const verified = token ? verifySession(token) : null;
  if (verified) revoke(verified.jti);
  // clearCookie must use matching attributes to actually remove it.
  const opts = cookieOptions();
  res.clearCookie(config.cookieName, { httpOnly: opts.httpOnly, sameSite: opts.sameSite, secure: opts.secure, path: opts.path });
  res.status(204).end();
});

// This router sits before requireWriter, so scope the session endpoints here:
// admins see/revoke every session; a viewer only their own.
function canSeeSession(user: SessionUser, sessionUser: string): boolean {
  return user.role === "admin" || sessionUser === user.name;
}

// GET /api/auth/sessions → active sessions, current one flagged
authRouter.get("/sessions", requireAuth, (req, res) => {
  const sessions = listSessions()
    .filter((s) => canSeeSession(req.user!, s.user))
    .map((s) => ({
      jti: s.jti,
      user: s.user,
      ip: s.ip,
      userAgent: s.userAgent,
      iat: s.iat,
      exp: s.exp,
      current: s.jti === req.sessionId,
    }));
  res.status(200).json({ sessions });
});

// DELETE /api/auth/sessions/:jti → revoke a session
authRouter.delete(
  "/sessions/:jti",
  requireAuth,
  asyncHandler(async (req, res) => {
    const jti = z.string().uuid().parse(req.params.jti);
    const target = getSession(jti);
    if (!target || !canSeeSession(req.user!, target.user) || !revoke(jti)) throw ApiError.notFound("Session not found");
    res.status(204).end();
  }),
);

// GET /api/auth/me
authRouter.get(
  "/me",
  requireAuth,
  (req, res) => {
    res.status(200).json({ user: req.user });
  },
);

// ---------------------------------------------------------------------------
// Two-factor (TOTP) management — the acting user manages their own 2FA.
// ---------------------------------------------------------------------------

export const codeSchema = z.object({ code: z.string().min(1).max(32) });

// GET /api/auth/2fa → { enabled }
authRouter.get(
  "/2fa",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await getTwoFactorStatus(req.user!.name));
  }),
);

// POST /api/auth/2fa/setup → { secret, otpauthUrl, qrDataUrl } (unconfirmed)
authRouter.post(
  "/2fa/setup",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await startSetup(req.user!.name));
  }),
);

// POST /api/auth/2fa/enable { code } → { recoveryCodes } (shown once)
authRouter.post(
  "/2fa/enable",
  requireAuth,
  asyncHandler(async (req, res) => {
    const { code } = codeSchema.parse(req.body);
    res.json(await enable2fa(req.user!.name, code));
  }),
);

// POST /api/auth/2fa/disable { code } → 204
authRouter.post(
  "/2fa/disable",
  requireAuth,
  asyncHandler(async (req, res) => {
    const { code } = codeSchema.parse(req.body);
    await disable2fa(req.user!.name, code);
    res.status(204).end();
  }),
);
