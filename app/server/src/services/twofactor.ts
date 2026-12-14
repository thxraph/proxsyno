/**
 * Per-user TOTP two-factor auth. State (secret + hashed recovery codes) lives in
 * one managed JSON that this process is the only writer of. Recovery codes are
 * stored as SHA-256 hashes (they are high-entropy random tokens, not passwords)
 * and consumed on use.
 *
 * Lockout recovery: a host root shell can delete a user's entry from the state
 * file to turn 2FA off for that account.
 */
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { ApiError } from "../util/errors.js";
import { generateSecret, verifyTOTP, otpauthURL, totpAt } from "../util/totp.js";

interface TwoFactorRecord {
  secret: string; // base32
  enabled: boolean;
  recovery: string[]; // sha256 hex of each UNUSED recovery code
  lastStep?: number; // TOTP time-step last accepted at login (replay guard)
}

type StateMap = Record<string, TwoFactorRecord>;

const RECOVERY_COUNT = 10;

const sha256 = (s: string): string => crypto.createHash("sha256").update(s).digest("hex");
const normalizeCode = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

async function readState(): Promise<StateMap> {
  try {
    return JSON.parse(await fs.readFile(config.twoFactorStatePath, "utf8")) as StateMap;
  } catch {
    return {};
  }
}

async function writeState(state: StateMap): Promise<void> {
  await fs.mkdir(path.dirname(config.twoFactorStatePath), { recursive: true });
  const tmp = `${config.twoFactorStatePath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fs.rename(tmp, config.twoFactorStatePath);
}

/** Whether 2FA is active for a user (drives the login flow). */
export async function isTwoFactorEnabled(user: string): Promise<boolean> {
  const rec = (await readState())[user];
  return !!rec?.enabled;
}

export async function getTwoFactorStatus(user: string): Promise<{ enabled: boolean }> {
  return { enabled: await isTwoFactorEnabled(user) };
}

/** Begin enrollment: mint a fresh (unconfirmed) secret and return its QR. */
export async function startSetup(
  user: string,
): Promise<{ secret: string; otpauthUrl: string; qrDataUrl: string }> {
  const secret = generateSecret();
  await withLock(config.twoFactorStatePath, async () => {
    const state = await readState();
    if (state[user]?.enabled) {
      throw ApiError.conflict("Two-factor is already enabled; disable it first");
    }
    state[user] = { secret, enabled: false, recovery: [] };
    await writeState(state);
  });
  const otpauthUrl = otpauthURL(user, secret);
  const qrDataUrl = await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 });
  return { secret, otpauthUrl, qrDataUrl };
}

/** Confirm enrollment with a code; on success enable 2FA and mint recovery codes. */
export async function enable(user: string, code: string): Promise<{ recoveryCodes: string[] }> {
  const plaintext = Array.from({ length: RECOVERY_COUNT }, () => {
    const hex = crypto.randomBytes(5).toString("hex"); // 10 hex chars
    return `${hex.slice(0, 5)}-${hex.slice(5)}`;
  });

  await withLock(config.twoFactorStatePath, async () => {
    const state = await readState();
    const rec = state[user];
    if (!rec) throw ApiError.badRequest("Start setup before enabling");
    if (rec.enabled) throw ApiError.conflict("Two-factor is already enabled");
    if (!verifyTOTP(rec.secret, code)) throw ApiError.badRequest("Incorrect code");
    rec.enabled = true;
    rec.recovery = plaintext.map((c) => sha256(normalizeCode(c)));
    await writeState(state);
  });

  return { recoveryCodes: plaintext };
}

/** Disable 2FA for a user, requiring a valid TOTP or recovery code. */
export async function disable(user: string, code: string): Promise<void> {
  await withLock(config.twoFactorStatePath, async () => {
    const state = await readState();
    const rec = state[user];
    if (!rec?.enabled) throw ApiError.badRequest("Two-factor is not enabled");
    if (!codeMatches(rec, code)) throw ApiError.badRequest("Incorrect code");
    delete state[user];
    await writeState(state);
  });
}

/** True if `code` is a valid TOTP or an unused recovery code (checked in place). */
function codeMatches(rec: TwoFactorRecord, code: string): boolean {
  if (verifyTOTP(rec.secret, code)) return true;
  const h = sha256(normalizeCode(code));
  return rec.recovery.includes(h);
}

/** The TOTP time-step (±1 for skew) `code` matches, or null. Checks all steps. */
function matchedStep(secret: string, code: string, nowMs = Date.now()): number | null {
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const counter = Math.floor(nowMs / 30_000);
  let match: number | null = null;
  for (let w = -1; w <= 1; w++) {
    const step = counter + w;
    const expected = Buffer.from(totpAt(secret, step * 30_000));
    if (crypto.timingSafeEqual(expected, Buffer.from(clean))) match = step;
  }
  return match;
}

/**
 * Verify a login-time second factor. Accepts a current TOTP not used before
 * (each time-step is accepted at most once, so an observed code can't be
 * replayed), or an unused recovery code (which is then consumed). The whole
 * check-and-consume runs under the state lock so concurrent attempts can't
 * double-spend a code.
 */
export async function verifyLogin(user: string, code: string): Promise<boolean> {
  return withLock(config.twoFactorStatePath, async () => {
    const state = await readState();
    const rec = state[user];
    if (!rec?.enabled) return false;

    const step = matchedStep(rec.secret, code);
    if (step !== null) {
      if (rec.lastStep !== undefined && step <= rec.lastStep) return false;
      rec.lastStep = step;
      await writeState(state);
      return true;
    }

    const h = sha256(normalizeCode(code));
    if (!rec.recovery.includes(h)) return false;
    rec.recovery = rec.recovery.filter((x) => x !== h);
    await writeState(state);
    return true;
  });
}

/** Drop a user's 2FA enrollment (on account deletion, so a recreated account
 * with the same name doesn't inherit the old secret). No-op if none. */
export async function removeUser(user: string): Promise<void> {
  await withLock(config.twoFactorStatePath, async () => {
    const state = await readState();
    if (!(user in state)) return;
    delete state[user];
    await writeState(state);
  });
}
