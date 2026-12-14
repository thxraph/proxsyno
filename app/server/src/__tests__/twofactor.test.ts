/**
 * Round-trips the 2FA service against a temp state file: setup → enable →
 * verify (TOTP + recovery consumption) → disable. Env must be set before the
 * service (and its `config`) is imported.
 */
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { totpAt } from "../util/totp.js";

const STATE = path.join(os.tmpdir(), `proxsyno-2fa-${process.pid}-${new Date().getTime()}.json`);
process.env.TWOFACTOR_STATE = STATE;

let svc: typeof import("../services/twofactor.js");

beforeAll(async () => {
  svc = await import("../services/twofactor.js");
});

beforeEach(async () => {
  await fs.rm(STATE, { force: true });
});

const code = (secret: string) => totpAt(secret, Date.now());

describe("twofactor service", () => {
  it("is disabled until enrollment is confirmed", async () => {
    expect(await svc.isTwoFactorEnabled("alice")).toBe(false);
    const { secret } = await svc.startSetup("alice");
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    // Still not enabled until a code is confirmed.
    expect(await svc.isTwoFactorEnabled("alice")).toBe(false);
  });

  it("rejects enable with a wrong code, accepts the right one and mints 10 codes", async () => {
    const { secret } = await svc.startSetup("bob");
    await expect(svc.enable("bob", "000000")).rejects.toThrow();
    const { recoveryCodes } = await svc.enable("bob", code(secret));
    expect(recoveryCodes).toHaveLength(10);
    expect(await svc.isTwoFactorEnabled("bob")).toBe(true);
  });

  it("verifyLogin accepts a TOTP, rejects a bad code", async () => {
    const { secret } = await svc.startSetup("carol");
    await svc.enable("carol", code(secret));
    expect(await svc.verifyLogin("carol", code(secret))).toBe(true);
    expect(await svc.verifyLogin("carol", "000000")).toBe(false);
  });

  it("recovery codes work once and are then consumed", async () => {
    const { secret } = await svc.startSetup("dave");
    const { recoveryCodes } = await svc.enable("dave", code(secret));
    const rc = recoveryCodes[0]!;
    expect(await svc.verifyLogin("dave", rc)).toBe(true); // consumes it
    expect(await svc.verifyLogin("dave", rc)).toBe(false); // already used
    // A different, still-unused code remains valid.
    expect(await svc.verifyLogin("dave", recoveryCodes[1]!)).toBe(true);
  });

  it("disable requires a valid code and clears state", async () => {
    const { secret } = await svc.startSetup("erin");
    await svc.enable("erin", code(secret));
    await expect(svc.disable("erin", "000000")).rejects.toThrow();
    await svc.disable("erin", code(secret));
    expect(await svc.isTwoFactorEnabled("erin")).toBe(false);
  });

  it("rejects a replayed TOTP code (same time-step)", async () => {
    const { secret } = await svc.startSetup("gina");
    await svc.enable("gina", code(secret));
    const c = code(secret);
    expect(await svc.verifyLogin("gina", c)).toBe(true);
    expect(await svc.verifyLogin("gina", c)).toBe(false);
  });

  it("a recovery code can't be spent twice by concurrent logins", async () => {
    const { secret } = await svc.startSetup("hank");
    const { recoveryCodes } = await svc.enable("hank", code(secret));
    const rc = recoveryCodes[0]!;
    const results = await Promise.all([svc.verifyLogin("hank", rc), svc.verifyLogin("hank", rc)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("removeUser drops the enrollment", async () => {
    const { secret } = await svc.startSetup("ivan");
    await svc.enable("ivan", code(secret));
    await svc.removeUser("ivan");
    expect(await svc.isTwoFactorEnabled("ivan")).toBe(false);
  });

  it("refuses a fresh setup while already enabled", async () => {
    const { secret } = await svc.startSetup("frank");
    await svc.enable("frank", code(secret));
    await expect(svc.startSetup("frank")).rejects.toThrow();
  });
});
