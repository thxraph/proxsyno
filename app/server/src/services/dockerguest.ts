/**
 * Docker-in-guest integration: detect and manage a Docker daemon running INSIDE
 * a Proxmox guest (qemu VM or LXC container). proxsyno runs on the host, so it
 * reaches the guest's Docker through an exec transport — never a network socket:
 *
 *   - LXC → `pct exec <vmid> -- <argv>`        (always available)
 *   - VM  → `qm guest exec <vmid> -- <argv>`   (needs qemu-guest-agent; the JSON
 *           result carries out-data/err-data/exitcode, which we parse)
 *
 * Every OS interaction goes through the args-array exec wrapper (util/exec.ts):
 * the docker command is itself an argv ARRAY (e.g. ["docker","ps","-a"]) — no
 * shell, no string interpolation. Each helper degrades gracefully when the
 * transport is unavailable rather than 500-ing.
 */
import { run, CommandNotFoundError } from "../util/exec.js";
import { ApiError } from "../util/errors.js";

// ---------------------------------------------------------------------------
// Types (mirror SPEC addendum)
// ---------------------------------------------------------------------------

export type GuestType = "qemu" | "lxc";
export type Transport = "pct" | "agent";

export type ContainerState =
  | "running"
  | "exited"
  | "created"
  | "paused"
  | "restarting"
  | "dead";

export type ContainerAction = "start" | "stop" | "restart" | "remove";

export interface DockerStatus {
  dockerInstalled: boolean;
  dockerVersion?: string;
  reachable: boolean;
  transport: Transport;
  reason?: string;
}

export interface DockerPort {
  hostIp?: string;
  hostPort?: number;
  containerPort: number;
  proto: "tcp" | "udp";
}

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  state: ContainerState;
  status: string;
  ports: DockerPort[];
  createdSec: number;
}

export interface RunPort {
  hostPort: number;
  containerPort: number;
  proto: "tcp" | "udp";
}

export interface RunVolume {
  hostPath: string;
  containerPath: string;
  readOnly: boolean;
}

export interface RunEnv {
  key: string;
  value: string;
}

export interface RunContainerInput {
  image: string;
  name?: string;
  ports: RunPort[];
  volumes: RunVolume[];
  env: RunEnv[];
  restart?: "no" | "always" | "unless-stopped" | "on-failure";
  network?: string;
  command: string[];
}

export interface ComposeProject {
  project: string;
  status: string;
  configFiles?: string[];
  services?: number;
}

export interface ComposeUpdateResult {
  pull: string;
  up: string;
}

export interface ImageUpdate {
  image: string;
  localDigest: string | null;
  remoteDigest: string | null;
  /** true = a newer registry digest exists, false = up to date, null = unknown. */
  updateAvailable: boolean | null;
}

// ---------------------------------------------------------------------------
// Exec transport
// ---------------------------------------------------------------------------

/** A transport-level failure: guest stopped, agent missing, host binary errored. */
export class GuestExecError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "GuestExecError";
  }
}

interface GuestExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function transportFor(type: GuestType): Transport {
  return type === "lxc" ? "pct" : "agent";
}

/** Phrases that mean the docker binary itself is absent inside the guest. */
function looksLikeDockerMissing(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.includes("command not found") ||
    t.includes("executable file not found") ||
    t.includes("no such file or directory") ||
    t.includes("docker: not found")
  );
}

/** Phrases that mean the exec transport itself could not reach the guest. */
function looksLikeTransportFailure(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.includes("not running") ||
    t.includes("does not exist") ||
    t.includes("guest agent") ||
    t.includes("agent is not running") ||
    t.includes("unable to open") ||
    t.includes("configuration file")
  );
}

interface QmGuestExec {
  exited?: number | boolean;
  exitcode?: number;
  signal?: number;
  "out-data"?: string;
  "err-data"?: string;
}

/**
 * Parse the JSON `qm guest exec` prints (out-data/err-data/exitcode). When the
 * command outlives qm's `--timeout`, qm prints only `{"pid":N}` (no `exited`):
 * that is a failure, not success — reported as exit code 124 (timeout).
 */
export function parseQmResult(stdout: string): GuestExecResult {
  let parsed: QmGuestExec;
  try {
    parsed = JSON.parse(stdout) as QmGuestExec;
  } catch {
    throw new GuestExecError("Could not parse qemu-guest-agent response.");
  }
  if (parsed.exited !== 1 && parsed.exited !== true) {
    return { stdout: "", stderr: "Command did not finish before the guest-agent timeout.", exitCode: 124 };
  }
  return {
    stdout: typeof parsed["out-data"] === "string" ? parsed["out-data"] : "",
    stderr: typeof parsed["err-data"] === "string" ? parsed["err-data"] : "",
    // Killed by a signal (e.g. OOM → 9) reports `signal` and no exitcode: shell
    // convention 128+N, never success.
    exitCode:
      typeof parsed.exitcode === "number"
        ? parsed.exitcode
        : typeof parsed.signal === "number"
          ? 128 + parsed.signal
          : 0,
  };
}

/**
 * Run an argv inside the guest via the appropriate transport. Returns the inner
 * command's stdout/stderr/exitCode; throws GuestExecError when the transport
 * itself fails (guest stopped, no agent) and CommandNotFoundError when qm/pct is
 * absent on the host.
 */
async function runInGuest(
  type: GuestType,
  vmid: number,
  argv: string[],
  timeoutMs = 60_000,
): Promise<GuestExecResult> {
  if (type === "lxc") {
    const r = await run("pct", ["exec", String(vmid), "--", ...argv], {
      allowNonZeroExit: true,
      timeoutMs,
    });
    // pct passes the inner exit code through as its own, so a non-zero code is
    // normal (e.g. docker reporting an error). Only a clear transport phrase with
    // no useful stdout is treated as the guest being unreachable.
    if (r.code !== 0 && !r.stdout && looksLikeTransportFailure(r.stderr)) {
      throw new GuestExecError(r.stderr.trim() || "pct exec failed");
    }
    return { stdout: r.stdout, stderr: r.stderr, exitCode: r.code };
  }

  // qemu: qm returns 0 when the agent call succeeded (the inner result is JSON);
  // a non-zero qm exit means the agent was unreachable or could not spawn.
  // Without --timeout qm waits only 30s, then returns success-looking JSON with
  // no exit code; give it the caller's budget and let the host wait a bit longer.
  const timeoutSec = String(Math.ceil(timeoutMs / 1000));
  const r = await run("qm", ["guest", "exec", String(vmid), "--timeout", timeoutSec, "--", ...argv], {
    allowNonZeroExit: true,
    timeoutMs: timeoutMs + 15_000,
  });
  if (r.code !== 0) {
    throw new GuestExecError(r.stderr.trim() || r.stdout.trim() || "qm guest exec failed");
  }
  return parseQmResult(r.stdout);
}

/**
 * Run an argv inside the guest, mapping transport problems to ApiErrors. Callers
 * inspect `exitCode` to decide whether the inner command itself failed.
 */
async function guestRun(type: GuestType, vmid: number, argv: string[], timeoutMs?: number): Promise<GuestExecResult> {
  try {
    return await runInGuest(type, vmid, argv, timeoutMs);
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal(`${err.file} is not available on this host`);
    }
    if (err instanceof GuestExecError) {
      throw new ApiError(502, "guest_unreachable", err.message);
    }
    throw err;
  }
}

/**
 * Run `docker <args>` inside the guest, mapping transport problems to ApiErrors.
 * Callers inspect `exitCode` to decide whether the docker command itself failed.
 */
async function docker(type: GuestType, vmid: number, args: string[], timeoutMs?: number): Promise<GuestExecResult> {
  return guestRun(type, vmid, ["docker", ...args], timeoutMs);
}

/** Throw a clean ApiError when a docker command exited non-zero. */
function assertDockerOk(r: GuestExecResult, fallback: string): void {
  if (r.exitCode === 0) return;
  const msg = r.stderr.trim() || r.stdout.trim() || fallback;
  if (looksLikeDockerMissing(msg)) {
    throw new ApiError(502, "docker_unavailable", "Docker is not installed in this guest.");
  }
  throw ApiError.badRequest(msg);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

/** Probe the guest: transport reachable? docker installed + daemon up? */
export async function getStatus(type: GuestType, vmid: number): Promise<DockerStatus> {
  const transport = transportFor(type);
  try {
    const r = await runInGuest(type, vmid, ["docker", "version", "--format", "{{.Server.Version}}"], 20_000);
    if (r.exitCode === 0) {
      const version = r.stdout.trim();
      const status: DockerStatus = { dockerInstalled: true, reachable: true, transport };
      if (version) status.dockerVersion = version;
      return status;
    }
    const text = `${r.stderr}\n${r.stdout}`;
    if (looksLikeDockerMissing(text)) {
      return { dockerInstalled: false, reachable: false, transport, reason: "Docker is not installed in this guest." };
    }
    // docker exists but the daemon did not answer.
    return {
      dockerInstalled: true,
      reachable: false,
      transport,
      reason: r.stderr.trim() || "Docker daemon is not reachable.",
    };
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      return { dockerInstalled: false, reachable: false, transport, reason: `${err.file} is not available on this host.` };
    }
    if (err instanceof GuestExecError) {
      if (looksLikeDockerMissing(err.message)) {
        return { dockerInstalled: false, reachable: false, transport, reason: "Docker is not installed in this guest." };
      }
      const reason =
        transport === "agent"
          ? `Guest agent not available: ${err.message}`
          : err.message;
      return { dockerInstalled: false, reachable: false, transport, reason };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------

interface PsLine {
  ID?: string;
  Names?: string;
  Image?: string;
  State?: string;
  Status?: string;
  Ports?: string;
  CreatedAt?: string;
}

function normaliseState(s: string | undefined): ContainerState {
  switch (s) {
    case "running":
    case "exited":
    case "created":
    case "paused":
    case "restarting":
    case "dead":
      return s;
    default:
      return "exited";
  }
}

/** Parse one published-port token, e.g. "0.0.0.0:8080->80/tcp" or "80/tcp". */
function parsePortToken(token: string): DockerPort | null {
  const m = token
    .trim()
    .match(/^(?:([0-9.]+|::):(\d+)->)?(\d+)\/(tcp|udp)$/);
  if (!m) return null;
  const port: DockerPort = { containerPort: Number.parseInt(m[3]!, 10), proto: m[4] as "tcp" | "udp" };
  if (m[1]) port.hostIp = m[1];
  if (m[2]) port.hostPort = Number.parseInt(m[2], 10);
  return port;
}

function parsePorts(s: string | undefined): DockerPort[] {
  if (!s) return [];
  const out: DockerPort[] = [];
  for (const token of s.split(",")) {
    const p = parsePortToken(token);
    if (p) out.push(p);
  }
  return out;
}

/** Docker's CreatedAt looks like "2024-06-30 12:00:00 +0000 UTC". */
function parseCreatedSec(s: string | undefined): number {
  if (!s) return 0;
  const ms = Date.parse(s.replace(/\s+UTC$/, ""));
  return Number.isFinite(ms) ? Math.round(ms / 1000) : 0;
}

function mapPsLine(line: PsLine): DockerContainer {
  return {
    id: line.ID ?? "",
    name: (line.Names ?? "").split(",")[0]?.trim() ?? "",
    image: line.Image ?? "",
    state: normaliseState(line.State),
    status: line.Status ?? "",
    ports: parsePorts(line.Ports),
    createdSec: parseCreatedSec(line.CreatedAt),
  };
}

/** `docker ps -a --format "{{json .}}"` → one JSON object per line. */
export async function listContainers(type: GuestType, vmid: number): Promise<DockerContainer[]> {
  const r = await docker(type, vmid, ["ps", "-a", "--no-trunc", "--format", "{{json .}}"]);
  assertDockerOk(r, "Failed to list containers.");
  const out: DockerContainer[] = [];
  for (const raw of r.stdout.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      out.push(mapPsLine(JSON.parse(trimmed) as PsLine));
    } catch {
      /* skip unparseable lines */
    }
  }
  return out;
}

/** `docker inspect <id>` → the first (and only) JSON object. */
export async function inspectContainer(type: GuestType, vmid: number, id: string): Promise<unknown> {
  const r = await docker(type, vmid, ["inspect", id]);
  if (r.exitCode !== 0) {
    const msg = r.stderr.trim() || r.stdout.trim();
    if (/no such (object|container)/i.test(msg)) throw ApiError.notFound("No such container.");
    assertDockerOk(r, "Failed to inspect container.");
  }
  try {
    const arr = JSON.parse(r.stdout) as unknown[];
    if (!Array.isArray(arr) || arr.length === 0) throw ApiError.notFound("No such container.");
    return arr[0];
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw ApiError.internal("Could not parse docker inspect output.");
  }
}

/** `docker logs --tail <n> <id>` → a tail snapshot (stdout + stderr combined). */
export async function getLogs(type: GuestType, vmid: number, id: string, tail: number): Promise<string> {
  const r = await docker(type, vmid, ["logs", "--tail", String(tail), id]);
  if (r.exitCode !== 0) {
    const msg = r.stderr.trim() || r.stdout.trim();
    if (/no such (object|container)/i.test(msg)) throw ApiError.notFound("No such container.");
    assertDockerOk(r, "Failed to read logs.");
  }
  // docker logs writes container stderr to our stderr stream; show both.
  return `${r.stdout}${r.stderr}`;
}

/** Lifecycle action. remove maps to `docker rm -f`. */
export async function containerAction(
  type: GuestType,
  vmid: number,
  id: string,
  action: ContainerAction,
): Promise<void> {
  const argv = action === "remove" ? ["rm", "-f", id] : [action, id];
  const r = await docker(type, vmid, argv, 120_000);
  if (r.exitCode !== 0) {
    const msg = r.stderr.trim() || r.stdout.trim();
    if (/no such (object|container)/i.test(msg)) throw ApiError.notFound("No such container.");
    assertDockerOk(r, `Failed to ${action} container.`);
  }
}

/** Build a `docker run -d` argv and create the container. Returns its id. */
export async function runContainer(type: GuestType, vmid: number, input: RunContainerInput): Promise<string> {
  const args: string[] = ["run", "-d"];
  if (input.name) args.push("--name", input.name);
  if (input.restart) args.push("--restart", input.restart);
  if (input.network) args.push("--network", input.network);
  for (const p of input.ports) {
    args.push("-p", `${p.hostPort}:${p.containerPort}/${p.proto}`);
  }
  for (const v of input.volumes) {
    args.push("-v", `${v.hostPath}:${v.containerPath}${v.readOnly ? ":ro" : ""}`);
  }
  for (const e of input.env) {
    args.push("-e", `${e.key}=${e.value}`);
  }
  args.push(input.image);
  for (const token of input.command) args.push(token);

  const r = await docker(type, vmid, args, 120_000);
  assertDockerOk(r, "Failed to create container.");
  return r.stdout.trim();
}

// ---------------------------------------------------------------------------
// Compose projects
// ---------------------------------------------------------------------------

interface ComposeLsLine {
  Name?: string;
  Status?: string;
  ConfigFiles?: string;
}

/** Split the comma-separated ConfigFiles field docker reports into paths. */
function splitConfigFiles(s: string | undefined): string[] {
  if (!s) return [];
  return s
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean);
}

/** `docker compose ls` reports status like "running(2)" — pull out the count. */
function serviceCountFromStatus(status: string | undefined): number | undefined {
  const m = (status ?? "").match(/\((\d+)\)/);
  return m ? Number.parseInt(m[1]!, 10) : undefined;
}

function mapComposeLine(line: ComposeLsLine): ComposeProject {
  const p: ComposeProject = { project: line.Name ?? "", status: line.Status ?? "" };
  const files = splitConfigFiles(line.ConfigFiles);
  if (files.length) p.configFiles = files;
  const svc = serviceCountFromStatus(line.Status);
  if (svc !== undefined) p.services = svc;
  return p;
}

/**
 * Parse `docker compose ls --format json`. Modern Compose prints a single JSON
 * array; be tolerant of NDJSON (one object per line) too.
 */
export function parseComposeLs(stdout: string): ComposeProject[] {
  const text = stdout.trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      return (parsed as ComposeLsLine[]).map(mapComposeLine).filter((p) => p.project);
    }
  } catch {
    /* fall through to line-by-line */
  }
  const out: ComposeProject[] = [];
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t) continue;
    try {
      const line = JSON.parse(t) as ComposeLsLine;
      const mapped = mapComposeLine(line);
      if (mapped.project) out.push(mapped);
    } catch {
      /* skip unparseable lines */
    }
  }
  return out;
}

/** `docker compose ls --all --format json` → every compose project (incl. stopped). */
export async function listComposeProjects(type: GuestType, vmid: number): Promise<ComposeProject[]> {
  const r = await docker(type, vmid, ["compose", "ls", "--all", "--format", "json"]);
  assertDockerOk(r, "Failed to list compose projects.");
  return parseComposeLs(r.stdout);
}

/**
 * Build the `docker compose` argv for a subcommand, targeting the project by name
 * and (when known) its config files. configFiles come straight from `compose ls`
 * (docker's own output), not user input; the project name is validated upstream.
 */
export function buildComposeArgs(project: string, configFiles: string[], sub: string[]): string[] {
  const args = ["compose", "-p", project];
  for (const f of configFiles) args.push("-f", f);
  return [...args, ...sub];
}

/**
 * Pull the latest images for a compose project then recreate it: `docker compose
 * -p <project> [-f <file>…] pull` followed by `up -d`. The config files are looked
 * up from `compose ls` so `up` uses the project's real definition rather than a
 * client-supplied path.
 */
export async function updateComposeProject(
  type: GuestType,
  vmid: number,
  project: string,
): Promise<ComposeUpdateResult> {
  const projects = await listComposeProjects(type, vmid);
  const match = projects.find((p) => p.project === project);
  if (!match) throw ApiError.notFound("No such compose project.");
  const files = match.configFiles ?? [];

  const rp = await docker(type, vmid, buildComposeArgs(project, files, ["pull"]), 600_000);
  assertDockerOk(rp, "docker compose pull failed.");
  const ru = await docker(type, vmid, buildComposeArgs(project, files, ["up", "-d"]), 600_000);
  assertDockerOk(ru, "docker compose up failed.");

  return {
    pull: `${rp.stdout}${rp.stderr}`.trim(),
    up: `${ru.stdout}${ru.stderr}`.trim(),
  };
}

// ---------------------------------------------------------------------------
// Package Center: deploy / remove a curated compose project into the guest
// ---------------------------------------------------------------------------

/** Where proxsyno writes the compose files it manages inside a guest. */
const APP_ROOT = "/opt/proxsyno-apps";

/** The managed compose-file path for a catalog app (slug is charset-validated). */
export function appComposePath(slug: string): string {
  return `${APP_ROOT}/${slug}/docker-compose.yml`;
}

/**
 * Write a file inside the guest. The content is base64-encoded and passed as a
 * positional argv token ($2); the sh script itself is a constant string, so no
 * caller data is ever interpolated into a shell command. base64's alphabet is
 * shell-safe regardless.
 */
async function writeGuestFile(type: GuestType, vmid: number, path: string, content: string): Promise<void> {
  const b64 = Buffer.from(content, "utf8").toString("base64");
  const script = 'mkdir -p "$(dirname "$1")" && printf %s "$2" | base64 -d > "$1"';
  const r = await guestRun(type, vmid, ["sh", "-c", script, "sh", path, b64], 30_000);
  if (r.exitCode !== 0) {
    throw ApiError.badRequest(r.stderr.trim() || r.stdout.trim() || "Failed to write compose file in guest.");
  }
}

/**
 * Deploy a curated app: write its rendered compose file into the guest, then
 * `docker compose -p <slug> -f <path> up -d`. The project name is the slug so it
 * shows up in the compose list and reuses the pull-&-recreate / remove lifecycle.
 */
export async function deployComposeProject(
  type: GuestType,
  vmid: number,
  slug: string,
  composeYaml: string,
): Promise<void> {
  const path = appComposePath(slug);
  await writeGuestFile(type, vmid, path, composeYaml);
  const r = await docker(type, vmid, ["compose", "-p", slug, "-f", path, "up", "-d"], 600_000);
  assertDockerOk(r, "docker compose up failed.");
}

/**
 * Remove a compose project: `docker compose -p <project> down` (adds `-v` and
 * deletes the managed app directory when removeData is set). Config files are
 * looked up from `compose ls` so `down` uses the project's real definition.
 */
export async function removeComposeProject(
  type: GuestType,
  vmid: number,
  project: string,
  removeData: boolean,
): Promise<void> {
  const match = (await listComposeProjects(type, vmid)).find((p) => p.project === project);
  const files = match?.configFiles ?? [];
  const sub = removeData ? ["down", "-v"] : ["down"];
  const r = await docker(type, vmid, buildComposeArgs(project, files, sub), 300_000);
  assertDockerOk(r, "docker compose down failed.");
  if (removeData) {
    // Best-effort: drop the managed app dir. `project` is charset-validated and
    // passed as a single argv token (no shell), so no path traversal is possible.
    await guestRun(type, vmid, ["rm", "-rf", `${APP_ROOT}/${project}`], 30_000).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Image update checks (on-demand, best-effort)
// ---------------------------------------------------------------------------

// A registry round-trip per image is slow and flaky; cap how many we probe.
const UPDATE_CHECK_MAX_IMAGES = 40;
const UPDATE_CHECK_TIMEOUT_MS = 25_000;

const DIGEST_RE = /sha256:[0-9a-f]{64}/;

/** Pull the sha256 digest out of `.RepoDigests` (e.g. "nginx@sha256:abc…"). */
export function extractRepoDigest(repoDigests: unknown): string | null {
  if (!Array.isArray(repoDigests)) return null;
  for (const rd of repoDigests) {
    if (typeof rd !== "string") continue;
    const at = rd.lastIndexOf("@");
    if (at < 0) continue;
    const m = rd.slice(at + 1).match(DIGEST_RE);
    if (m) return m[0];
  }
  return null;
}

/** Extract a sha256 digest from arbitrary docker output (may be JSON-quoted). */
export function normalizeDigest(s: string): string | null {
  const m = s.match(DIGEST_RE);
  return m ? m[0] : null;
}

/** true = differ (update), false = identical, null = either side unknown. */
export function compareDigests(local: string | null, remote: string | null): boolean | null {
  if (!local || !remote) return null;
  return local !== remote;
}

/**
 * An image reference we can meaningfully check: has a repo[:tag], is not a bare
 * image id, "<none>", or already pinned to a digest (those can't drift).
 */
export function isCheckableImage(image: string): boolean {
  const img = image.trim();
  if (!img || img === "<none>" || img.includes("<none>")) return false;
  if (img.includes("@")) return false; // digest-pinned: nothing to update to
  if (/^(sha256:)?[0-9a-f]{12,64}$/.test(img)) return false; // bare image id
  return true;
}

function safeJsonParse(s: string): unknown {
  try {
    return JSON.parse(s.trim());
  } catch {
    return null;
  }
}

async function checkOneImage(type: GuestType, vmid: number, image: string): Promise<ImageUpdate> {
  let localDigest: string | null = null;
  try {
    const r = await docker(
      type,
      vmid,
      ["image", "inspect", image, "--format", "{{json .RepoDigests}}"],
      UPDATE_CHECK_TIMEOUT_MS,
    );
    if (r.exitCode === 0) localDigest = extractRepoDigest(safeJsonParse(r.stdout));
  } catch {
    /* transport/daemon hiccup → unknown */
  }

  let remoteDigest: string | null = null;
  try {
    const r = await docker(
      type,
      vmid,
      ["buildx", "imagetools", "inspect", image, "--format", "{{json .Manifest.Digest}}"],
      UPDATE_CHECK_TIMEOUT_MS,
    );
    if (r.exitCode === 0) remoteDigest = normalizeDigest(r.stdout);
  } catch {
    /* registry unreachable / no buildx → unknown */
  }

  return { image, localDigest, remoteDigest, updateAvailable: compareDigests(localDigest, remoteDigest) };
}

/**
 * For each running container's image, compare the local pulled digest against the
 * current registry digest. Best-effort: any per-image failure yields
 * `updateAvailable: null` (no badge) rather than failing the whole request.
 */
export async function checkImageUpdates(type: GuestType, vmid: number): Promise<ImageUpdate[]> {
  const containers = await listContainers(type, vmid);
  const images = [
    ...new Set(containers.filter((c) => c.state === "running").map((c) => c.image)),
  ]
    .filter(isCheckableImage)
    .slice(0, UPDATE_CHECK_MAX_IMAGES);

  const out: ImageUpdate[] = [];
  for (const image of images) {
    out.push(await checkOneImage(type, vmid, image));
  }
  return out;
}
