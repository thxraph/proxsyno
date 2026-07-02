/**
 * Service watchdog: a per-service "restart on failure" toggle implemented as a
 * systemd drop-in. Enabling writes `<unit>.service.d/proxsyno-restart.conf`
 * with `Restart=on-failure` and runs `systemctl daemon-reload`; disabling
 * removes it. Only proxsyno-managed drop-ins are touched — never the unit's
 * shipped configuration.
 *
 * Security: the unit name comes from the UI (Proxmox's service list). It is
 * validated against a strict systemd-unit charset before it ever reaches a
 * filesystem path or a `systemctl` argv, so it can't traverse or inject.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { ApiError } from "../util/errors.js";
import { run } from "../util/exec.js";

// Base unit name (without the `.service` suffix): systemd's allowed charset,
// minus anything that could escape a path — no slash, no `..`, no whitespace.
const UNIT_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}$/;
const DROPIN_FILE = "proxsyno-restart.conf";

export function isValidUnit(unit: string): boolean {
  return UNIT_RE.test(unit);
}

function assertUnit(unit: string): string {
  if (!isValidUnit(unit)) throw ApiError.badRequest("Invalid service name");
  return unit;
}

function dropinDir(unit: string): string {
  return path.join(config.systemdDir, `${unit}.service.d`);
}

/** The drop-in file content for an enabled watchdog. */
export function renderDropin(restartSec: number): string {
  return (
    [
      "# Managed by proxsyno — service watchdog. Delete to disable.",
      "[Service]",
      "Restart=on-failure",
      `RestartSec=${restartSec}`,
    ].join("\n") + "\n"
  );
}

export interface WatchdogState {
  unit: string;
  enabled: boolean;
}

/** Base unit names that currently have a proxsyno watchdog drop-in. */
export async function listWatchdogUnits(): Promise<string[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(config.systemdDir, { withFileTypes: true });
  } catch {
    return []; // dir missing (e.g. non-systemd host)
  }
  const out: string[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const m = e.name.match(/^(.+)\.service\.d$/);
    if (!m) continue;
    try {
      await fs.access(path.join(config.systemdDir, e.name, DROPIN_FILE));
      out.push(m[1]);
    } catch {
      // no proxsyno drop-in in this .d dir
    }
  }
  return out.sort();
}

export async function setWatchdog(
  unit: string,
  enabled: boolean,
  restartSec = 5,
): Promise<WatchdogState> {
  assertUnit(unit);
  const dir = dropinDir(unit);
  const file = path.join(dir, DROPIN_FILE);
  if (enabled) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(file, renderDropin(restartSec), { mode: 0o644 });
  } else {
    await fs.rm(file, { force: true });
    // Remove the .d dir if we left it empty (ignore if it still holds other drop-ins).
    await fs.rmdir(dir).catch(() => {});
  }
  // Apply the unit change; the new policy takes effect on the next start/failure.
  await run("systemctl", ["daemon-reload"]);
  return { unit, enabled };
}
