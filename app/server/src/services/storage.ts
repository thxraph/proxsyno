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

export interface ZfsPool {
  pool: string;
  sizeBytes: number;
  allocBytes: number;
  freeBytes: number;
  health: string;
  capPct: number;
}

/** `zpool list -Hp` → parseable columns. Empty if zfs absent. */
export async function listZfsPools(): Promise<ZfsPool[]> {
  try {
    // -H no header, -p parseable (exact bytes / integer percent).
    // -o pins column order so parsing is stable.
    const { stdout } = await run("zpool", ["list", "-Hp", "-o", "name,size,alloc,free,capacity,health"]);
    const pools: ZfsPool[] = [];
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
    return pools;
  } catch (err) {
    if (err instanceof CommandNotFoundError) return [];
    // zpool exists but no pools / not loaded → treat as empty.
    return [];
  }
}

// ---------------------------------------------------------------------------
// SMART
// ---------------------------------------------------------------------------

export interface SmartInfo {
  device: string;
  healthy: boolean;
  temperatureC?: number;
  powerOnHours?: number;
  reallocatedSectors?: number;
  raw?: string;
}

// smartctl is slow (it wakes the drive's firmware); cache successful reads
// briefly so UI polling doesn't hammer the disks.
const SMART_TTL_MS = 45_000;
const smartCache = new Map<string, { at: number; info: SmartInfo }>();

/**
 * `smartctl -H -A /dev/<disk>`. Accepts a bare disk name (e.g. "sda") which we
 * normalise to /dev/<name>; the caller has already validated it against a safe
 * device-name pattern.
 */
export async function getSmart(diskName: string): Promise<SmartInfo> {
  const device = diskName.startsWith("/dev/") ? diskName : `/dev/${diskName}`;

  const cached = smartCache.get(device);
  if (cached && Date.now() - cached.at < SMART_TTL_MS) return cached.info;

  let stdout: string;
  try {
    // smartctl returns a non-zero bitmask even on healthy disks; allow it.
    const res = await run("smartctl", ["-H", "-A", device], { allowNonZeroExit: true });
    stdout = res.stdout;
    if (!stdout.trim()) {
      throw ApiError.notFound(`No SMART data for ${device}`);
    }
  } catch (err) {
    if (err instanceof CommandNotFoundError) {
      // Degrade gracefully: report unknown health rather than 500.
      return { device, healthy: false, raw: "smartctl not installed" };
    }
    throw err;
  }

  const info = parseSmart(stdout, device);
  smartCache.set(device, { at: Date.now(), info });
  return info;
}

/**
 * Parse `smartctl -H -A` output into a SmartInfo. Pure (no I/O) so it can be
 * unit-tested against captured fixtures.
 */
export function parseSmart(stdout: string, device: string): SmartInfo {
  // Overall health line.
  const healthMatch = stdout.match(/SMART overall-health self-assessment test result:\s*(\S+)/i);
  const healthy = healthMatch ? /pass/i.test(healthMatch[1]!) : false;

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
    stdout.match(/Power_On_Hours\s+(?:\S+\s+){7}(\d+)/) ||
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
