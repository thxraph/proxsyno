/**
 * Proxmox virtualization integration: VM/LXC inventory + lifecycle, create
 * forms, and the community-scripts catalog.
 *
 * Every OS interaction goes through the args-array exec wrapper (util/exec.ts) —
 * no shell strings are ever built from user input. The ONE place a shell runs is
 * the community-script PTY command spawned by the console WebSocket, and its only
 * variable is a slug that has been validated against both a strict regex and the
 * cached catalog (see SCRIPT_SLUG_REGEX / findCatalogScript / spawnConsolePty).
 *
 * Each helper degrades gracefully: when a Proxmox binary is missing (non-PVE
 * host) we report `isProxmox:false` / return empty rather than 500-ing.
 */
import os from "node:os";
import { createRequire } from "node:module";
import { run, CommandNotFoundError } from "../util/exec.js";
import { pveRequest } from "./pve.js";
import { ApiError } from "../util/errors.js";
// Committed metadata snapshot (name/description/category per slug) used to
// enrich the live catalog. Regenerate with scripts/gen-community-scripts.mjs.
import { communityScriptMeta } from "../data/communityScripts.js";

// ---------------------------------------------------------------------------
// Types (mirror SPEC addendum)
// ---------------------------------------------------------------------------

export type GuestType = "qemu" | "lxc";
export type GuestStatus = "running" | "stopped" | "paused" | "unknown";
export type GuestAction = "start" | "stop" | "shutdown" | "reboot";

export interface Guest {
  vmid: number;
  type: GuestType;
  name: string;
  status: GuestStatus;
  node: string;
  cpu: number; // 0..1
  maxcpu: number;
  mem: number;
  maxmem: number;
  disk: number;
  maxdisk: number;
  uptimeSec: number;
  template: boolean;
}

export interface StorageOption {
  name: string;
  type: string;
  content: string[];
  availBytes: number;
  totalBytes: number;
}

export interface IsoOption {
  volid: string;
  storage: string;
  sizeBytes: number;
}

export interface TemplateOption {
  volid: string;
  storage: string;
  name: string;
}

export interface BridgeOption {
  name: string;
}

export interface ProxmoxOptions {
  node: string;
  nextId: number;
  storages: StorageOption[];
  isos: IsoOption[];
  templates: TemplateOption[];
  bridges: BridgeOption[];
  osTypes: string[];
}

/** LXC helper scripts live in ct/, full-VM scripts in vm/. */
export type ScriptKind = "lxc" | "vm";

export interface ScriptMeta {
  slug: string;
  kind: ScriptKind;
  name: string;
  description?: string;
  category?: string;
  source: string; // "ct/<slug>.sh" (lxc) or "vm/<slug>.sh" (vm)
  url: string;
}

export interface CreateVmInput {
  name: string;
  cores: number;
  memoryMB: number;
  diskGB: number;
  storage: string;
  isoVolid?: string;
  bridge: string;
  ostype?: string;
  // Optional cloud-init (QEMU only). Empty/undefined → omitted.
  ciuser?: string;
  sshkeys?: string;
  ipconfig0?: string;
}

export interface CreateLxcInput {
  hostname: string;
  templateVolid: string;
  cores: number;
  memoryMB: number;
  diskGB: number;
  storage: string;
  bridge: string;
  password: string;
  unprivileged: boolean;
  startOnCreate: boolean;
}

/** qm `--ostype` accepted values. Used to validate the VM create form. */
export const OS_TYPES = [
  "other",
  "wxp",
  "w2k",
  "w2k3",
  "w2k8",
  "wvista",
  "win7",
  "win8",
  "win10",
  "win11",
  "l24",
  "l26",
  "solaris",
] as const;

// ---------------------------------------------------------------------------
// Availability + node name
// ---------------------------------------------------------------------------

export interface Availability {
  isProxmox: boolean;
  node: string;
  pveVersion?: string;
}

/** Proxmox node name. PVE uses the (short) hostname as the node id. */
async function getNodeName(): Promise<string> {
  try {
    const { stdout } = await run("hostname", [], { timeoutMs: 5000 });
    const first = stdout.trim().split("\n")[0]?.trim();
    return first || os.hostname();
  } catch {
    return os.hostname();
  }
}

/** `{ isProxmox, node, pveVersion? }` — detected via `pveversion` + `hostname`. */
export async function getAvailable(): Promise<Availability> {
  const [node, pve] = await Promise.all([
    getNodeName(),
    // pveversion missing OR erroring → not-usable for the UI.
    run("pveversion", [], { timeoutMs: 5000 }).catch(() => null),
  ]);
  if (!pve) return { isProxmox: false, node };
  const line = pve.stdout.trim().split("\n")[0] ?? "";
  // e.g. "pve-manager/8.2.2/9355359cdf9b6909 (running kernel: 6.8.4-2-pve)"
  const m = line.match(/pve-manager\/([^\s/]+)/);
  const pveVersion = m ? m[1] : line || undefined;
  return pveVersion ? { isProxmox: true, node, pveVersion } : { isProxmox: true, node };
}

// ---------------------------------------------------------------------------
// Guests
// ---------------------------------------------------------------------------

interface ClusterResource {
  id?: string;
  type?: string; // "qemu" | "lxc" | "storage" | "node" | ...
  vmid?: number;
  name?: string;
  status?: string;
  node?: string;
  cpu?: number;
  maxcpu?: number;
  mem?: number;
  maxmem?: number;
  disk?: number;
  maxdisk?: number;
  uptime?: number;
  template?: number | boolean;
}

function normaliseStatus(s: string | undefined): GuestStatus {
  switch (s) {
    case "running":
    case "stopped":
    case "paused":
      return s;
    default:
      return "unknown";
  }
}

function mapResourceToGuest(r: ClusterResource): Guest {
  const type: GuestType = r.type === "lxc" ? "lxc" : "qemu";
  return {
    vmid: typeof r.vmid === "number" ? r.vmid : Number.parseInt(String(r.vmid ?? 0), 10) || 0,
    type,
    name: r.name ?? "",
    status: normaliseStatus(r.status),
    node: r.node ?? "",
    cpu: typeof r.cpu === "number" ? r.cpu : 0,
    maxcpu: typeof r.maxcpu === "number" ? r.maxcpu : 0,
    mem: typeof r.mem === "number" ? r.mem : 0,
    maxmem: typeof r.maxmem === "number" ? r.maxmem : 0,
    disk: typeof r.disk === "number" ? r.disk : 0,
    maxdisk: typeof r.maxdisk === "number" ? r.maxdisk : 0,
    uptimeSec: typeof r.uptime === "number" ? r.uptime : 0,
    template: r.template === 1 || r.template === true,
  };
}

/** All VM + LXC guests from `pvesh get /cluster/resources --type vm`. */
export async function listGuests(): Promise<Guest[]> {
  try {
    const { stdout } = await run("pvesh", [
      "get",
      "/cluster/resources",
      "--type",
      "vm",
      "--output-format",
      "json",
    ]);
    const parsed = JSON.parse(stdout) as ClusterResource[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r.type === "qemu" || r.type === "lxc")
      .map(mapResourceToGuest)
      .sort((a, b) => a.vmid - b.vmid);
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    throw err;
  }
}

/** Run a lifecycle action via `qm`/`pct`. vmid + action are pre-validated. */
export async function guestAction(type: GuestType, vmid: number, action: GuestAction): Promise<void> {
  const bin = type === "lxc" ? "pct" : "qm";
  try {
    // shutdown can block on the guest; give it generous headroom.
    await run(bin, [action, String(vmid)], { timeoutMs: 120_000 });
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal(`${bin} is not available on this host`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Guest metrics history (RRD)
// ---------------------------------------------------------------------------

export type RrdTimeframe = "hour" | "day" | "week";

/** Raw PVE rrddata sample (fields are often absent for idle periods). */
interface RrdSample {
  time?: number;
  cpu?: number; // 0..1
  mem?: number;
  maxmem?: number;
  disk?: number;
  maxdisk?: number;
  netin?: number; // bytes/sec
  netout?: number; // bytes/sec
  diskread?: number; // bytes/sec
  diskwrite?: number; // bytes/sec
}

/** Normalised metrics point for the guest history charts. */
export interface RrdPoint {
  time: number; // epoch seconds
  cpuPct: number; // 0..100
  memUsed: number; // bytes
  memTotal: number; // bytes
  netinBps: number; // bytes/sec
  netoutBps: number; // bytes/sec
  diskread: number; // bytes/sec
  diskwrite: number; // bytes/sec
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/**
 * Normalise a PVE rrddata array into `RrdPoint[]`. Pure + unit-tested: PVE gives
 * `cpu` as a 0..1 fraction (→ percent) and may omit fields on idle samples. Rows
 * without a usable `time` are dropped.
 */
export function normalizeRrd(rows: unknown): RrdPoint[] {
  if (!Array.isArray(rows)) return [];
  const out: RrdPoint[] = [];
  for (const row of rows as RrdSample[]) {
    if (!row || typeof row.time !== "number") continue;
    out.push({
      time: row.time,
      cpuPct: num(row.cpu) * 100,
      memUsed: num(row.mem),
      memTotal: num(row.maxmem),
      netinBps: num(row.netin),
      netoutBps: num(row.netout),
      diskread: num(row.diskread),
      diskwrite: num(row.diskwrite),
    });
  }
  return out;
}

/**
 * Guest CPU/mem/net/disk history from
 * `pvesh get /nodes/<node>/<type>/<vmid>/rrddata --timeframe <tf> --cf AVERAGE`.
 * node/type/vmid are pre-validated by the route.
 */
export async function getGuestRrd(
  node: string,
  type: GuestType,
  vmid: number,
  timeframe: RrdTimeframe,
): Promise<RrdPoint[]> {
  const res = await pveRequest("get", `/nodes/${node}/${type}/${vmid}/rrddata`, {
    timeframe,
    cf: "AVERAGE",
  });
  if (!res.ok) throw new ApiError(res.status, "pve_error", res.error ?? "Proxmox API error");
  return normalizeRrd(res.data);
}

// ---------------------------------------------------------------------------
// Create-form options
// ---------------------------------------------------------------------------

interface StorageCfg {
  storage?: string;
  type?: string;
  content?: string;
}

/** Map of storage name -> { type, content[] } from `pvesh get /storage`. */
async function readStorageConfig(): Promise<Map<string, { type: string; content: string[] }>> {
  const map = new Map<string, { type: string; content: string[] }>();
  try {
    const { stdout } = await run("pvesh", ["get", "/storage", "--output-format", "json"]);
    const parsed = JSON.parse(stdout) as StorageCfg[];
    for (const s of parsed) {
      if (!s.storage) continue;
      const content = (s.content ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      map.set(s.storage, { type: s.type ?? "", content });
    }
  } catch {
    /* config unavailable — content stays empty, numbers still come from pvesm */
  }
  return map;
}

/**
 * Parse `pvesm status` for the per-storage usage table.
 * Columns: Name Type Status Total Used Available %.
 * NOTE: `pvesm status` reports sizes in KiB, so we scale to bytes here.
 */
async function readStorages(): Promise<StorageOption[]> {
  const cfg = await readStorageConfig();
  const out: StorageOption[] = [];
  try {
    const { stdout } = await run("pvesm", ["status"]);
    for (const line of stdout.split("\n")) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 6) continue;
      if (cols[0] === "Name") continue; // header
      const name = cols[0]!;
      const type = cols[1] ?? "";
      const totalKb = Number.parseInt(cols[3] ?? "0", 10) || 0;
      const availKb = Number.parseInt(cols[5] ?? "0", 10) || 0;
      const conf = cfg.get(name);
      out.push({
        name,
        type: conf?.type || type,
        content: conf?.content ?? [],
        totalBytes: totalKb * 1024,
        availBytes: availKb * 1024,
      });
    }
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    throw err;
  }
  return out;
}

interface PvesmVolume {
  volid?: string;
  size?: number;
}

/** ISO images on a storage via `pvesm list <storage> --content iso`. */
async function readIsos(storages: StorageOption[]): Promise<IsoOption[]> {
  const lists = await Promise.all(
    storages
      .filter((s) => s.content.includes("iso"))
      .map(async (s): Promise<IsoOption[]> => {
        try {
          const { stdout } = await run("pvesm", ["list", s.name, "--content", "iso", "--output-format", "json"]);
          const vols = JSON.parse(stdout) as PvesmVolume[];
          const out: IsoOption[] = [];
          for (const v of vols) {
            if (!v.volid) continue;
            out.push({ volid: v.volid, storage: s.name, sizeBytes: typeof v.size === "number" ? v.size : 0 });
          }
          return out;
        } catch {
          return []; /* skip storages that fail to list */
        }
      }),
  );
  return lists.flat();
}

/** Downloaded LXC templates per storage via `pveam list <storage>`. */
async function readTemplates(storages: StorageOption[]): Promise<TemplateOption[]> {
  const lists = await Promise.all(
    storages
      .filter((s) => s.content.includes("vztmpl"))
      .map(async (s): Promise<TemplateOption[]> => {
        try {
          // pveam list emits a plain text table: "<volid>    <size>"; header is NAME/SIZE.
          const { stdout } = await run("pveam", ["list", s.name]);
          const out: TemplateOption[] = [];
          for (const line of stdout.split("\n")) {
            const volid = line.trim().split(/\s+/)[0];
            if (!volid || volid === "NAME" || !volid.includes(":")) continue;
            const base = volid.split("/").pop() ?? volid;
            out.push({ volid, storage: s.name, name: base });
          }
          return out;
        } catch {
          return []; /* skip storages that fail to list */
        }
      }),
  );
  return lists.flat();
}

interface IpLink {
  ifname?: string;
}

/** Linux bridges named vmbrN from `ip -j link`. */
async function readBridges(): Promise<BridgeOption[]> {
  try {
    const { stdout } = await run("ip", ["-j", "link"]);
    const links = JSON.parse(stdout) as IpLink[];
    return links
      .map((l) => l.ifname ?? "")
      .filter((n) => /^vmbr\d+$/.test(n))
      .sort()
      .map((name) => ({ name }));
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    throw err;
  }
}

/** The next free VM/CT id via `pvesh get /cluster/nextid`. */
async function readNextId(): Promise<number> {
  try {
    const { stdout } = await run("pvesh", ["get", "/cluster/nextid"]);
    // Scalar output may be a bare number or a JSON-quoted string.
    const n = Number.parseInt(stdout.trim().replace(/^"|"$/g, ""), 10);
    if (!Number.isFinite(n)) throw new Error(`unexpected nextid output: ${stdout}`);
    return n;
  } catch (err) {
    if (err instanceof CommandNotFoundError) throw ApiError.internal("pvesh is not available on this host");
    throw err;
  }
}

export async function getOptions(): Promise<ProxmoxOptions> {
  // readIsos/readTemplates need the storage list; everything else is independent.
  const [node, storages, nextId, bridges] = await Promise.all([
    getNodeName(),
    readStorages(),
    readNextId(),
    readBridges(),
  ]);
  const [isos, templates] = await Promise.all([readIsos(storages), readTemplates(storages)]);
  return { node, nextId, storages, isos, templates, bridges, osTypes: [...OS_TYPES] };
}

// ---------------------------------------------------------------------------
// Create VM / LXC
// ---------------------------------------------------------------------------

/**
 * Build the `qm create` argv for a VM. Pure (no I/O) so it can be unit-tested.
 * Cloud-init fields are optional and QEMU-only; `sshkeys` is URL-encoded the way
 * Proxmox expects, the rest are passed verbatim as single argv tokens (no shell).
 * Any cloud-init field also attaches a cloud-init drive (`ide0`) on `storage`.
 */
export function buildVmCreateArgs(vmid: number, input: CreateVmInput): string[] {
  const args: string[] = [
    "create",
    String(vmid),
    "--name",
    input.name,
    "--cores",
    String(input.cores),
    "--memory",
    String(input.memoryMB),
    "--net0",
    `virtio,bridge=${input.bridge}`,
    "--scsihw",
    "virtio-scsi-pci",
    "--scsi0",
    `${input.storage}:${input.diskGB}`,
  ];
  if (input.isoVolid) {
    args.push("--ide2", `${input.isoVolid},media=cdrom`);
  }
  if (input.ostype) {
    args.push("--ostype", input.ostype);
  }
  if (input.ciuser) {
    args.push("--ciuser", input.ciuser);
  }
  if (input.sshkeys) {
    args.push("--sshkeys", encodeURIComponent(input.sshkeys));
  }
  if (input.ipconfig0) {
    args.push("--ipconfig0", input.ipconfig0);
  }
  // Cloud-init settings only take effect with a cloud-init drive attached.
  // ide2 may hold the install ISO, so use ide0 on the VM's disk storage.
  if (input.ciuser || input.sshkeys || input.ipconfig0) {
    args.push("--ide0", `${input.storage}:cloudinit`);
  }
  args.push("--boot", input.isoVolid ? "order=scsi0;ide2" : "order=scsi0");
  return args;
}

export async function createVm(input: CreateVmInput): Promise<number> {
  const vmid = await readNextId();
  const args = buildVmCreateArgs(vmid, input);

  try {
    await run("qm", args, { timeoutMs: 120_000 });
  } catch (err) {
    if (err instanceof CommandNotFoundError) throw ApiError.internal("qm is not available on this host");
    throw err;
  }
  return vmid;
}

export function buildLxcCreateArgs(vmid: number, input: CreateLxcInput): string[] {
  const args: string[] = [
    "create",
    String(vmid),
    input.templateVolid,
    "--hostname",
    input.hostname,
    "--cores",
    String(input.cores),
    "--memory",
    String(input.memoryMB),
    "--rootfs",
    `${input.storage}:${input.diskGB}`,
    "--net0",
    `name=eth0,bridge=${input.bridge},ip=dhcp`,
    // Pass an EMPTY --password so pct treats the (optional) password as provided
    // but falsy, which makes it read the real value from stdin instead of argv —
    // keeping the secret out of /proc/<pid>/cmdline. pct's get_confirmed_password
    // reads two lines (value + confirmation), so we feed it twice (see createLxc).
    "--password",
    "",
  ];
  if (input.unprivileged) {
    args.push("--unprivileged", "1");
  }
  return args;
}

export async function createLxc(input: CreateLxcInput): Promise<number> {
  const vmid = await readNextId();
  const args = buildLxcCreateArgs(vmid, input);

  try {
    await run("pct", args, { timeoutMs: 120_000, input: `${input.password}\n${input.password}\n` });
  } catch (err) {
    if (err instanceof CommandNotFoundError) throw ApiError.internal("pct is not available on this host");
    throw err;
  }

  if (input.startOnCreate) {
    try {
      await run("pct", ["start", String(vmid)], { timeoutMs: 120_000 });
    } catch {
      /* container created; start failure is non-fatal for the create response */
    }
  }
  return vmid;
}

// ---------------------------------------------------------------------------
// Backup archives + restore (vzdump → qmrestore / pct restore)
// ---------------------------------------------------------------------------

/** A restorable vzdump archive on a Proxmox storage. */
export interface BackupArchive {
  volid: string;
  format: string;
  sizeBytes: number;
  ctime: number; // epoch seconds
  vmid?: number; // the guest the dump was taken from, when known
}

export interface RestoreInput {
  volid: string;
  storage: string;
  vmid: number;
  type: GuestType;
  force?: boolean;
}

interface PvesmBackupVolume {
  volid?: string;
  format?: string;
  size?: number;
  ctime?: number;
  vmid?: number | string;
}

/**
 * Parse `pvesm list <storage> --content backup --output-format json` into
 * `BackupArchive[]`. Pure + unit-tested. Rows without a usable volid are
 * dropped; results are newest-first by ctime.
 */
export function parseBackupList(rows: unknown): BackupArchive[] {
  if (!Array.isArray(rows)) return [];
  const out: BackupArchive[] = [];
  for (const v of rows as PvesmBackupVolume[]) {
    if (!v || typeof v.volid !== "string" || !v.volid) continue;
    const archive: BackupArchive = {
      volid: v.volid,
      format: typeof v.format === "string" ? v.format : "",
      sizeBytes: typeof v.size === "number" ? v.size : 0,
      ctime: typeof v.ctime === "number" ? v.ctime : 0,
    };
    const vmid = typeof v.vmid === "number" ? v.vmid : Number.parseInt(String(v.vmid ?? ""), 10);
    if (Number.isFinite(vmid) && vmid > 0) archive.vmid = vmid;
    out.push(archive);
  }
  return out.sort((a, b) => b.ctime - a.ctime);
}

/** Restorable backup archives on a storage. `storage` is charset-validated. */
export async function listBackups(storage: string): Promise<BackupArchive[]> {
  try {
    const { stdout } = await run("pvesm", [
      "list",
      storage,
      "--content",
      "backup",
      "--output-format",
      "json",
    ]);
    return parseBackupList(JSON.parse(stdout));
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    throw err;
  }
}

/**
 * Build the restore command for a vzdump archive. Pure (no I/O) so it can be
 * unit-tested. QEMU dumps go through `qmrestore <volid> <vmid>`; LXC dumps go
 * through `pct restore <vmid> <volid>` — note the differing binary, subcommand,
 * and argument order. `force` maps to `--force` (overwrite an existing guest).
 * volid/storage are validated (anchored, no leading dash) upstream so they can
 * never smuggle an extra option into the CLI parser.
 */
export function buildRestoreArgs(input: RestoreInput): { bin: string; args: string[] } {
  const force = input.force ? ["--force"] : [];
  if (input.type === "lxc") {
    return {
      bin: "pct",
      args: ["restore", String(input.vmid), input.volid, "--storage", input.storage, ...force],
    };
  }
  return {
    bin: "qmrestore",
    args: [input.volid, String(input.vmid), "--storage", input.storage, ...force],
  };
}

/** True when a guest with `vmid` already exists in the cluster. */
async function guestExists(vmid: number): Promise<boolean> {
  const guests = await listGuests();
  return guests.some((g) => g.vmid === vmid);
}

/**
 * Restore a vzdump archive into the target vmid. Refuses to overwrite an
 * existing guest unless `force` is set. Long timeout — a restore can run for a
 * long time on large disks.
 */
export async function restoreBackup(input: RestoreInput): Promise<void> {
  if (!input.force && (await guestExists(input.vmid))) {
    throw ApiError.conflict(`VMID ${input.vmid} already exists — enable force to overwrite it`);
  }
  const { bin, args } = buildRestoreArgs(input);
  try {
    await run(bin, args, { timeoutMs: 6 * 60 * 60 * 1000 });
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      throw ApiError.internal(`${bin} is not available on this host`);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Community-scripts catalog (community-scripts/ProxmoxVE)
// ---------------------------------------------------------------------------

// Pinned source — NEVER overridable by user input.
const GH_OWNER = "community-scripts";
const GH_REPO = "ProxmoxVE";
const GH_BRANCH = "main";

const RAW_BASE = `https://raw.githubusercontent.com/${GH_OWNER}/${GH_REPO}/${GH_BRANCH}`;
const TREES_URL = `https://api.github.com/repos/${GH_OWNER}/${GH_REPO}/git/trees/${GH_BRANCH}?recursive=1`;

// Repo sub-directory per kind. Fixed constants — the only way a slug maps to a
// directory, so a caller can never point the raw URL anywhere but ct/ or vm/.
const KIND_DIR: Record<ScriptKind, string> = { lxc: "ct", vm: "vm" };

const CATALOG_TTL_MS = 6 * 60 * 60 * 1000; // ~6h

/** Slug charset shared with the console WS validator. */
export const SCRIPT_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;

let catalogCache: { at: number; scripts: ScriptMeta[] } | null = null;

/** Build the pinned raw URL for a script. Slug + kind are validated by the caller. */
export function buildCommunityScriptUrl(slug: string, kind: ScriptKind): string {
  return `${RAW_BASE}/${KIND_DIR[kind]}/${slug}.sh`;
}

function humanize(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "proxsyno",
        Accept: "application/json, application/vnd.github+json",
      },
    });
    if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
    return (await res.json()) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

interface TreeEntry {
  path?: string;
  type?: string;
}

/**
 * Discover the catalog from the LIVE repo tree (every ct/*.sh, always current),
 * enriching each slug with the committed metadata snapshot (real display name,
 * description, category — see data/communityScripts.ts). Upstream removed the
 * aggregate metadata.json proxsyno used to fetch and offers no current combined
 * API, so the snapshot is the only source of curated categories; slugs missing
 * from it (added upstream since the snapshot) fall back to a humanized name and
 * no category (the UI groups those under "Other").
 */
async function discover(): Promise<ScriptMeta[]> {
  const json = (await fetchJson(TREES_URL)) as { tree?: TreeEntry[] };
  const tree = Array.isArray(json.tree) ? json.tree : [];
  const out: ScriptMeta[] = [];
  for (const node of tree) {
    if (node.type !== "blob" || typeof node.path !== "string") continue;
    // ct/ = LXC helper scripts, vm/ = full-VM scripts.
    const m = node.path.match(/^(ct|vm)\/([a-z0-9][a-z0-9-]{0,63})\.sh$/);
    if (!m) continue;
    const dir = m[1]!;
    const slug = m[2]!;
    const kind: ScriptKind = dir === "vm" ? "vm" : "lxc";
    const info = communityScriptMeta[slug];
    const meta: ScriptMeta = {
      slug,
      kind,
      name: info?.name ?? humanize(slug),
      source: `${dir}/${slug}.sh`,
      url: buildCommunityScriptUrl(slug, kind),
    };
    if (info?.description) meta.description = info.description;
    let category = info?.category;
    if (!category) {
      // Variant slugs (e.g. "alpine-adguard") inherit their base app's category
      // so they land under the right header instead of "Other".
      const base = slug.replace(/^alpine-/, "");
      if (base !== slug) category = communityScriptMeta[base]?.category;
    }
    if (category) meta.category = category;
    out.push(meta);
  }
  if (out.length === 0) throw new Error("no ct/*.sh or vm/*.sh scripts found in repo tree");
  return dedupe(out);
}

function dedupe(scripts: ScriptMeta[]): ScriptMeta[] {
  // Key by kind+slug so an (unlikely) same-slug ct/ and vm/ pair both survive.
  const seen = new Map<string, ScriptMeta>();
  for (const s of scripts) {
    const key = `${s.kind}:${s.slug}`;
    if (!seen.has(key)) seen.set(key, s);
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Community-scripts catalog, cached in memory (TTL ~6h). On a network failure we
 * return a stale cache if we have one; otherwise we surface a clear 502.
 */
export async function getScripts(): Promise<ScriptMeta[]> {
  const now = Date.now();
  if (catalogCache && now - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.scripts;
  }
  try {
    const scripts = await discover();
    catalogCache = { at: now, scripts };
    return scripts;
  } catch (err) {
    if (catalogCache) return catalogCache.scripts; // serve stale rather than fail
    throw new ApiError(
      502,
      "scripts_unavailable",
      `Could not load community-scripts catalog: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * The catalog entry for `slug`, or undefined. Never throws. The console WS uses
 * this so the script's `kind` (and thus the ct/ vs vm/ URL) is derived from the
 * server-side catalog, not from any client-supplied value.
 */
export async function findCatalogScript(slug: string): Promise<ScriptMeta | undefined> {
  if (!SCRIPT_SLUG_REGEX.test(slug)) return undefined;
  try {
    const scripts = await getScripts();
    return scripts.find((s) => s.slug === slug);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Console PTY (community scripts)
// ---------------------------------------------------------------------------

/**
 * Minimal structural view of a node-pty pseudo-terminal. We avoid importing
 * node-pty's own types so this module type-checks even before the native module
 * is built; the real API (onData/onExit/write/resize/kill) matches this shape.
 */
export interface ConsolePty {
  onData(cb: (data: string) => void): void;
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

type PtySpawn = (
  file: string,
  args: string[],
  opts: { name: string; cols: number; rows: number; cwd: string; env: NodeJS.ProcessEnv },
) => ConsolePty;

// node-pty is a native CommonJS addon: load it through createRequire (the same
// approach as auth/pam.ts) so the ESM loader never tries to import the .node file.
const requireCjs = createRequire(import.meta.url);
let ptySpawn: PtySpawn | null = null;

function getPtySpawn(): PtySpawn {
  if (ptySpawn) return ptySpawn;
  const mod = requireCjs("node-pty") as { spawn: PtySpawn };
  ptySpawn = mod.spawn;
  return ptySpawn;
}

/**
 * Spawn the community-script in an interactive PTY. This is the ONLY place a
 * shell command string is constructed, and its only variables are `slug` and
 * `kind`, both taken from a catalog entry the caller looked up (so they are
 * validated against SCRIPT_SLUG_REGEX *and* cached-catalog membership). The URL
 * is built solely from pinned constants + that slug/kind.
 */
export function spawnConsolePty(slug: string, kind: ScriptKind, cols: number, rows: number): ConsolePty {
  const url = buildCommunityScriptUrl(slug, kind);
  const spawn = getPtySpawn();
  // Download first, then run the script as one program via `bash -c "$s"` (an
  // unquoted expansion would be word-split). Upstream's one-liner
  // `bash -c "$(curl ...)"` exits 0 when curl fails (empty script), so the
  // download is checked and its exit status propagated. Still only the pinned
  // URL + validated slug; `s` is a fixed local variable name.
  return spawn("bash", ["-lc", `s="$(curl -fsSL ${url})" || exit $?; bash -c "$s"`], {
    name: "xterm-color",
    cols,
    rows,
    cwd: "/root",
    env: { ...process.env, TERM: "xterm-color" },
  });
}

/**
 * Spawn an interactive login shell ON THE HOST — the equivalent of Proxmox's
 * node Shell. The server runs as root, so this is a root shell. No user input
 * reaches the spawn (fixed argv); the PTY carries keystrokes over the socket.
 */
export function spawnHostShell(cols: number, rows: number): ConsolePty {
  const spawn = getPtySpawn();
  return spawn("bash", ["-l"], {
    name: "xterm-color",
    cols,
    rows,
    cwd: "/root",
    env: { ...process.env, TERM: "xterm-color" },
  });
}
