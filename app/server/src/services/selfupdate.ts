/**
 * Self-update: report the running version and run `git pull` → build → restart
 * against the deployed checkout (config.repoDir, the systemd WorkingDirectory).
 *
 * The tricky part is that the last step restarts THIS service, which kills our
 * own process. A plain detached child would still die too: systemd's default
 * KillMode=control-group tears down the whole service cgroup on restart. So the
 * updater is launched as its OWN transient systemd unit via `systemd-run`, which
 * lives in a separate cgroup and survives the restart. The updater streams its
 * progress to a log file (config.selfUpdateLogPath) that the UI tails through
 * GET /api/system/self-update/status; "running" is derived from the transient
 * unit's liveness, so it stays correct across the restart.
 *
 * Every OS call goes through the args-array exec wrapper — no shell strings are
 * built from user input (there is none: all inputs are admin-configured paths).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { run, CommandNotFoundError } from "../util/exec.js";
import { ApiError } from "../util/errors.js";

// The transient systemd unit the updater runs as. `.service` is implied.
const UPDATE_UNIT = "proxsyno-self-update";

// The runner script shipped in the repo (deploy/self-update.sh). Resolved from
// config.repoDir so the deployed copy is always used.
const RUNNER_SCRIPT = path.join(config.repoDir, "deploy", "self-update.sh");

export interface VersionInfo {
  /** Application version string (config.version). */
  version: string;
  /** Short commit SHA of the deployed checkout, or null if not a git repo. */
  commit: string | null;
  /** Current branch name, or null. */
  branch: string | null;
  /** Uncommitted local changes present. */
  dirty: boolean;
  /** Whether a `git fetch`+compare ran (only when ?check=true). */
  checked: boolean;
  /** Commits the local branch is behind its upstream (null when unknown). */
  behind: number | null;
  /** behind > 0. false when unknown/not checked. */
  updateAvailable: boolean;
  /** Commit subjects for the pending upstream commits (newest first), when checked. */
  changelog: string[];
}

export interface SelfUpdateStatus {
  running: boolean;
  log: string;
}

/**
 * Parse `git status --porcelain` output into a dirty flag. Any non-empty,
 * non-whitespace line means the tree has uncommitted changes.
 */
export function parseDirty(porcelain: string): boolean {
  return porcelain.split("\n").some((l) => l.trim().length > 0);
}

/**
 * Parse the numeric output of `git rev-list --count HEAD..@{u}` (commits the
 * local HEAD is behind its upstream). Returns null when the value isn't a
 * non-negative integer (e.g. no upstream configured → git errored).
 */
export function parseBehind(out: string): number | null {
  const n = Number.parseInt(out.trim(), 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

async function git(args: string[]): Promise<string | null> {
  try {
    const { stdout, code } = await run("git", ["-C", config.repoDir, ...args], {
      allowNonZeroExit: true,
    });
    return code === 0 ? stdout : null;
  } catch (err) {
    if (err instanceof CommandNotFoundError) return null;
    throw err;
  }
}

/**
 * Current version/commit of the deployed checkout. When `check` is true, also
 * `git fetch` and compute how far behind upstream we are (updateAvailable).
 */
export async function getVersion(check = false): Promise<VersionInfo> {
  const [commitRaw, branchRaw, statusRaw] = await Promise.all([
    git(["rev-parse", "--short", "HEAD"]),
    git(["rev-parse", "--abbrev-ref", "HEAD"]),
    git(["status", "--porcelain"]),
  ]);

  const info: VersionInfo = {
    version: config.version,
    commit: commitRaw ? commitRaw.trim() : null,
    branch: branchRaw ? branchRaw.trim() : null,
    dirty: statusRaw != null ? parseDirty(statusRaw) : false,
    checked: false,
    behind: null,
    updateAvailable: false,
    changelog: [],
  };

  if (check && info.commit) {
    // fetch may hit the network; keep it best-effort. A missing upstream makes
    // rev-list error → parseBehind returns null → updateAvailable stays false.
    await git(["fetch", "--quiet"]);
    const behindRaw = await git(["rev-list", "--count", "HEAD..@{u}"]);
    info.checked = true;
    info.behind = behindRaw != null ? parseBehind(behindRaw) : null;
    info.updateAvailable = (info.behind ?? 0) > 0;
    if (info.updateAvailable) {
      // Commit subjects for the pending upstream commits, newest first. Capped so
      // a long-neglected checkout can't return an unbounded list.
      const logRaw = await git(["log", "--pretty=format:%s", "-n", "50", "HEAD..@{u}"]);
      info.changelog = logRaw ? logRaw.split("\n").filter((l) => l.trim() !== "") : [];
    }
  }

  return info;
}

/** True while the transient self-update unit is active (survives our restart). */
export async function isUpdating(): Promise<boolean> {
  try {
    const { stdout } = await run("systemctl", ["is-active", `${UPDATE_UNIT}.service`], {
      allowNonZeroExit: true,
    });
    const state = stdout.trim();
    return state === "active" || state === "activating";
  } catch {
    return false;
  }
}

/** Tail of the update log (last ~64 KiB) plus the running flag. */
export async function getStatus(): Promise<SelfUpdateStatus> {
  let log = "";
  try {
    const raw = await fs.readFile(config.selfUpdateLogPath, "utf8");
    log = raw.length > 65536 ? raw.slice(raw.length - 65536) : raw;
  } catch {
    /* no log yet */
  }
  return { running: await isUpdating(), log };
}

/**
 * Kick off an update: `git pull` → `make build` → `systemctl restart`, run in a
 * detached transient systemd unit so our own restart can't kill it. Returns as
 * soon as the unit is started. Refuses if one is already running (409).
 */
export async function startUpdate(): Promise<void> {
  if (await isUpdating()) {
    throw ApiError.conflict("An update is already in progress.");
  }

  // Fresh log for this run so the UI tails only the current attempt.
  await fs.mkdir(path.dirname(config.selfUpdateLogPath), { recursive: true }).catch(() => {});
  await fs.writeFile(config.selfUpdateLogPath, `Starting self-update ${new Date().toISOString()}\n`);

  try {
    // --collect garbage-collects the unit when it exits (even on failure), so a
    // later run can reuse the name. The runner gets its paths as argv — no shell
    // string is assembled here.
    await run("systemd-run", [
      "--unit",
      UPDATE_UNIT,
      "--collect",
      "--description",
      "proxsyno self-update",
      "/usr/bin/env",
      "bash",
      RUNNER_SCRIPT,
      config.repoDir,
      config.selfUpdateLogPath,
      config.serviceName,
    ]);
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal("systemd-run is not available on this host.");
    }
    throw ApiError.internal(
      `Failed to start updater: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
