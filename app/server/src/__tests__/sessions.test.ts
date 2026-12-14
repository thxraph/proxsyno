import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

let statePath: string;
let s: typeof import("../services/sessions.js");

const now = () => Math.floor(Date.now() / 1000);
const rec = (over: Partial<import("../services/sessions.js").SessionRecord> = {}) => ({
  user: "root",
  ip: "10.0.0.1",
  userAgent: "vitest",
  iat: now(),
  exp: now() + 3600,
  ...over,
});

beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-sess-"));
  statePath = path.join(dir, "sessions.json");
  process.env.SESSIONS_STATE = statePath;
  vi.resetModules();
  s = await import("../services/sessions.js");
});

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 60)); // let pending async writes settle
  await fs.rm(path.dirname(statePath), { recursive: true, force: true });
  delete process.env.SESSIONS_STATE;
  vi.resetModules();
});

beforeEach(() => {
  // Clear registry between tests by revoking everything currently listed.
  for (const rec of s.listSessions()) s.revoke(rec.jti);
});

describe("session registry", () => {
  it("createSession makes an active session", () => {
    const jti = s.createSession(rec());
    expect(typeof jti).toBe("string");
    expect(s.isActive(jti)).toBe(true);
  });

  it("isActive is false for unknown/undefined jti", () => {
    expect(s.isActive("nope")).toBe(false);
    expect(s.isActive(undefined)).toBe(false);
  });

  it("revoke removes a session", () => {
    const jti = s.createSession(rec());
    expect(s.revoke(jti)).toBe(true);
    expect(s.isActive(jti)).toBe(false);
    expect(s.revoke(jti)).toBe(false); // already gone
  });

  it("revokeUser removes only that user's sessions", () => {
    s.createSession(rec({ user: "alice" }));
    s.createSession(rec({ user: "alice" }));
    const bob = s.createSession(rec({ user: "bob" }));
    expect(s.revokeUser("alice")).toBe(2);
    expect(s.isActive(bob)).toBe(true);
  });

  it("treats an expired session as inactive and prunes it", () => {
    const jti = s.createSession(rec({ iat: now() - 7200, exp: now() - 3600 }));
    expect(s.isActive(jti)).toBe(false);
    expect(s.listSessions().find((r) => r.jti === jti)).toBeUndefined();
  });

  it("lists sessions newest-first", () => {
    s.createSession(rec({ iat: 100 }));
    s.createSession(rec({ iat: 300 }));
    s.createSession(rec({ iat: 200 }));
    expect(s.listSessions().map((r) => r.iat)).toEqual([300, 200, 100]);
  });

  it("persists to disk", async () => {
    const jti = s.createSession(rec({ user: "carol" }));
    // Persistence is async + serialised; poll until the write lands.
    let found = false;
    for (let i = 0; i < 50 && !found; i++) {
      await new Promise((r) => setTimeout(r, 20));
      try {
        const onDisk = JSON.parse(await fs.readFile(statePath, "utf8")) as { jti: string }[];
        found = onDisk.some((r) => r.jti === jti);
      } catch {
        // file not written yet
      }
    }
    expect(found).toBe(true);
  });
});

describe("session expiry notifies revoke listeners", () => {
  it("pruneExpired drops expired sessions and fires onRevoke (closes their sockets)", () => {
    const notified: string[] = [];
    s.onRevoke((j) => notified.push(j));
    const expired = s.createSession(rec({ exp: now() - 1 }));
    const live = s.createSession(rec());
    expect(s.pruneExpired()).toBe(1);
    expect(notified).toEqual([expired]);
    expect(s.isActive(live)).toBe(true);
  });

  it("isActive on an expired session also fires onRevoke", () => {
    const notified: string[] = [];
    s.onRevoke((j) => notified.push(j));
    const expired = s.createSession(rec({ exp: now() - 1 }));
    expect(s.isActive(expired)).toBe(false);
    expect(notified).toEqual([expired]);
  });
});
