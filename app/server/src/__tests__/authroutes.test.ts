/**
 * Route-level checks for session scoping (viewers only see/revoke their own),
 * user deletion / group-change revocation + 2FA cleanup, and single-use pending
 * 2FA tokens. Env must be set before config-reading modules are imported.
 */
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const dir = path.join(os.tmpdir(), `proxsyno-authroutes-${process.pid}-${Date.now()}`);
process.env.SESSIONS_STATE = path.join(dir, "sessions.json");
process.env.TWOFACTOR_STATE = path.join(dir, "twofactor.json");

const userGroups: Record<string, string[]> = { victim: ["users"] };
vi.mock("../services/identities.js", () => ({
  assertHumanUser: vi.fn(async () => {}),
  deleteUser: vi.fn(async () => {}),
  listGroups: vi.fn(async () => []),
  listUsers: vi.fn(async () =>
    Object.entries(userGroups).map(([name, groups]) => ({ name, groups, uid: 1001, hasSamba: false, shell: "", home: "" })),
  ),
  createUser: vi.fn(),
  updateUser: vi.fn(async (name: string, input: { groups?: string[] }) => {
    if (input.groups) userGroups[name] = input.groups;
    return { name, groups: userGroups[name], uid: 1001, hasSamba: false, shell: "", home: "" };
  }),
}));

let server: Server;
let base = "";
let sessions: typeof import("../services/sessions.js");
let jwt: typeof import("../auth/jwt.js");
let twofactor: typeof import("../services/twofactor.js");
let cookieName = "";

function login(name: string, role: "admin" | "viewer"): { jti: string; cookie: string } {
  const now = Math.floor(Date.now() / 1000);
  const jti = sessions.createSession({ user: name, ip: "10.0.0.1", userAgent: "t", iat: now, exp: now + 3600 });
  const token = jwt.signSession({ name, groups: [], role, isAdmin: role === "admin" }, jti);
  return { jti, cookie: `${cookieName}=${token}` };
}

beforeAll(async () => {
  await fs.mkdir(dir, { recursive: true });
  const express = (await import("express")).default;
  const cookieParser = (await import("cookie-parser")).default;
  const { authRouter } = await import("../routes/auth.js");
  const { usersRouter } = await import("../routes/users.js");
  const { requireAuth } = await import("../auth/middleware.js");
  const { errorHandler } = await import("../util/errors.js");
  const { config } = await import("../config.js");
  sessions = await import("../services/sessions.js");
  jwt = await import("../auth/jwt.js");
  twofactor = await import("../services/twofactor.js");
  cookieName = config.cookieName;

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/auth", authRouter);
  app.use("/users", requireAuth, usersRouter);
  app.use(errorHandler);
  server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server?.close();
  await new Promise((r) => setTimeout(r, 60));
  await fs.rm(dir, { recursive: true, force: true });
});

describe("session endpoints are scoped for viewers", () => {
  it("a viewer lists only their own sessions; an admin sees all", async () => {
    const admin = login("root", "admin");
    const viewer = login("obs", "viewer");
    const asViewer = await (await fetch(`${base}/auth/sessions`, { headers: { cookie: viewer.cookie } })).json();
    expect(asViewer.sessions.map((s: { user: string }) => s.user)).toEqual(["obs"]);
    const asAdmin = await (await fetch(`${base}/auth/sessions`, { headers: { cookie: admin.cookie } })).json();
    expect(asAdmin.sessions.map((s: { jti: string }) => s.jti)).toEqual(
      expect.arrayContaining([admin.jti, viewer.jti]),
    );
  });

  it("a viewer cannot revoke someone else's session, but can revoke their own", async () => {
    const admin = login("root", "admin");
    const viewer = login("obs", "viewer");
    const other = login("obs", "viewer");
    const r1 = await fetch(`${base}/auth/sessions/${admin.jti}`, { method: "DELETE", headers: { cookie: viewer.cookie } });
    expect(r1.status).toBe(404);
    expect(sessions.isActive(admin.jti)).toBe(true);
    const r2 = await fetch(`${base}/auth/sessions/${other.jti}`, { method: "DELETE", headers: { cookie: viewer.cookie } });
    expect(r2.status).toBe(204);
    // Admins keep full access.
    const r3 = await fetch(`${base}/auth/sessions/${viewer.jti}`, { method: "DELETE", headers: { cookie: admin.cookie } });
    expect(r3.status).toBe(204);
  });
});

describe("user lifecycle revokes access", () => {
  it("deleting a user revokes their sessions and drops their 2FA entry", async () => {
    const admin = login("root", "admin");
    const victim = login("victim", "admin");
    await fs.writeFile(
      process.env.TWOFACTOR_STATE!,
      JSON.stringify({ victim: { secret: "JBSWY3DPEHPK3PXP", enabled: true, recovery: [] } }),
    );
    const notified: string[] = [];
    sessions.onRevoke((j) => notified.push(j));
    const r = await fetch(`${base}/users/victim`, { method: "DELETE", headers: { cookie: admin.cookie } });
    expect(r.status).toBe(204);
    expect(sessions.isActive(victim.jti)).toBe(false);
    expect(notified).toContain(victim.jti); // open WebSockets get closed via this hook
    expect(await twofactor.isTwoFactorEnabled("victim")).toBe(false);
  });

  it("changing a user's groups revokes their sessions (role is baked into the JWT)", async () => {
    const admin = login("root", "admin");
    const victim = login("victim", "admin");
    const same = await fetch(`${base}/users/victim`, {
      method: "PUT",
      headers: { cookie: admin.cookie, "content-type": "application/json" },
      body: JSON.stringify({ groups: userGroups.victim }),
    });
    expect(same.status).toBe(200);
    expect(sessions.isActive(victim.jti)).toBe(true); // unchanged groups: keep sessions
    const r = await fetch(`${base}/users/victim`, {
      method: "PUT",
      headers: { cookie: admin.cookie, "content-type": "application/json" },
      body: JSON.stringify({ groups: [] }),
    });
    expect(r.status).toBe(200);
    expect(sessions.isActive(victim.jti)).toBe(false);
  });
});

describe("pending 2FA token", () => {
  it("is single-use", () => {
    const token = jwt.signPending2fa("alice");
    const p = jwt.verifyPending2fa(token);
    expect(p?.username).toBe("alice");
    expect(jwt.consumePending2fa(p!.jti, p!.exp)).toBe(true);
    expect(jwt.consumePending2fa(p!.jti, p!.exp)).toBe(false);
    expect(jwt.verifyPending2fa(token)).toBeNull();
  });
});
