/**
 * Read-only storage introspection: block devices (lsblk), Linux md RAID
 * (/proc/mdstat + mdadm), ZFS pools (zpool), and SMART health (smartctl).
 *
 * Every helper degrades gracefully: if a tool is missing or fails we return an
 * empty result (or throw a 404-ish ApiError for SMART) rather than 500-ing.
 */
import { promises as fs } from "node:fs";
import { run, CommandNotFoundError } from "../util/exec.js";
import { ApiError } from "../util/errors.js";

export type BlockDeviceType = "disk" | "part" | "raid" | "lvm" | "crypt" | "rom" | "loop" | string;

export interface BlockDevice {
  name: string;
  sizeBytes: number;
  model?: string;
  type: BlockDeviceType;
  fstype?: string;
  mountpoint?: string;
  serial?: string;
  children?: BlockDevice[];
}

interface LsblkNode {
  name: string;
  size?: number | string;
  model?: string | null;
  type?: string;
  fstype?: string | null;
  mountpoint?: string | null;
  mountpoints?: (string | null)[];
  serial?: string | null;
  children?: LsblkNode[];
}

function mapLsblkNode(n: LsblkNode): BlockDevice {
  // lsblk -b emits numeric sizes, but JSON may stringify them; coerce safely.
  const size = typeof n.size === "string" ? Number.parseInt(n.size, 10) : (n.size ?? 0);
  const mountpoint =
    n.mountpoint ?? (Array.isArray(n.mountpoints) ? n.mountpoints.find((m) => m) ?? undefined : undefined);

  const dev: BlockDevice = {
    name: n.name,
    sizeBytes: Number.isFinite(size) ? size : 0,
    type: (n.type ?? "disk") as BlockDeviceType,
  };
  if (n.model) dev.model = n.model.trim();
  if (n.fstype) dev.fstype = n.fstype;
  if (mountpoint) dev.mountpoint = mountpoint;
  if (n.serial) dev.serial = n.serial.trim();
  if (n.children?.length) dev.children = n.children.map(mapLsblkNode);
  return dev;
}

export async function listBlockDevices(): Promise<BlockDevice[]> {
  try {
    // -J json, -b bytes, -O all columns. Args array — no shell.
    const { stdout } = await run("lsblk", ["-J", "-b", "-O"]);
    const parsed = JSON.parse(stdout) as { blockdevices?: LsblkNode[] };
    return (parsed.blockdevices ?? []).map(mapLsblkNode);
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    throw err;
  }
}

// ---------------------------------------------------------------------------
// md RAID
// ---------------------------------------------------------------------------

/** One row of the mdadm member table. */
export interface RaidMember {
  /** Bare device name (e.g. "sdc"); absent for an empty "removed" slot. */
  device?: string;
  /** RaidDevice slot index, or -1 for a spare / detached row. */
  slot: number;
  /** Raw state text, e.g. "active sync", "faulty", "spare", "removed". */
  state: string;
  faulty: boolean;
}

export interface RaidArray {
  device: string;
  level: string;
  state: string;
  sizeBytes: number;
  active: number;
  total: number;
  syncPct?: number;
  /** Bare device names of hot spares (e.g. "sdd"). */
  spares: string[];
  /** Full member table (active/faulty/removed/spare) for the replacement wizard. */
  members: RaidMember[];
  /** Per-component ("Used Dev Size") in bytes — the minimum size of a replacement. */
  usedDevSizeBytes?: number;
}

export interface MdadmDetail {
  sizeBytes?: number;
  usedDevSizeBytes?: number;
  state?: string;
  level?: string;
  spares: string[];
  members: RaidMember[];
}

/**
 * Parse `mdadm --detail /dev/mdX` output. Pure (no I/O) so it can be unit-tested
 * against captured fixtures. Spare devices appear in the member table with a
 * "spare" state; we return their bare device names (e.g. "sdd").
 */
export function parseMdadmDetail(stdout: string): MdadmDetail {
  const detail: MdadmDetail = { spares: [], members: [] };

  const arraySize = stdout.match(/Array Size\s*:\s*(\d+)/);
  if (arraySize) detail.sizeBytes = Number.parseInt(arraySize[1]!, 10) * 1024; // KiB → bytes
  const usedDev = stdout.match(/Used Dev Size\s*:\s*(\d+)/);
  if (usedDev) detail.usedDevSizeBytes = Number.parseInt(usedDev[1]!, 10) * 1024; // KiB → bytes
  const state = stdout.match(/State\s*:\s*(.+)/);
  if (state) detail.state = state[1]!.trim();
  const level = stdout.match(/Raid Level\s*:\s*(\S+)/);
  if (level) detail.level = level[1]!;

  // Member table rows end in a device path; spare rows carry the "spare" state.
  for (const line of stdout.split("\n")) {
    if (!/\bspare\b/i.test(line)) continue;
    const dev = line.match(/\/dev\/(\S+)\s*$/);
    if (dev) detail.spares.push(dev[1]!);
  }

  // Parse the full member table (the last section of `mdadm --detail`), one row
  // per member: "<Number> <Major> <Minor> <RaidDevice> <State...> [/dev/xxx]".
  detail.members = parseMemberTable(stdout);
  return detail;
}

/** Pure member-table parser, split out for readability. */
function parseMemberTable(stdout: string): RaidMember[] {
  const members: RaidMember[] = [];
  const lines = stdout.split("\n");
  const start = lines.findIndex((l) => /Number\s+Major\s+Minor\s+RaidDevice\s+State/.test(l));
  if (start === -1) return members;

  for (let i = start + 1; i < lines.length; i++) {
    // Rows begin with the Number column (an int, or "-" for a detached slot).
    const m = lines[i]!.match(/^\s*(?:\d+|-)\s+\d+\s+\d+\s+(\d+|-)\s+(.+?)\s*$/);
    if (!m) continue;
    let rest = m[2]!;
    let device: string | undefined;
    const dev = rest.match(/\/dev\/(\S+)\s*$/);
    if (dev) {
      device = dev[1]!;
      rest = rest.slice(0, dev.index).trim();
    }
    const state = rest.trim();
    members.push({
      slot: m[1] === "-" ? -1 : Number.parseInt(m[1]!, 10),
      state,
      faulty: /faulty/i.test(state),
      ...(device ? { device } : {}),
    });
  }
  return members;
}

/** raid0/linear have no redundancy; raid1/4/5/6/10 survive at least one failure. */
export function levelHasRedundancy(level: string): boolean {
  return /raid(1|4|5|6|10)\b/i.test(level);
}

/** Recursively find a block device by bare name in an lsblk tree. */
export function findBlockDevice(devices: BlockDevice[], name: string): BlockDevice | undefined {
  for (const d of devices) {
    if (d.name === name) return d;
    if (d.children) {
      const hit = findBlockDevice(d.children, name);
      if (hit) return hit;
    }
  }
  return undefined;
}

// Filesystems that mean the disk is in active use by another subsystem.
const IN_USE_FSTYPES = new Set(["LVM2_member", "zfs_member", "swap", "crypto_LUKS"]);

/**
 * Decide whether a whole disk (with its partition children) is safe to hand to
 * `mdadm --add` — i.e. it isn't mounted, isn't backing LVM/ZFS/swap, and is at
 * least as large as one array component. Pure so it can be unit-tested.
 */
export function assessReplacementDevice(
  dev: BlockDevice,
  usedDevSizeBytes?: number,
): { safe: boolean; reason?: string } {
  const nodes: BlockDevice[] = [];
  const walk = (d: BlockDevice) => {
    nodes.push(d);
    d.children?.forEach(walk);
  };
  walk(dev);

  for (const n of nodes) {
    if (n.mountpoint) return { safe: false, reason: `in use — mounted at ${n.mountpoint}` };
  }
  for (const n of nodes) {
    if (n.fstype && IN_USE_FSTYPES.has(n.fstype))
      return { safe: false, reason: `in use — holds a ${n.fstype} filesystem` };
  }
  if (usedDevSizeBytes !== undefined && dev.sizeBytes < usedDevSizeBytes) {
    return { safe: false, reason: "too small to replace an array component" };
  }
  return { safe: true };
}

/** Parse /proc/mdstat for active arrays, then enrich each with mdadm --detail. */
export async function listRaidArrays(): Promise<RaidArray[]> {
  let mdstat: string;
  try {
    mdstat = await fs.readFile("/proc/mdstat", "utf8");
  } catch {
    return []; // no md subsystem
  }

  const arrays: RaidArray[] = [];
  const blocks = mdstat.split(/\n(?=md\d)/); // split on lines beginning with mdN
  for (const block of blocks) {
    const header = block.match(/^(md\d+)\s*:\s*(\S+)\s+(\S+)?/);
    if (!header) continue;
    const device = `/dev/${header[1]}`;
    const state = header[2] ?? "unknown"; // "active" / "inactive"
    const level = header[3] ?? "unknown"; // e.g. raid1

    // [n/m] [UU_] gives total/active counts.
    const counts = block.match(/\[(\d+)\/(\d+)\]/);
    const total = counts ? Number.parseInt(counts[1]!, 10) : 0;
    const active = counts ? Number.parseInt(counts[2]!, 10) : 0;

    // recovery/resync line: "recovery = 12.3% ..."
    const sync = block.match(/(?:recovery|resync|reshape|check)\s*=\s*([\d.]+)%/);

    const arr: RaidArray = {
      device,
      level,
      state,
      sizeBytes: 0,
      active,
      total,
      spares: [],
      members: [],
    };
    if (sync) arr.syncPct = Number.parseFloat(sync[1]!);

    arrays.push(arr);
  }

  // Enrich with mdadm --detail for accurate size/state. Best-effort, in parallel.
  await Promise.all(
    arrays.map(async (arr) => {
      try {
        const { stdout } = await run("mdadm", ["--detail", arr.device]);
        const detail = parseMdadmDetail(stdout);
        if (detail.sizeBytes !== undefined) arr.sizeBytes = detail.sizeBytes;
        if (detail.usedDevSizeBytes !== undefined) arr.usedDevSizeBytes = detail.usedDevSizeBytes;
        if (detail.state) arr.state = detail.state;
        if (detail.level) arr.level = detail.level;
        arr.spares = detail.spares;
        arr.members = detail.members;
      } catch {
        /* mdadm missing or array not detailed — keep mdstat-derived values */
      }
    }),
  );
  return arrays;
}

// md array / device names are constrained before they reach mdadm.
const ARRAY_RE = /^md\d+$/;
const DEVICE_RE = /^[a-zA-Z0-9]([a-zA-Z0-9_-]*[a-zA-Z0-9])?$/;

/** Confirm `array` (e.g. "md0") is a real md array before it reaches mdadm. */
async function assertKnownArray(array: string): Promise<void> {
  if (!ARRAY_RE.test(array)) throw ApiError.badRequest(`Invalid array name: ${array}`);
  const arrays = await listRaidArrays();
  if (!arrays.some((a) => a.device === `/dev/${array}`)) {
    throw ApiError.notFound(`RAID array not found: ${array}`);
  }
}

/** `mdadm --add /dev/<md> /dev/<device>` — add a hot spare. Returns updated array. */
export async function addSpare(array: string, device: string): Promise<RaidArray> {
  await assertKnownArray(array);
  if (!DEVICE_RE.test(device)) throw ApiError.badRequest(`Invalid device name: ${device}`);
  await run("mdadm", ["--add", `/dev/${array}`, `/dev/${device}`]);
  const updated = (await listRaidArrays()).find((a) => a.device === `/dev/${array}`);
  if (!updated) throw ApiError.internal(`Array ${array} vanished after adding spare`);
  return updated;
}

/** `mdadm --remove /dev/<md> /dev/<device>` — release a spare from the array. */
export async function removeSpare(array: string, device: string): Promise<void> {
  await assertKnownArray(array);
  if (!DEVICE_RE.test(device)) throw ApiError.badRequest(`Invalid device name: ${device}`);
  await run("mdadm", ["--remove", `/dev/${array}`, `/dev/${device}`]);
}

// ---------------------------------------------------------------------------
// Disk replacement wizard: guided fail → remove → add. Each step re-reads live
// array state and refuses anything that would drop the array below redundancy
// or overwrite a disk that is still in use.
// ---------------------------------------------------------------------------

async function requireArray(array: string): Promise<RaidArray> {
  await assertKnownArray(array);
  const arr = (await listRaidArrays()).find((a) => a.device === `/dev/${array}`);
  if (!arr) throw ApiError.notFound(`RAID array not found: ${array}`);
  return arr;
}

/**
 * `mdadm --fail` an active member — only when the array is currently optimal,
 * redundant, and idle, so failing exactly one member cannot lose data.
 */
export async function failMember(array: string, device: string): Promise<RaidArray> {
  if (!DEVICE_RE.test(device)) throw ApiError.badRequest(`Invalid device name: ${device}`);
  const arr = await requireArray(array);

  if (!levelHasRedundancy(arr.level))
    throw ApiError.badRequest(`${arr.level} has no redundancy — failing a member would lose data.`);
  if (arr.syncPct !== undefined)
    throw ApiError.badRequest("A sync/rebuild is in progress; wait for it to finish.");
  const degraded =
    arr.active < arr.total || arr.members.some((m) => m.faulty || m.state === "removed");
  if (degraded)
    throw ApiError.badRequest("Array is already degraded — refusing to fail another member.");

  const member = arr.members.find((m) => m.device === device);
  if (!member) throw ApiError.badRequest(`${device} is not a member of ${array}.`);
  if (member.faulty) throw ApiError.badRequest(`${device} is already marked faulty.`);

  await run("mdadm", ["--fail", `/dev/${array}`, `/dev/${device}`]);
  return requireArray(array);
}

/** `mdadm --remove` a faulty/detached member (must be failed first). */
export async function removeMember(array: string, device: string): Promise<RaidArray> {
  if (!DEVICE_RE.test(device)) throw ApiError.badRequest(`Invalid device name: ${device}`);
  const arr = await requireArray(array);

  const member = arr.members.find((m) => m.device === device);
  if (!member) throw ApiError.badRequest(`${device} is not a member of ${array}.`);
  if (!member.faulty && member.state !== "removed")
    throw ApiError.badRequest(`${device} is still active — mark it failed before removing.`);

  await run("mdadm", ["--remove", `/dev/${array}`, `/dev/${device}`]);
  return requireArray(array);
}

/**
 * `mdadm --add` a replacement disk. On a degraded array this starts the rebuild;
 * the disk is overwritten, so it must not be mounted, backing LVM/ZFS/swap, a
 * member of any array, or smaller than one component.
 */
export async function addReplacement(array: string, device: string): Promise<RaidArray> {
  if (!DEVICE_RE.test(device)) throw ApiError.badRequest(`Invalid device name: ${device}`);
  const arrays = await listRaidArrays();
  const arr = arrays.find((a) => a.device === `/dev/${array}`);
  if (!arr) throw ApiError.notFound(`RAID array not found: ${array}`);

  const inUse = new Set<string>();
  for (const a of arrays) for (const m of a.members) if (m.device) inUse.add(m.device);
  if (inUse.has(device))
    throw ApiError.badRequest(`${device} is currently a member of a RAID array.`);

  const dev = findBlockDevice(await listBlockDevices(), device);
  if (!dev) throw ApiError.badRequest(`Block device ${device} not found.`);
  const check = assessReplacementDevice(dev, arr.usedDevSizeBytes);
  if (!check.safe) throw ApiError.badRequest(`Cannot use ${device}: ${check.reason}.`);

  await run("mdadm", ["--add", `/dev/${array}`, `/dev/${device}`]);
  const updated = (await listRaidArrays()).find((a) => a.device === `/dev/${array}`);
  if (!updated) throw ApiError.internal(`Array ${array} vanished after adding replacement.`);
  return updated;
}

// ---------------------------------------------------------------------------
// ZFS
// ---------------------------------------------------------------------------

/** Scrub / resilver state parsed from the `scan:` line of `zpool status`. */
export interface ZfsScrub {
  /** none = never run/none requested. */
  state: "none" | "scrubbing" | "resilvering" | "finished" | "canceled";
  /** 0-100 while a scrub/resilver is in progress. */
  progressPct?: number;
  /** epoch ms of the last completed scrub/resilver. */
  completedMs?: number;
  /** errors repaired/reported by the last completed scan. */
  errors?: number;
}

/** One row of the `zpool status` config tree (pool root, vdev, or leaf disk). */
export interface ZfsVdev {
  name: string;
  state: string;
  read: number;
  write: number;
  cksum: number;
  /** indentation depth in the config tree (0 = pool root). */
  depth: number;
}

export interface ZfsStatus {
  scrub: ZfsScrub;
  vdevs: ZfsVdev[];
  /** pool-level "errors:" summary, e.g. "No known data errors". */
  errors?: string;
}

export interface ZfsPool {
  pool: string;
  sizeBytes: number;
  allocBytes: number;
  freeBytes: number;
  health: string;
  capPct: number;
  /** Enriched from `zpool status <pool>` (best-effort). */
  scrub?: ZfsScrub;
  vdevs?: ZfsVdev[];
  errors?: string;
}

/**
 * Parse a ctime-style date such as "Sun Jul  1 03:12:34 2026" (as emitted by
 * zpool/btrfs) into epoch ms. Whitespace is collapsed so the double space
 * before a single-digit day doesn't trip the parser. Returns undefined if
 * unparseable.
 */
function parseCtimeDate(s: string): number | undefined {
  const t = Date.parse(s.trim().replace(/\s+/g, " "));
  return Number.isFinite(t) ? t : undefined;
}

/** Parse a single `zpool status` "scan:" paragraph. Pure. */
function parseZfsScan(text: string): ZfsScrub {
  if (/none requested/i.test(text)) return { state: "none" };

  const isResilver = /resilver/i.test(text);

  if (/in progress/i.test(text)) {
    const scrub: ZfsScrub = { state: isResilver ? "resilvering" : "scrubbing" };
    const pct = text.match(/([\d.]+)%\s*done/);
    if (pct) scrub.progressPct = Number.parseFloat(pct[1]!);
    return scrub;
  }
  if (/canceled/i.test(text)) return { state: "canceled" };

  // Completed: "scrub repaired 0B in 00:12:34 with 0 errors on <date>" or
  // "resilvered 1.23G in 00:05:00 with 0 errors on <date>".
  const scrub: ZfsScrub = { state: "finished" };
  const errors = text.match(/with\s+(\d+)\s+errors/i);
  if (errors) scrub.errors = Number.parseInt(errors[1]!, 10);
  const on = text.match(/\bon\s+(.+)$/i);
  if (on) {
    const ms = parseCtimeDate(on[1]!);
    if (ms !== undefined) scrub.completedMs = ms;
  }
  return scrub;
}

/**
 * Parse `zpool status <pool>` into scrub state + the vdev config tree. Pure (no
 * I/O) so it can be unit-tested against captured fixtures.
 */
export function parseZpoolStatus(stdout: string): ZfsStatus {
  const status: ZfsStatus = { scrub: { state: "none" }, vdevs: [] };
  const lines = stdout.split("\n");

  // --- scan: paragraph (wraps onto following indented lines) ---
  const scanIdx = lines.findIndex((l) => /^\s*scan:/.test(l));
  if (scanIdx !== -1) {
    let scanText = lines[scanIdx]!.replace(/^\s*scan:\s*/, "");
    for (let i = scanIdx + 1; i < lines.length; i++) {
      const l = lines[i]!;
      if (l.trim() === "" || /^\s*\S+:/.test(l)) break; // next key or blank ends the paragraph
      scanText += " " + l.trim();
    }
    status.scrub = parseZfsScan(scanText);
  }

  // --- config: vdev table (NAME STATE READ WRITE CKSUM) ---
  const headerIdx = lines.findIndex((l) => /NAME\s+STATE\s+READ\s+WRITE\s+CKSUM/.test(l));
  if (headerIdx !== -1) {
    const raw: { indent: number; name: string; state: string; r: number; w: number; c: number }[] = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.trim() === "" || /^\s*errors:/.test(line)) break;
      const m = line.match(/^(\s*)(\S+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(\d+)/);
      if (!m) continue;
      raw.push({
        indent: m[1]!.replace(/\t/g, "  ").length,
        name: m[2]!,
        state: m[3]!,
        r: Number.parseInt(m[4]!, 10),
        w: Number.parseInt(m[5]!, 10),
        c: Number.parseInt(m[6]!, 10),
      });
    }
    // Depth is relative to the shallowest (pool root) row; each level indents ~2 cols.
    const base = raw.length ? Math.min(...raw.map((v) => v.indent)) : 0;
    for (const v of raw) {
      status.vdevs.push({
        name: v.name,
        state: v.state,
        read: v.r,
        write: v.w,
        cksum: v.c,
        depth: Math.max(0, Math.round((v.indent - base) / 2)),
      });
    }
  }

  // --- pool-level errors line ---
  const errLine = stdout.match(/^\s*errors:\s*(.+)$/m);
  if (errLine) status.errors = errLine[1]!.trim();

  return status;
}

/** `zpool list -Hp` → parseable columns, enriched with `zpool status`. Empty if zfs absent. */
export async function listZfsPools(): Promise<ZfsPool[]> {
  let pools: ZfsPool[];
  try {
    // -H no header, -p parseable (exact bytes / integer percent).
    // -o pins column order so parsing is stable.
    const { stdout } = await run("zpool", ["list", "-Hp", "-o", "name,size,alloc,free,capacity,health"]);
    pools = [];
    for (const line of stdout.split("\n")) {
      if (!line.trim()) continue;
      const [name, size, alloc, free, cap, health] = line.split("\t");
      pools.push({
        pool: name ?? "",
        sizeBytes: Number.parseInt(size ?? "0", 10) || 0,
        allocBytes: Number.parseInt(alloc ?? "0", 10) || 0,
        freeBytes: Number.parseInt(free ?? "0", 10) || 0,
        capPct: Number.parseInt((cap ?? "0").replace("%", ""), 10) || 0,
        health: health ?? "UNKNOWN",
      });
    }
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    // zpool exists but no pools / not loaded → treat as empty.
    return [];
  }

  // Enrich each pool with scrub state + vdev tree. Best-effort, in parallel.
  // Pool names come from `zpool list`, not user input, but still passed as args.
  await Promise.all(
    pools.map(async (p) => {
      try {
        const { stdout } = await run("zpool", ["status", p.pool]);
        const st = parseZpoolStatus(stdout);
        p.scrub = st.scrub;
        p.vdevs = st.vdevs;
        if (st.errors) p.errors = st.errors;
      } catch {
        /* zpool status failed — keep the list-derived fields */
      }
    }),
  );
  return pools;
}

// ---------------------------------------------------------------------------
// btrfs
// ---------------------------------------------------------------------------

export interface BtrfsDevice {
  devid: number;
  sizeBytes: number;
  usedBytes: number;
  path: string;
}

export interface BtrfsScrubStatus {
  /** finished | running | aborted | interrupted | never | unknown */
  state: string;
  startedMs?: number;
  /** Raw "Error summary" text (e.g. "no errors found"). */
  errorSummary?: string;
  hasErrors: boolean;
}

export interface BtrfsFilesystem {
  uuid: string;
  label?: string;
  /** Sum of member device sizes (raw capacity, before the profile's redundancy). */
  sizeBytes: number;
  /** FS bytes used. */
  usedBytes: number;
  mountpoint?: string;
  devices: BtrfsDevice[];
  scrub?: BtrfsScrubStatus;
}

/**
 * Parse `btrfs filesystem show --raw` (bytes, not human units). Pure so it can
 * be unit-tested against captured fixtures.
 */
export function parseBtrfsShow(stdout: string): BtrfsFilesystem[] {
  const fss: BtrfsFilesystem[] = [];
  let cur: BtrfsFilesystem | null = null;
  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    // "Label: 'data'  uuid: <uuid>" or "Label: none  uuid: <uuid>"
    const label = line.match(/^Label:\s*(?:'([^']*)'|none)\s+uuid:\s*(\S+)/i);
    if (label) {
      cur = { uuid: label[2]!, sizeBytes: 0, usedBytes: 0, devices: [] };
      if (label[1]) cur.label = label[1];
      fss.push(cur);
      continue;
    }
    if (!cur) continue;
    const used = line.match(/Total devices\s+\d+\s+FS bytes used\s+(\d+)/i);
    if (used) {
      cur.usedBytes = Number.parseInt(used[1]!, 10);
      continue;
    }
    const dev = line.match(/devid\s+(\d+)\s+size\s+(\d+)\s+used\s+(\d+)\s+path\s+(\S+)/i);
    if (dev) {
      const d: BtrfsDevice = {
        devid: Number.parseInt(dev[1]!, 10),
        sizeBytes: Number.parseInt(dev[2]!, 10),
        usedBytes: Number.parseInt(dev[3]!, 10),
        path: dev[4]!,
      };
      cur.devices.push(d);
      cur.sizeBytes += d.sizeBytes;
    }
  }
  return fss;
}

/**
 * Parse `btrfs scrub status <mnt>`. Handles both the current key/value layout
 * and the older prose format. Pure.
 */
export function parseBtrfsScrubStatus(stdout: string): BtrfsScrubStatus {
  const st: BtrfsScrubStatus = { state: "unknown", hasErrors: false };

  const status = stdout.match(/Status:\s*(\S+)/i);
  if (status) st.state = status[1]!.toLowerCase();
  else if (/no stats available|never/i.test(stdout)) st.state = "never";
  else if (/finished after/i.test(stdout)) st.state = "finished";
  else if (/\brunning\b/i.test(stdout)) st.state = "running";
  else if (/aborted/i.test(stdout)) st.state = "aborted";

  const started =
    stdout.match(/Scrub started:\s*(.+)/i) || stdout.match(/scrub started at\s+(.+?)\s+and\b/i);
  if (started) {
    const ms = parseCtimeDate(started[1]!);
    if (ms !== undefined) st.startedMs = ms;
  }

  const summary = stdout.match(/Error summary:\s*(.+)/i);
  if (summary) {
    st.errorSummary = summary[1]!.trim();
    st.hasErrors = !/no errors/i.test(summary[1]!);
  } else {
    const withErr = stdout.match(/with\s+(\d+)\s+errors/i);
    if (withErr) {
      const n = Number.parseInt(withErr[1]!, 10);
      st.hasErrors = n > 0;
      st.errorSummary = `${n} errors`;
    }
  }
  return st;
}

/** Map btrfs device path → mountpoint from /proc/mounts (octal-escaped spaces decoded). */
async function readBtrfsMounts(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const data = await fs.readFile("/proc/mounts", "utf8");
    for (const line of data.split("\n")) {
      const [src, mnt, type] = line.split(" ");
      if (type === "btrfs" && src && mnt) map.set(src, mnt.replace(/\\040/g, " "));
    }
  } catch {
    /* /proc/mounts unreadable — no mountpoints */
  }
  return map;
}

/**
 * List btrfs filesystems (`btrfs filesystem show --raw`), then enrich each with
 * its mountpoint and `btrfs scrub status`. Degrades to [] when btrfs is absent.
 */
export async function listBtrfsFilesystems(): Promise<BtrfsFilesystem[]> {
  let showOut: string;
  try {
    const { stdout } = await run("btrfs", ["filesystem", "show", "--raw"]);
    showOut = stdout;
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    // btrfs present but errored (e.g. no filesystems) → treat as empty.
    return [];
  }

  const fss = parseBtrfsShow(showOut);
  if (fss.length === 0) return fss;

  const mounts = await readBtrfsMounts();
  await Promise.all(
    fss.map(async (f) => {
      const mnt = f.devices.map((d) => mounts.get(d.path)).find((m) => m);
      if (!mnt) return;
      f.mountpoint = mnt;
      try {
        // scrub status returns non-zero when a scrub was cancelled; tolerate it.
        const { stdout } = await run("btrfs", ["scrub", "status", mnt], { allowNonZeroExit: true });
        f.scrub = parseBtrfsScrubStatus(stdout);
      } catch {
        /* best-effort */
      }
    }),
  );
  return fss;
}

// ---------------------------------------------------------------------------
// SMART
// ---------------------------------------------------------------------------

export interface SmartInfo {
  device: string;
  /** null = health could not be assessed (no health line, no smartctl). */
  healthy: boolean | null;
  temperatureC?: number;
  powerOnHours?: number;
  reallocatedSectors?: number;
  raw?: string;
}

// smartctl is slow (it wakes the drive's firmware); cache successful reads
// briefly so UI polling doesn't hammer the disks.
const SMART_TTL_MS = 45_000;
const smartCache = new Map<string, { at: number; info?: SmartInfo; error?: Error }>();

/**
 * `smartctl -H -A /dev/<disk>`. Accepts a bare disk name (e.g. "sda") which we
 * normalise to /dev/<name>; the caller has already validated it against a safe
 * device-name pattern.
 */
export async function getSmart(diskName: string): Promise<SmartInfo> {
  const device = diskName.startsWith("/dev/") ? diskName : `/dev/${diskName}`;

  const cached = smartCache.get(device);
  if (cached && Date.now() - cached.at < SMART_TTL_MS) {
    if (cached.error) throw cached.error;
    return cached.info!;
  }

  let stdout: string;
  let code: number;
  try {
    // smartctl returns a non-zero bitmask even on healthy disks; allow it.
    const res = await run("smartctl", ["-H", "-A", device], { allowNonZeroExit: true });
    stdout = res.stdout;
    code = res.code;
    if (!stdout.trim()) {
      throw ApiError.notFound(`No SMART data for ${device}`);
    }
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      // Degrade gracefully: report unknown health rather than 500.
      return { device, healthy: null, raw: "smartctl not installed" };
    }
    throw err;
  }

  const info = parseSmart(stdout, device, code);
  // Exit bit 1: device open failed / no IDENTIFY. smartctl still prints its
  // banner, which would parse as "unknown" health — when nothing usable came
  // back, report it as unreadable (cached like a result, so a dead device isn't
  // re-probed on every caller). Bridges that set the bit but still return a
  // health verdict are used as-is.
  if (code & 2 && info.healthy === null) {
    const error = ApiError.internal(`smartctl could not read ${device}`);
    smartCache.set(device, { at: Date.now(), error });
    throw error;
  }
  smartCache.set(device, { at: Date.now(), info });
  return info;
}

/**
 * Parse `smartctl -H -A` output into a SmartInfo. Pure (no I/O) so it can be
 * unit-tested against captured fixtures.
 */
export function parseSmart(stdout: string, device: string, exitCode = 0): SmartInfo {
  // Overall health line.
  // ATA/NVMe print "overall-health ... PASSED"; SCSI/SAS print "SMART Health
  // Status: OK". Neither line (zvol, USB bridge) → unknown, not failing.
  // smartctl exit bit 3 ("disk failing") overrides whatever the text says.
  const healthMatch = stdout.match(/SMART overall-health self-assessment test result:\s*(\S+)/i);
  const scsiMatch = stdout.match(/SMART Health Status:\s*(\S+)/i);
  const healthy = exitCode & 8 ? false : healthMatch
    ? /pass/i.test(healthMatch[1]!)
    : scsiMatch
      ? /^ok$/i.test(scsiMatch[1]!)
      : null;

  // Temperature: prefer the dedicated attribute, fall back to "Temperature_Celsius".
  // ATA attribute rows are: ID# NAME FLAG VALUE WORST THRESH TYPE UPDATED
  // WHEN_FAILED RAW_VALUE — skip the 7 fields after the name and take the
  // leading integer of RAW_VALUE (which can look like "35 (Min/Max 20/45)").
  let temperatureC: number | undefined;
  const tempAttr =
    stdout.match(/Temperature_Celsius\s+(?:\S+\s+){7}(\d+)/) ||
    stdout.match(/Current Drive Temperature:\s*(\d+)/) ||
    stdout.match(/Temperature:\s*(\d+)\s*Celsius/);
  if (tempAttr) temperatureC = Number.parseInt(tempAttr[1]!, 10);

  // Power-on hours.
  let powerOnHours: number | undefined;
  const pohAttr =
    stdout.match(/Power_On_Hours(?:_and_Msec)?\s+(?:\S+\s+){7}(\d+)/) ||
    stdout.match(/number of hours powered up\s*=\s*([\d.]+)/i) ||
    stdout.match(/Power on time:\s*(\d+)/i);
  if (pohAttr) powerOnHours = Math.round(Number.parseFloat(pohAttr[1]!));

  // Reallocated sectors (ATA attribute 5) — a key early failure indicator.
  let reallocatedSectors: number | undefined;
  const reallocAttr = stdout.match(/Reallocated_Sector_Ct\s+(?:\S+\s+){7}(\d+)/);
  if (reallocAttr) reallocatedSectors = Number.parseInt(reallocAttr[1]!, 10);

  const info: SmartInfo = { device, healthy, raw: stdout };
  if (temperatureC !== undefined) info.temperatureC = temperatureC;
  if (powerOnHours !== undefined) info.powerOnHours = powerOnHours;
  if (reallocatedSectors !== undefined) info.reallocatedSectors = reallocatedSectors;
  return info;
}
