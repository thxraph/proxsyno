/**
 * Fan-controller autodetect: find the Super-I/O hwmon driver for this board,
 * load it, and make it stick across reboots.
 *
 * Boards hide their fan chip behind a driver the kernel does not autoload —
 * nothing in the ISA/LPC path advertises itself, so `modprobe` is the probe.
 * Each candidate is loaded in turn and kept only if a chip with PWM channels
 * appears; anything that binds nothing is unloaded again, and a module that was
 * already loaded before we started is never touched.
 *
 * The candidate list is a fixed constant — a module name never comes from a
 * request — so `modprobe` runs through the args-array exec wrapper with no
 * caller-controlled input at all.
 */
import { promises as fs } from "node:fs";
import { readCooling } from "./cooling.js";
import { run, CommandError, CommandNotFoundError } from "../util/exec.js";
import { resetCpuTempSensor } from "./system.js";

/** systemd reads every *.conf here at boot and modprobes what it finds. */
const MODULES_LOAD_FILE = "/etc/modules-load.d/proxsyno-cooling.conf";

/**
 * Super-I/O hwmon drivers, commonest first. Only chips that expose PWM fan
 * control are worth trying — a temperature-only driver wouldn't let the panel
 * do anything the panel doesn't already do.
 */
const CANDIDATES = [
  "nct6775", // Nuvoton NCT67xx — most consumer boards since ~2011
  "it87", // ITE IT86xx/87xx — the other half, plus most OEM/prebuilt boards
  "nct6683", // Nuvoton NCT6683D — some ASRock/EVGA
  "w83627ehf", // older Winbond
  "w83627hf",
  "f71882fg", // Fintek
  "smsc47m1", // SMSC LPC47M
] as const;

export interface DetectResult {
  /** "already" = a fan chip was there before we did anything. */
  status: "already" | "detected" | "none";
  /** Module that produced the fan chip (null when it was already loaded). */
  module: string | null;
  /** hwmon `name` of the chip now driving fans. */
  chip: string | null;
  /** Whether the module was written to /etc/modules-load.d (survives reboot). */
  persisted: boolean;
  /** Candidates actually probed, in order. */
  tried: string[];
}

/** hwmon `name` of the first chip exposing PWM channels, if any. */
async function fanChip(): Promise<string | null> {
  const status = await readCooling();
  return status.chips.find((c) => c.pwms.length > 0)?.name ?? null;
}

async function loadedModules(): Promise<Set<string>> {
  const text = await fs.readFile("/proc/modules", "utf8").catch(() => "");
  return new Set(text.split("\n").map((l) => l.split(" ")[0]!.replace(/-/g, "_")).filter(Boolean));
}

async function modprobe(module: string, remove = false): Promise<boolean> {
  try {
    await run("modprobe", remove ? ["-r", module] : [module], { timeoutMs: 15_000 });
    return true;
  } catch (err) {
    // A driver that finds no chip exits non-zero ("No such device") — that is a
    // normal negative result, not something to report as a failure.
    if (err instanceof CommandError || err instanceof CommandNotFoundError) return false;
    throw err;
  }
}

/**
 * Probe for a fan controller. Idempotent: returns `already` without touching
 * anything when the host is already driving fans.
 */
export async function detectFanController(): Promise<DetectResult> {
  const existing = await fanChip();
  if (existing) {
    return { status: "already", module: null, chip: existing, persisted: false, tried: [] };
  }

  const preloaded = await loadedModules();
  const tried: string[] = [];

  for (const module of CANDIDATES) {
    if (preloaded.has(module.replace(/-/g, "_"))) continue; // already in, and it found nothing
    tried.push(module);

    // A probe pulls in dependencies (nct6775 brings nct6775_core), and it can
    // leave them behind even when it fails to bind — so unwind by diff, not by
    // removing the one name we asked for.
    const before = await loadedModules();
    const loaded = await modprobe(module);
    const chip = loaded ? await fanChip() : null;
    if (chip) {
      const persisted = await persist(module);
      // The new chip may carry a better CPU sensor than whatever was resolved
      // when the service started (a Super-I/O CPUTIN on a board that had none).
      resetCpuTempSensor();
      return { status: "detected", module, chip, persisted, tried };
    }
    await unloadSince(before);
  }

  return { status: "none", module: null, chip: null, persisted: false, tried };
}

/** Remove every module that appeared since `before` — the probe's whole trace. */
async function unloadSince(before: Set<string>): Promise<void> {
  const added = [...(await loadedModules())].filter((m) => !before.has(m));
  // Reverse order: dependants first, so their dependencies stop being in use.
  for (const module of added.reverse()) await modprobe(module, true);
}

/** Make the module load at boot. A failure here doesn't undo the detection. */
async function persist(module: string): Promise<boolean> {
  try {
    await fs.mkdir("/etc/modules-load.d", { recursive: true });
    await fs.writeFile(MODULES_LOAD_FILE, `# written by proxsyno\n${module}\n`);
    return true;
  } catch {
    return false;
  }
}
