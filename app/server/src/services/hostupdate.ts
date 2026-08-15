/**
 * Host package upgrade: run `apt-get update && apt-get dist-upgrade` on the
 * Proxmox/Debian host proxsyno runs on, streaming progress to a log the UI tails.
 *
 * Mirrors the self-update mechanism: the upgrade runs as its OWN transient
 * systemd unit (`systemd-run`) so it survives even if apt restarts a service in
 * proxsyno's cgroup, and its liveness (`systemctl is-active`) is the source of
 * truth for `running` — correct across any mid-upgrade service churn. Every OS
 * call goes through the args-array exec wrapper; the runner receives its one
 * input (the log path) as argv, never as a shell string.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { run, CommandNotFoundError } from "../util/exec.js";
import { ApiError } from "../util/errors.js";

const UPGRADE_UNIT = "proxsyno-apt-upgrade";
const RUNNER_SCRIPT = path.join(config.repoDir, "deploy", "apt-upgrade.sh");

export interface AptUpgradeStatus {
  running: boolean;
  log: string;
}

export interface PendingUpdate {
  name: string;
  /** Version apt would install. */
  version: string;
  /** True when the candidate comes from a `*-security` archive. */
  security: boolean;
}

/**
 * Parse the `Inst` lines of `apt-get -s dist-upgrade`. Pure so it can be
 * unit-tested against captured fixtures. Lines look like:
 *
 *   Inst zip [3.0-15] (3.0-15+deb13u1 Debian-Security:13/stable-security [amd64])
 *   Inst proxmox-kernel-7.0.14-12-pve-signed (7.0.14-12 Proxmox Debian Repository:stable [amd64])
 *
 * The `[old-version]` bracket is absent for packages being newly installed. The
 * security test looks only at the origin field — never the whole line, so a
 * package merely *named* like `libsecurity-*` isn't miscounted.
 */
export function parsePendingUpdates(stdout: string): PendingUpdate[] {
  const out: PendingUpdate[] = [];
  for (const line of stdout.split("\n")) {
    const m = /^Inst\s+(\S+)\s+(?:\[[^\]]*\]\s+)?\((\S+)\s+([^)]*)\)/.exec(line.trim());
    if (!m) continue;
    // Drop the trailing " [arch]" so only the origin/archive is tested.
    const origin = m[3]!.replace(/\s*\[[^\]]*\]\s*$/, "");
    out.push({ name: m[1]!, version: m[2]!, security: /-security\b/i.test(origin) });
  }
  return out;
}

/**
 * Packages apt would install or upgrade right now.
 *
 * Reads the CACHED package index — we never run `apt-get update` ourselves;
 * Proxmox's `pve-daily-update.timer` (Debian's `apt-daily.timer`) already
 * refreshes it daily, so this stays read-only and costs no network I/O at the
 * notification evaluator's cadence. `-s` simulates, taking no lock.
 */
export async function listPendingUpdates(): Promise<PendingUpdate[]> {
  const { stdout } = await run("apt-get", ["-s", "-q", "dist-upgrade"], {
    env: { LC_ALL: "C" },
    timeoutMs: 60_000,
    allowNonZeroExit: true,
  });
  return parsePendingUpdates(stdout);
}

/** True while the transient upgrade unit is active. */
export async function isUpgrading(): Promise<boolean> {
  try {
    const { stdout } = await run("systemctl", ["is-active", `${UPGRADE_UNIT}.service`], {
      allowNonZeroExit: true,
    });
    const state = stdout.trim();
    return state === "active" || state === "activating";
  } catch {
    return false;
  }
}

/** Tail of the upgrade log (last ~64 KiB) plus the running flag. */
export async function getAptUpgradeStatus(): Promise<AptUpgradeStatus> {
  let log = "";
  try {
    const raw = await fs.readFile(config.aptUpgradeLogPath, "utf8");
    log = raw.length > 65536 ? raw.slice(raw.length - 65536) : raw;
  } catch {
    /* no log yet */
  }
  return { running: await isUpgrading(), log };
}

/**
 * Kick off `apt-get update && apt-get dist-upgrade` in a detached transient unit.
 * Returns once the unit is started. Refuses if one is already running (409).
 */
export async function startAptUpgrade(): Promise<void> {
  if (await isUpgrading()) {
    throw ApiError.conflict("A package upgrade is already in progress.");
  }

  await fs.mkdir(path.dirname(config.aptUpgradeLogPath), { recursive: true }).catch(() => {});
  await fs.writeFile(config.aptUpgradeLogPath, `Starting host upgrade ${new Date().toISOString()}\n`);

  try {
    await run("systemd-run", [
      "--unit",
      UPGRADE_UNIT,
      "--collect",
      "--description",
      "proxsyno host apt upgrade",
      "/usr/bin/env",
      "bash",
      RUNNER_SCRIPT,
      config.aptUpgradeLogPath,
    ]);
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal("systemd-run is not available on this host.");
    }
    throw ApiError.internal(
      `Failed to start upgrade: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
