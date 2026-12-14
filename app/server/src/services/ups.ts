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
 * seconds on battery) is persisted + exposed AND enforced here for NUT: a
 * background monitor (`startUpsMonitor`, wired in index.ts) polls status and
 * powers the host off when a threshold is crossed. apcupsd installations run
 * their own shutdown, so `evaluateUpsShutdown` skips them to avoid double-firing.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { run } from "../util/exec.js";

export interface UpsStatus {
  /** false when neither NUT nor apcupsd reports a UPS. */
  available: boolean;
  /** Which daemon reported the status. */
  provider?: "nut" | "apcupsd";
  /** UPS name (NUT section label, or apcupsd UPSNAME), when available. */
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
  /** Master toggle for the auto-shutdown behaviour. */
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

async function getNutStatus(): Promise<UpsStatus> {
  let name: string | undefined;
  try {
    name = await detectUpsName();
  } catch {
    // upsc missing, upsd not running, or no UPS listed → nothing to report.
    return { available: false };
  }
  if (!name || !NAME_RE.test(name)) return { available: false };

  try {
    const { stdout } = await run("upsc", [name], { timeoutMs: 5000 });
    return { available: true, name, ...parseUpsc(stdout) };
  } catch {
    return { available: false };
  }
}

/**
 * Live status, trying NUT first then apcupsd. Whichever daemon actually reports
 * a UPS wins; `provider` records which one so the UI can offer the right editor.
 */
export async function getUpsStatus(): Promise<UpsStatus> {
  const nut = await getNutStatus();
  if (nut.available) return { ...nut, provider: "nut" };
  const apc = await getApcupsdStatus();
  if (apc.available) return { ...apc, provider: "apcupsd" };
  return { available: false };
}

// ---------------------------------------------------------------------------
// apcupsd — status via `apcaccess`, thresholds via /etc/apcupsd/apcupsd.conf
// ---------------------------------------------------------------------------

/**
 * Parse `apcaccess status` output (` KEY      : VALUE ` lines, values often
 * carrying a unit like "12.0 Percent" / "45.0 Minutes"). Pure, for testing.
 */
export function parseApcaccess(stdout: string): Omit<UpsStatus, "available" | "provider"> {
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
    const n = Number.parseFloat(v); // leading number, ignoring the trailing unit
    return Number.isFinite(n) ? n : undefined;
  };

  const status = vars.get("STATUS");
  const tokens = status ? status.split(/\s+/) : [];
  const out: Omit<UpsStatus, "available" | "provider"> = {
    online: tokens.includes("ONLINE"),
    onBattery: tokens.includes("ONBATT"),
    lowBattery: tokens.includes("LOWBATT"),
  };
  const bcharge = num("BCHARGE");
  if (bcharge !== undefined) out.batteryPct = Math.round(bcharge);
  const load = num("LOADPCT");
  if (load !== undefined) out.loadPct = Math.round(load);
  const timeleft = num("TIMELEFT"); // reported in minutes
  if (timeleft !== undefined) out.runtimeSec = Math.round(timeleft * 60);
  if (status) out.status = status;
  const model = vars.get("MODEL");
  if (model) out.model = model;
  const upsname = vars.get("UPSNAME");
  if (upsname) out.name = upsname;
  return out;
}

async function getApcupsdStatus(): Promise<UpsStatus> {
  try {
    const { stdout } = await run("apcaccess", ["status"], { timeoutMs: 5000 });
    if (!stdout.includes("STATUS")) return { available: false };
    return { available: true, ...parseApcaccess(stdout) };
  } catch {
    // apcaccess missing or apcupsd not running.
    return { available: false };
  }
}

/** How apcupsd talks to the UPS — maps to the UPSTYPE directive. */
export type ApcupsdConnectionType = "usb" | "net" | "snmp";

export interface ApcupsdConfig {
  /** UPSNAME: the UPS's name (empty = apcupsd's own default). */
  upsName: string;
  /** UPSTYPE: how apcupsd reaches the UPS. */
  connectionType: ApcupsdConnectionType;
  /** UPSCABLE: cable type (usb / ether / a cable model number). */
  cable: string;
  /** DEVICE: empty for USB, `host:port` for net, `host:port:vendor:community` for SNMP. */
  device: string;
  /** NETSERVER: run the NIS network server so clients/`apcaccess` can query. */
  netServer: boolean;
  /** NISIP: address the NIS server binds to (0.0.0.0 = all). */
  nisIp: string;
  /** NISPORT: TCP port for the NIS server (default 3551). */
  nisPort: number;
  /** TIMEOUT: shut down this many seconds after going on battery (0 = disabled). */
  timeoutSeconds: number;
  /** BATTERYLEVEL: shut down when battery charge drops below this percent. */
  batteryLevelPct: number;
  /** MINUTES: shut down when remaining runtime drops below this many minutes. */
  minutes: number;
}

// apcupsd's compiled-in defaults, used when a directive is absent/commented.
const APCUPSD_DEFAULTS: ApcupsdConfig = {
  upsName: "",
  connectionType: "usb",
  cable: "usb",
  device: "",
  netServer: true,
  nisIp: "0.0.0.0",
  nisPort: 3551,
  timeoutSeconds: 0,
  batteryLevelPct: 5,
  minutes: 3,
};

/** Read a single uncommented `KEYWORD <int>` directive (last one wins). */
function readIntDirective(text: string, kw: string, dflt: number): number {
  let val = dflt;
  const re = new RegExp(`^\\s*${kw}\\s+(\\d+)\\s*$`);
  for (const line of text.split("\n")) {
    const m = line.match(re);
    if (m) val = Number.parseInt(m[1], 10);
  }
  return val;
}

/** Read a single uncommented `KEYWORD <value>` directive (last wins); default when absent/blank. */
function readStrDirective(text: string, kw: string, dflt: string): string {
  let val = dflt;
  const re = new RegExp(`^\\s*${kw}\\s+(.+?)\\s*$`);
  for (const line of text.split("\n")) {
    const m = line.match(re);
    if (m) val = m[1];
  }
  return val;
}

/** Read an on/off directive as a boolean. */
function readBoolDirective(text: string, kw: string, dflt: boolean): boolean {
  return readStrDirective(text, kw, dflt ? "on" : "off").toLowerCase() === "on";
}

/** Parse apcupsd.conf into the fields we expose. Pure, for testing. */
export function parseApcupsdConf(text: string): ApcupsdConfig {
  const rawType = readStrDirective(text, "UPSTYPE", APCUPSD_DEFAULTS.connectionType);
  const connectionType: ApcupsdConnectionType =
    rawType === "net" || rawType === "snmp" ? rawType : "usb";
  return {
    upsName: readStrDirective(text, "UPSNAME", APCUPSD_DEFAULTS.upsName),
    connectionType,
    cable: readStrDirective(text, "UPSCABLE", APCUPSD_DEFAULTS.cable),
    device: readStrDirective(text, "DEVICE", APCUPSD_DEFAULTS.device),
    netServer: readBoolDirective(text, "NETSERVER", APCUPSD_DEFAULTS.netServer),
    nisIp: readStrDirective(text, "NISIP", APCUPSD_DEFAULTS.nisIp),
    nisPort: readIntDirective(text, "NISPORT", APCUPSD_DEFAULTS.nisPort),
    timeoutSeconds: readIntDirective(text, "TIMEOUT", APCUPSD_DEFAULTS.timeoutSeconds),
    batteryLevelPct: readIntDirective(text, "BATTERYLEVEL", APCUPSD_DEFAULTS.batteryLevelPct),
    minutes: readIntDirective(text, "MINUTES", APCUPSD_DEFAULTS.minutes),
  };
}

/** Rewrite each directive in-place (or append if absent). Pure, for testing. */
export function editApcupsdConf(text: string, cfg: ApcupsdConfig): string {
  // Replace an existing active `KEYWORD ...` line, or append one. `line` may be
  // the keyword alone (e.g. a blank USB `DEVICE`). Commented lines (starting `#`)
  // never match, so they are preserved.
  const set = (body: string, kw: string, value: string): string => {
    const line = value === "" ? kw : `${kw} ${value}`;
    const re = new RegExp(`^[ \\t]*${kw}([ \\t]+.*)?$`, "m");
    if (re.test(body)) return body.replace(re, line);
    const nl = body.length === 0 || body.endsWith("\n") ? "" : "\n";
    return `${body}${nl}${line}\n`;
  };
  // Drop an active directive entirely (used to clear an optional value like UPSNAME).
  const remove = (body: string, kw: string): string =>
    body.replace(new RegExp(`^[ \\t]*${kw}([ \\t]+.*)?$\\n?`, "m"), "");

  let out = editableText(text);
  out = cfg.upsName === "" ? remove(out, "UPSNAME") : set(out, "UPSNAME", cfg.upsName);
  out = set(out, "UPSCABLE", cfg.cable);
  out = set(out, "UPSTYPE", cfg.connectionType);
  out = set(out, "DEVICE", cfg.device);
  out = set(out, "NETSERVER", cfg.netServer ? "on" : "off");
  out = set(out, "NISIP", cfg.nisIp);
  out = set(out, "NISPORT", String(cfg.nisPort));
  out = set(out, "TIMEOUT", String(cfg.timeoutSeconds));
  out = set(out, "BATTERYLEVEL", String(cfg.batteryLevelPct));
  out = set(out, "MINUTES", String(cfg.minutes));
  return out;
}

// Guard against a non-string sneaking through.
function editableText(text: string): string {
  return typeof text === "string" ? text : "";
}

export async function getApcupsdConfig(): Promise<ApcupsdConfig> {
  const text = await fs.readFile(config.apcupsdConf, "utf8");
  return parseApcupsdConf(text);
}

export async function saveApcupsdConfig(cfg: ApcupsdConfig): Promise<ApcupsdConfig> {
  return withLock(config.apcupsdConf, async () => {
    const text = await fs.readFile(config.apcupsdConf, "utf8");
    const stat = await fs.stat(config.apcupsdConf);
    const next = editApcupsdConf(text, cfg);
    const tmp = `${config.apcupsdConf}.proxsyno.tmp`;
    await fs.writeFile(tmp, next, { mode: stat.mode & 0o777 });
    await fs.rename(tmp, config.apcupsdConf);
    // Apply immediately: apcupsd re-reads its config on restart.
    await run("systemctl", ["restart", "apcupsd"]);
    return parseApcupsdConf(next);
  });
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

// ---------------------------------------------------------------------------
// Auto-shutdown enforcement (NUT only — apcupsd enforces its own thresholds)
// ---------------------------------------------------------------------------

/** Carry-forward timers threaded across monitor ticks (null = not on battery). */
export interface UpsMonitorState {
  /** When the host was first seen continuously on battery. */
  onBatterySince: number | null;
  /** When the "shut down now" condition (LB or charge ≤ threshold) first held. */
  criticalSince: number | null;
}

export interface UpsShutdownDecision extends UpsMonitorState {
  /** Whether the host should be shut down now. */
  shutdown: boolean;
  /** Human-readable trigger, for the log. */
  reason?: string;
}

/**
 * Decide whether the host should shut down, given the live status, the policy,
 * the carry-forward timers, now, and the debounce window. Pure (no I/O) so the
 * trigger logic is unit-testable. Only acts for a NUT UPS: apcupsd runs its own
 * shutdown, so proxsyno must not double-enforce it. A `0` threshold opts that
 * specific trigger out.
 *
 * The "shut down now" conditions — the UPS's low-battery (LB) flag and charge ≤
 * `minBatteryPct` — must hold **continuously for `confirmMs`** before firing, so
 * a transient bad reading (a UPS self-test briefly asserting LB/OB, or a single
 * garbled poll) can't power the host off. The time trigger is inherently
 * sustained (it's measured from `onBatterySince`).
 */
export function evaluateUpsShutdown(
  status: UpsStatus,
  policy: UpsPolicy,
  state: UpsMonitorState,
  now: number,
  confirmMs: number,
): UpsShutdownDecision {
  const OFF: UpsShutdownDecision = { onBatterySince: null, criticalSince: null, shutdown: false };
  if (!policy.enabled) return OFF;
  if (!status.available || status.provider !== "nut") return OFF;
  if (!status.onBattery) return OFF;

  const since = state.onBatterySince ?? now;
  const elapsedMs = now - since;

  // The instantaneous "critical" condition, and how long it has held.
  const pctCritical =
    policy.minBatteryPct > 0 &&
    status.batteryPct !== undefined &&
    status.batteryPct <= policy.minBatteryPct;
  const lbCritical = status.lowBattery === true;
  const critical = pctCritical || lbCritical;
  const criticalSince = critical ? (state.criticalSince ?? now) : null;
  const criticalConfirmed = critical && now - criticalSince! >= confirmMs;

  const timeTrigger = policy.onBatterySeconds > 0 && elapsedMs >= policy.onBatterySeconds * 1000;

  let reason: string | undefined;
  if (criticalConfirmed) {
    reason = lbCritical
      ? "UPS reports low battery (LB)"
      : `battery ${status.batteryPct}% ≤ ${policy.minBatteryPct}%`;
  } else if (timeTrigger) {
    reason = `on battery ${Math.round(elapsedMs / 1000)}s ≥ ${policy.onBatterySeconds}s`;
  }

  return {
    onBatterySince: since,
    criticalSince,
    shutdown: criticalConfirmed || timeTrigger,
    reason,
  };
}

/**
 * Background monitor: polls UPS status and, per the persisted policy, shuts the
 * host down when a NUT UPS crosses a threshold on battery. Returns a stop fn
 * (mirrors the other recorders). apcupsd installations self-enforce and are
 * skipped by `evaluateUpsShutdown`.
 */
export function startUpsMonitor(shutdown: () => Promise<void>): () => void {
  let state: UpsMonitorState = { onBatterySince: null, criticalSince: null };
  let triggered = false;
  const confirmMs = config.upsShutdownConfirmSec * 1000;

  const tick = async (): Promise<void> => {
    const [policy, status] = await Promise.all([getUpsPolicy(), getUpsStatus()]);
    const decision = evaluateUpsShutdown(status, policy, state, Date.now(), confirmMs);
    state = { onBatterySince: decision.onBatterySince, criticalSince: decision.criticalSince };
    // Back online / disabled → clear the latch so a later event can fire again.
    if (decision.onBatterySince === null) triggered = false;

    if (decision.shutdown && !triggered) {
      triggered = true;
      // eslint-disable-next-line no-console
      console.warn(`[proxsyno] UPS auto-shutdown: ${decision.reason ?? "policy threshold reached"}`);
      try {
        await shutdown();
      } catch (err) {
        // Retry next tick if scheduling the shutdown failed.
        triggered = false;
        // eslint-disable-next-line no-console
        console.error("[proxsyno] UPS auto-shutdown failed to start:", err);
      }
    }
  };

  const timer = setInterval(() => {
    tick().catch((err) => {
      // eslint-disable-next-line no-console
      console.error("[proxsyno] UPS monitor tick failed:", err);
    });
  }, config.upsMonitorIntervalSec * 1000);

  return () => clearInterval(timer);
}
