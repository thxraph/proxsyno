/**
 * Cooling: host temperatures, fan speeds, and PWM fan control via hwmon sysfs.
 *
 * Everything is read straight from /sys/class/hwmon (no lm-sensors dependency);
 * the one exception is NVIDIA's proprietary driver, which publishes no hwmon
 * node, so cards on it are read through `nvidia-smi` (see nvidia.ts) and joined
 * in as a synthetic `nvidia` chip that contributes temperatures only.
 *
 * Each chip gets a stable id derived from its `name` file (duplicates
 * are suffixed `-2`, `-3`, …), so a sensor/channel is addressed as
 * `<chip>/temp<n>` or `<chip>/pwm<n>` and survives hwmon renumbering across
 * reboots. Ids from the API are always resolved through a fresh scan — a client
 * string never becomes part of a path.
 *
 * Control is a software loop (`startCoolingController`, wired in index.ts): every
 * tick it reads the configured temperature source, interpolates the fan's curve,
 * and writes the PWM duty. Taking a channel over means writing `1` (manual) to
 * `pwm<n>_enable`; the previous value is remembered so the channel can be handed
 * back to the board firmware — on switching back to "auto", when the sensor stops
 * reading (fail-safe), and on service shutdown (synchronously, so the write lands
 * before exit).
 */
import { promises as fs, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { readNvidiaGpus } from "./nvidia.js";

const HWMON = "/sys/class/hwmon";

// A temperature reading outside this range is a disabled/unwired sensor (boards
// report 0 °C or a large negative for headers with no thermistor attached).
const TEMP_MIN_C = 0;
const TEMP_MAX_C = 150;

// Below this, a powered component isn't reporting its temperature — it's sitting
// on a sensor's floor. Colder than a cold room, so real readings don't trip it.
const TEMP_PLAUSIBLE_MIN_C = 15;

/** Raw-PWM deadband: don't rewrite the duty for a few raw steps (avoids churn). */
const PWM_DEADBAND = 3;

export interface TempSensor {
  /** `<chip>/temp<n>` — stable across reboots. */
  id: string;
  /** hwmon `temp<n>_label` when present, else `temp<n>`. */
  label: string;
  tempC: number;
  /** Manufacturer critical threshold, when the chip reports a plausible one. */
  critC?: number;
  /** False when the reading can't be taken at face value (`isReliableTemp`). */
  reliable: boolean;
  /** Whether a fan curve may be driven by it (`reportsTemperature`). */
  curveSource: boolean;
}

export interface FanReading {
  id: string;
  label: string;
  rpm: number;
}

/** How the board is currently driving a PWM channel. */
export type PwmMode = "manual" | "firmware" | "full";

export interface PwmChannel {
  /** `<chip>/pwm<n>`. */
  id: string;
  label: string;
  /** Current duty cycle, 0-100. */
  percent: number;
  mode: PwmMode;
  /**
   * Whether *this* process is driving the channel. `mode: "manual"` only says
   * the channel isn't on firmware control — the BIOS or another tool can have
   * left it that way, so the two must not be conflated in the UI.
   */
  controlled: boolean;
  /** RPM of the same-index fan header, when the chip reports one. */
  rpm?: number;
}

export interface CoolingChip {
  id: string;
  /** Raw hwmon chip name, e.g. "nct6776", "k10temp". */
  name: string;
  temps: TempSensor[];
  fans: FanReading[];
  pwms: PwmChannel[];
}

export interface CoolingStatus {
  /** false when the host exposes no hwmon temperatures or fans at all. */
  available: boolean;
  chips: CoolingChip[];
}

export type FanMode = "auto" | "manual" | "curve";

export interface CurvePoint {
  tempC: number;
  percent: number;
}

export interface FanControl {
  /** Which PWM channel this configures (`<chip>/pwm<n>`). */
  pwmId: string;
  /** auto = leave the board firmware in charge. */
  mode: FanMode;
  /** Fixed duty for `manual`, 0-100. */
  percent: number;
  /** Temperature source driving `curve` (`<chip>/temp<n>`). */
  sensorId: string;
  /** Ramp points for `curve`, ascending by temperature. */
  points: CurvePoint[];
}

export interface CoolingConfig {
  controls: FanControl[];
}

const DEFAULT_CONFIG: CoolingConfig = { controls: [] };

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

/**
 * Whether the driver reports a temperature at all. Pre-Zen `k10temp` (family
 * 10h-16h) doesn't: it reports Tctl, which the kernel documents as a control
 * value on an arbitrary scale, and which drifts below ambient at idle. Zen
 * labels its sensors (`Tctl`, `Tdie`, `Tccd1`), so an *unlabelled* k10temp
 * sensor is the non-physical one.
 *
 * This is a property of the driver, not of the current reading, so it can't
 * flip between scans — which is what makes it safe to gate curve sources on.
 */
export function reportsTemperature(chipName: string, hasLabel: boolean): boolean {
  return !(chipName === "k10temp" && !hasLabel);
}

/**
 * Whether a reading can be taken at face value *right now*: a real temperature
 * source, reading something a powered component could plausibly be. Chips whose
 * thermal register the driver reads badly sit near a floor (a Trinity radeon
 * iGPU reads 9-16 °C while the package is at 50 °C), so a reading colder than a
 * cold room is a floor, not a temperature. Drives the UI's warning tag only —
 * unlike `reportsTemperature` this tracks the live value, so a sensor hovering
 * at the threshold would flap if a curve's validity depended on it.
 */
export function isReliableTemp(chipName: string, hasLabel: boolean, tempC: number): boolean {
  return reportsTemperature(chipName, hasLabel) && tempC >= TEMP_PLAUSIBLE_MIN_C;
}

/** hwmon chip names are short and tame; keep ids to a strict charset anyway. */
function sanitize(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 32) || "chip";
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return (await fs.readFile(file, "utf8")).trim();
  } catch {
    return undefined;
  }
}

async function readNum(file: string): Promise<number | undefined> {
  const text = await readText(file);
  if (text === undefined) return undefined;
  const n = Number.parseInt(text, 10);
  return Number.isFinite(n) ? n : undefined;
}

interface ChipDir {
  id: string;
  name: string;
  dir: string;
}

/** hwmon directories in numeric order, each with a stable, unique id. */
async function listChipDirs(): Promise<ChipDir[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(HWMON);
  } catch {
    return [];
  }
  const dirs = entries
    .filter((d) => /^hwmon\d+$/.test(d))
    .sort((a, b) => Number.parseInt(a.slice(5), 10) - Number.parseInt(b.slice(5), 10));

  const used = new Map<string, number>();
  const out: ChipDir[] = [];
  for (const d of dirs) {
    const name = await readText(`${HWMON}/${d}/name`);
    if (!name) continue;
    const base = sanitize(name);
    const seen = (used.get(base) ?? 0) + 1;
    used.set(base, seen);
    out.push({ id: seen === 1 ? base : `${base}-${seen}`, name, dir: `${HWMON}/${d}` });
  }
  return out;
}

/** A scan carries the live readings plus the paths the controller writes to. */
interface Scan {
  status: CoolingStatus;
  /** temp sensor id → °C */
  tempC: Map<string, number>;
  /** temp sensor id → critical °C (only when the chip reports a plausible one) */
  critC: Map<string, number>;
  /** pwm id → { duty file, enable file (absent on chips without one), raw duty, full-scale } */
  pwm: Map<string, { file: string; enableFile?: string; raw: number; mode: PwmMode; scale: number; chip: string }>;
}

function pwmMode(enable: number | undefined): PwmMode {
  if (enable === 1) return "manual";
  if (enable === 0) return "full";
  return "firmware"; // 2..5 (thermal cruise / smart fan), or no enable file
}

/**
 * Full-scale duty for a channel. hwmon's convention is 0-255, but drivers that
 * expose a `pwm<n>_max` mean it: nouveau, for one, runs a 0-100 scale and
 * rejects anything above it with EINVAL. Reading the cap off the chip covers
 * both without a per-driver table.
 */
function pwmScale(max: number | undefined): number {
  return max !== undefined && max > 0 && max <= 255 ? max : 255;
}

export function dutyPercent(raw: number, scale: number): number {
  return clampPct((raw / scale) * 100);
}

export function dutyRaw(percent: number, scale: number): number {
  return Math.round((clampPct(percent) / 100) * scale);
}

async function scan(): Promise<Scan> {
  const chips: CoolingChip[] = [];
  const tempC = new Map<string, number>();
  const critC = new Map<string, number>();
  const pwm: Scan["pwm"] = new Map();

  for (const chip of await listChipDirs()) {
    let files: string[];
    try {
      files = await fs.readdir(chip.dir);
    } catch {
      continue;
    }

    const temps: TempSensor[] = [];
    const fans: FanReading[] = [];
    const pwms: PwmChannel[] = [];
    const rpmByIndex = new Map<string, number>();

    for (const file of files.sort()) {
      const temp = file.match(/^temp(\d+)_input$/);
      if (temp) {
        const raw = await readNum(`${chip.dir}/${file}`);
        if (raw === undefined) continue;
        const c = raw / 1000;
        if (c <= TEMP_MIN_C || c >= TEMP_MAX_C) continue; // disabled / unwired
        const n = temp[1]!;
        const id = `${chip.id}/temp${n}`;
        const rawLabel = await readText(`${chip.dir}/temp${n}_label`);
        const rounded = Math.round(c * 10) / 10;
        const sensor: TempSensor = {
          id,
          label: rawLabel || `temp${n}`,
          tempC: rounded,
          reliable: isReliableTemp(chip.name, !!rawLabel, rounded),
          curveSource: reportsTemperature(chip.name, !!rawLabel),
        };
        // crit is the vendor shutdown point; max is a softer "high". Either is
        // only useful as an emergency trigger when it looks sane.
        const critRaw =
          (await readNum(`${chip.dir}/temp${n}_crit`)) ?? (await readNum(`${chip.dir}/temp${n}_max`));
        if (critRaw !== undefined) {
          const crit = critRaw / 1000;
          if (crit >= 40 && crit < TEMP_MAX_C) {
            sensor.critC = Math.round(crit);
            critC.set(id, sensor.critC);
          }
        }
        temps.push(sensor);
        tempC.set(id, sensor.tempC);
        continue;
      }

      const fan = file.match(/^fan(\d+)_input$/);
      if (fan) {
        const rpm = await readNum(`${chip.dir}/${file}`);
        if (rpm === undefined || rpm < 0) continue;
        const n = fan[1]!;
        const label = (await readText(`${chip.dir}/fan${n}_label`)) || `fan${n}`;
        fans.push({ id: `${chip.id}/fan${n}`, label, rpm });
        rpmByIndex.set(n, rpm);
        continue;
      }

      const duty = file.match(/^pwm(\d+)$/);
      if (duty) {
        const raw = await readNum(`${chip.dir}/${file}`);
        if (raw === undefined) continue;
        const n = duty[1]!;
        const id = `${chip.id}/pwm${n}`;
        const enableFile = files.includes(`pwm${n}_enable`) ? `${chip.dir}/pwm${n}_enable` : undefined;
        const enable = enableFile ? await readNum(enableFile) : undefined;
        // A negative mode is a driver saying it has no fan control for this
        // channel (nouveau reports -1 on cards it can't drive); every write then
        // fails, so don't offer it as something the user can take over.
        if (enable !== undefined && enable < 0) continue;
        const scale = pwmScale(await readNum(`${chip.dir}/pwm${n}_max`));
        const mode = pwmMode(enable);
        const channel: PwmChannel = {
          id,
          label: `pwm${n}`,
          percent: dutyPercent(raw, scale),
          mode,
          controlled: takenOver.has(id),
        };
        // Boards wire pwm<n> to fan<n>; surface the RPM next to its control.
        const rpm = rpmByIndex.get(n);
        if (rpm !== undefined) channel.rpm = rpm;
        pwms.push(channel);
        pwm.set(id, { file: `${chip.dir}/${file}`, ...(enableFile ? { enableFile } : {}), raw, mode, scale, chip: chip.name });
      }
    }

    if (temps.length || fans.length || pwms.length) {
      chips.push({ id: chip.id, name: chip.name, temps, fans, pwms });
    }
  }

  // GPUs on NVIDIA's proprietary driver have no hwmon node — nvidia-smi is the
  // only way to see them. Read-only: they contribute curve sources, not fans.
  const gpus = await readNvidiaGpus();
  if (gpus.length > 0) {
    const temps = gpus.map((gpu) => {
      const id = `nvidia/temp${gpu.index + 1}`;
      tempC.set(id, gpu.tempC);
      return { id, label: gpu.name, tempC: gpu.tempC, reliable: true, curveSource: true };
    });
    chips.push({ id: "nvidia", name: "nvidia", temps, fans: [], pwms: [] });
  }

  return { status: { available: chips.length > 0, chips }, tempC, critC, pwm };
}

/** Live temperatures / fans / PWM channels. */
export async function readCooling(): Promise<CoolingStatus> {
  return (await scan()).status;
}

/**
 * Ids the API may reference, for validating a submitted config. `sensorIds`
 * lists only sensors a curve may be driven by — a source that isn't reporting a
 * temperature would hold the fans down while the hardware actually heats up.
 */
export async function listCoolingIds(): Promise<{ pwmIds: string[]; sensorIds: string[] }> {
  const s = await scan();
  const sensorIds = s.status.chips.flatMap((c) => c.temps.filter((t) => t.curveSource).map((t) => t.id));
  return { pwmIds: [...s.pwm.keys()], sensorIds };
}

// ---------------------------------------------------------------------------
// Curve evaluation (pure — unit-tested)
// ---------------------------------------------------------------------------

function clampPct(n: number): number {
  // A non-finite duty would reach sysfs as "NaN" and be rejected (EINVAL); a
  // curve we can't evaluate means "we don't know" → full speed, as elsewhere.
  if (!Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * Duty for a temperature: flat below the first point and above the last, linear
 * in between. An empty curve means "we don't know" → full speed.
 */
export function curvePercent(points: CurvePoint[], tempC: number): number {
  // Two points at the same temperature are ambiguous; keep the higher duty so
  // the ambiguity always resolves towards more airflow.
  const byTemp = new Map<number, number>();
  for (const p of points) {
    byTemp.set(p.tempC, Math.max(byTemp.get(p.tempC) ?? -Infinity, p.percent));
  }
  const pts = [...byTemp].map(([t, percent]) => ({ tempC: t, percent })).sort((a, b) => a.tempC - b.tempC);
  if (pts.length === 0) return 100;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (tempC <= first.tempC) return clampPct(first.percent);
  if (tempC >= last.tempC) return clampPct(last.percent);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (tempC <= b.tempC) {
      const span = b.tempC - a.tempC;
      const f = span <= 0 ? 1 : (tempC - a.tempC) / span;
      return clampPct(a.percent + f * (b.percent - a.percent));
    }
  }
  return clampPct(last.percent);
}

/**
 * The duty to drive a channel at, or `null` for "hand the channel back to the
 * board firmware". Fail-safe by design: a curve whose sensor has disappeared
 * releases the channel rather than holding a stale speed, and a sensor at or
 * above its critical temperature forces 100% whatever the curve says.
 */
export function targetPercent(
  control: FanControl,
  tempC: number | undefined,
  critC: number | undefined,
): number | null {
  if (control.mode === "auto") return null;
  if (control.mode === "manual") return clampPct(control.percent);
  if (tempC === undefined) return null;
  if (critC !== undefined && tempC >= critC) return 100;
  return curvePercent(control.points, tempC);
}

// ---------------------------------------------------------------------------
// Persisted config (mirrors ups.ts / scrub.ts)
// ---------------------------------------------------------------------------

export async function getCoolingConfig(): Promise<CoolingConfig> {
  try {
    const raw = JSON.parse(await fs.readFile(config.coolingConfigPath, "utf8"));
    return { controls: Array.isArray(raw.controls) ? raw.controls : [] };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function saveCoolingConfig(cfg: CoolingConfig): Promise<CoolingConfig> {
  return withLock(config.coolingConfigPath, async () => {
    await fs.mkdir(path.dirname(config.coolingConfigPath), { recursive: true });
    const tmp = `${config.coolingConfigPath}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
    await fs.rename(tmp, config.coolingConfigPath);
    return cfg;
  });
}

// ---------------------------------------------------------------------------
// Control loop
// ---------------------------------------------------------------------------

/** `pwm<n>_enable` value for automatic (firmware) control on common drivers. */
const AUTO_ENABLE = "2";

/**
 * Firmware-automatic `pwm<n>_enable` for a chip. On the nct6775 family
 * (nct6775/6776/6779/6791…) "5" is Smart Fan IV — the board's own curve — while
 * "2" is thermal cruise; it87 and most others use "2".
 */
export function autoEnableFor(chipName: string): string {
  return /^nct67\d\d$/.test(chipName) ? "5" : AUTO_ENABLE;
}

/** Channels this process has taken over, with the enable value to restore. */
const takenOver = new Map<string, { enableFile: string; previous: string }>();

/** Put a channel in manual mode, remembering how the firmware had it. */
async function takeOver(id: string, entry: { enableFile?: string; mode: PwmMode; chip: string }): Promise<void> {
  if (!entry.enableFile) return; // chip drives the duty file directly
  if (entry.mode === "manual" && takenOver.has(id)) return;
  if (!takenOver.has(id)) {
    const previous = (await readText(entry.enableFile)) ?? "";
    // Only remember a firmware mode. A channel already in manual ("1") — e.g.
    // left there by a crash mid-takeover — or unreadable is handed back to the
    // driver's automatic/firmware mode, rather than left pinned at whatever duty
    // it last had.
    const restore = previous === "" || previous === "1" ? autoEnableFor(entry.chip) : previous;
    takenOver.set(id, { enableFile: entry.enableFile, previous: restore });
  }
  await fs.writeFile(entry.enableFile, "1");
}

/**
 * Write a duty to a channel. A channel the board firmware still owns rejects the
 * write (drivers answer EINVAL or EBUSY), which is what happens whenever our
 * idea of its mode is stale — the firmware can take a channel back on its own,
 * and the scan behind this pass is already a few milliseconds old. Re-assert
 * manual once and retry before giving up on the channel.
 */
async function writeDuty(file: string, raw: number, enableFile?: string): Promise<void> {
  try {
    await fs.writeFile(file, String(raw));
  } catch (err) {
    if (!enableFile) throw err;
    await fs.writeFile(enableFile, "1");
    await fs.writeFile(file, String(raw));
  }
}

/** Hand a channel back to the board firmware. Synchronous so it can run at exit. */
function release(id: string): void {
  const saved = takenOver.get(id);
  takenOver.delete(id);
  if (!saved) return;
  try {
    writeFileSync(saved.enableFile, saved.previous);
  } catch {
    // Rejected (driver lacks that mode) → try the common automatic mode once;
    // a channel that vanished (module unloaded) fails here too — give up.
    if (saved.previous === AUTO_ENABLE) return;
    try {
      writeFileSync(saved.enableFile, AUTO_ENABLE);
    } catch {
      /* nothing to restore */
    }
  }
}

/** Release every channel we control. Used on shutdown. */
export function releaseAllFans(): void {
  for (const id of [...takenOver.keys()]) release(id);
}

/** One control pass: apply each configured channel, release the rest. */
export async function applyCooling(): Promise<void> {
  const cfg = await getCoolingConfig();
  if (cfg.controls.length === 0 && takenOver.size === 0) return;

  const s = await scan();
  const active = new Set<string>();

  for (const control of cfg.controls) {
    const entry = s.pwm.get(control.pwmId);
    if (!entry) continue; // channel not present on this host any more
    const target = targetPercent(control, s.tempC.get(control.sensorId), s.critC.get(control.sensorId));
    if (target === null) continue; // auto / sensor gone → released below
    active.add(control.pwmId);
    const raw = dutyRaw(target, entry.scale);
    // A board that refuses software fan control on one channel must not take the
    // whole pass — or the save that triggered it — down with it.
    try {
      await takeOver(control.pwmId, entry);
      if (Math.abs(raw - entry.raw) >= PWM_DEADBAND || entry.mode !== "manual") {
        await writeDuty(entry.file, raw, entry.enableFile);
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[proxsyno] cooling: ${control.pwmId} rejected ${raw}/${entry.scale}:`, err);
    }
  }

  for (const id of [...takenOver.keys()]) {
    if (!active.has(id)) release(id);
  }
}

/**
 * Background fan controller. Returns a stop function that halts the loop and
 * hands every controlled channel back to the board firmware.
 */
export function startCoolingController(): () => void {
  const tick = (): void => {
    applyCooling().catch((err) => {
      // eslint-disable-next-line no-console
      console.error("[proxsyno] cooling tick failed:", err);
    });
  };
  tick();
  const timer = setInterval(tick, config.coolingIntervalSec * 1000);
  // 'exit' also fires when the process dies of an uncaught exception or
  // rejection, so the fans are handed back on a crash too (not on SIGKILL).
  process.on("exit", releaseAllFans);
  return () => {
    clearInterval(timer);
    process.off("exit", releaseAllFans);
    releaseAllFans();
  };
}
