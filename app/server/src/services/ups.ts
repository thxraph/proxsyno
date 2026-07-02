/**
 * UPS (uninterruptible power supply) integration via NUT's client, `upsc`.
 *
 * Live status is read from `upsc <ups>` (battery charge / load / runtime and the
 * OL/OB/LB status flags). The UPS name is either the `NUT_UPS` env override or
 * the first UPS reported by `upsc -l`. Everything degrades gracefully: if NUT is
 * not installed or no UPS is configured we return `{available:false}` rather
 * than 500-ing (mirrors the storage.ts CommandNotFoundError pattern).
 *
 * The shutdown policy (shut the host down when the battery is critical / after N
 * seconds on battery) is only PERSISTED and EXPOSED here. Actually enforcing it
 * (a daemon/timer that runs `shutdown`) is deliberately DEFERRED — this pass
 * stays read-status + config-only to stay safe.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { run, CommandNotFoundError } from "../util/exec.js";

export interface UpsStatus {
  /** false when NUT/upsc is missing or no UPS is configured. */
  available: boolean;
  /** NUT UPS name (e.g. "ups"), when available. */
  name?: string;
  model?: string;
  /** battery.charge, 0..100. */
  batteryPct?: number;
  /** ups.load, 0..100. */
  loadPct?: number;
  /** battery.runtime, seconds of runtime left on battery. */
  runtimeSec?: number;
  /** Raw ups.status, e.g. "OL", "OB DISCHRG", "OL CHRG", "OB LB". */
  status?: string;
  /** OL flag — running on mains. */
  online?: boolean;
  /** OB flag — running on battery. */
  onBattery?: boolean;
  /** LB flag — battery low. */
  lowBattery?: boolean;
}

export interface UpsPolicy {
  /** Master toggle for the (deferred) auto-shutdown behaviour. */
  enabled: boolean;
  /** Shut the host down after this many seconds continuously on battery. */
  onBatterySeconds: number;
  /** Shut the host down when battery charge drops below this percent. */
  minBatteryPct: number;
}

export const DEFAULT_POLICY: UpsPolicy = {
  enabled: false,
  onBatterySeconds: 300,
  minBatteryPct: 20,
};

// NUT UPS names are `[name]` config-section labels; keep to a safe charset since
// the value reaches `upsc` as an argv entry (never a shell string).
const NAME_RE = /^[a-zA-Z0-9._-]{1,64}$/;

// ---------------------------------------------------------------------------
// Status (live, read-only)
// ---------------------------------------------------------------------------

/**
 * Parse `upsc <ups>` output (newline-separated `key: value` variables) into the
 * status fields. Pure (no I/O) so it can be unit-tested against a fixture.
 */
export function parseUpsc(stdout: string): Omit<UpsStatus, "available" | "name"> {
  const vars = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key) vars.set(key, value);
  }

  const num = (key: string): number | undefined => {
    const v = vars.get(key);
    if (v === undefined) return undefined;
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : undefined;
  };

  const status = vars.get("ups.status");
  const tokens = status ? status.split(/\s+/) : [];
  const out: Omit<UpsStatus, "available" | "name"> = {
    online: tokens.includes("OL"),
    onBattery: tokens.includes("OB"),
    lowBattery: tokens.includes("LB"),
  };

  const battery = num("battery.charge");
  if (battery !== undefined) out.batteryPct = Math.round(battery);
  const load = num("ups.load");
  if (load !== undefined) out.loadPct = Math.round(load);
  const runtime = num("battery.runtime");
  if (runtime !== undefined) out.runtimeSec = Math.round(runtime);
  if (status) out.status = status;
  const model = vars.get("ups.model") ?? vars.get("device.model");
  if (model) out.model = model;
  return out;
}

/** The env override, else the first UPS reported by `upsc -l`. */
async function detectUpsName(): Promise<string | undefined> {
  if (config.nutUps) return config.nutUps;
  const { stdout } = await run("upsc", ["-l"], { timeoutMs: 5000 });
  return stdout
    .split("\n")
    .map((s) => s.trim())
    .find(Boolean);
}

export async function getUpsStatus(): Promise<UpsStatus> {
  let name: string | undefined;
  try {
    name = await detectUpsName();
  } catch (err) {
    // upsc missing, upsd not running, or no UPS listed → nothing to report.
    if (err instanceof CommandNotFoundError) return { available: false };
    return { available: false };
  }
  if (!name || !NAME_RE.test(name)) return { available: false };

  try {
    const { stdout } = await run("upsc", [name], { timeoutMs: 5000 });
    return { available: true, name, ...parseUpsc(stdout) };
  } catch (err) {
    if (err instanceof CommandNotFoundError) return { available: false };
    return { available: false };
  }
}

// ---------------------------------------------------------------------------
// Shutdown policy (persisted JSON; mirrors scrub.ts / notifications settings)
// ---------------------------------------------------------------------------

export async function getUpsPolicy(): Promise<UpsPolicy> {
  try {
    const raw = JSON.parse(await fs.readFile(config.upsPolicyPath, "utf8"));
    // Shallow-merge onto defaults so a partial/older file stays valid.
    return {
      enabled: raw.enabled ?? DEFAULT_POLICY.enabled,
      onBatterySeconds: raw.onBatterySeconds ?? DEFAULT_POLICY.onBatterySeconds,
      minBatteryPct: raw.minBatteryPct ?? DEFAULT_POLICY.minBatteryPct,
    };
  } catch {
    return DEFAULT_POLICY;
  }
}

export async function saveUpsPolicy(policy: UpsPolicy): Promise<UpsPolicy> {
  return withLock(config.upsPolicyPath, async () => {
    await fs.mkdir(path.dirname(config.upsPolicyPath), { recursive: true });
    const tmp = `${config.upsPolicyPath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(policy, null, 2), { mode: 0o600 });
    await fs.rename(tmp, config.upsPolicyPath);
    return policy;
  });
}
