/**
 * Stable disk identity for per-disk state (SMART self-test schedules, SMART
 * history). Kernel names (sda, nvme0n1) are reassigned when disks are added or
 * reordered; the /dev/disk/by-id name is not.
 *
 * A disk's storage key is its preferred by-id name, or — for a disk with no
 * by-id link (e.g. a virtio disk without a serial) — its kernel name.
 */
import { promises as fs } from "node:fs";
import path from "node:path";

export const BY_ID_DIR = "/dev/disk/by-id";

/**
 * Accepted by-id names: a known bus prefix and a charset that is safe both in a
 * device path and as part of a systemd unit name (no "%", "\", "/", "@", space).
 */
export const DISK_ID_RE = /^(?:wwn|ata|nvme|scsi|usb)-[A-Za-z0-9._:-]{1,180}$/;

/** Lower = preferred: wwn, then ata/nvme model_serial, then the rest. */
function rank(id: string): number {
  if (id.startsWith("wwn-")) return 0;
  if (id.startsWith("ata-")) return 1;
  if (id.startsWith("nvme-") && !id.startsWith("nvme-eui.")) return 2;
  if (id.startsWith("nvme-")) return 3;
  if (id.startsWith("scsi-")) return 4;
  return 5;
}

/** Pick the preferred stable id among one disk's by-id names (pure). */
export function pickStableId(names: string[]): string | undefined {
  const ok = names.filter((n) => DISK_ID_RE.test(n) && !/-part\d+$/.test(n));
  ok.sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b));
  return ok[0];
}

/** Kernel name → stable id, from (by-id name, symlink target) pairs (pure). */
export function mapStableIds(links: { name: string; target: string }[]): Map<string, string> {
  const byKernel = new Map<string, string[]>();
  for (const l of links) {
    const kname = path.basename(l.target);
    const list = byKernel.get(kname) ?? [];
    list.push(l.name);
    byKernel.set(kname, list);
  }
  const out = new Map<string, string>();
  for (const [kname, names] of byKernel) {
    const id = pickStableId(names);
    if (id) out.set(kname, id);
  }
  return out;
}

/** Read /dev/disk/by-id → kernel name → stable id. Empty when unavailable. */
export async function readStableIds(): Promise<Map<string, string>> {
  return readStableIdsStrict().catch(() => new Map());
}

/**
 * Like readStableIds, but a by-id directory that exists yet can't be read is an
 * error (a missing directory just means no ids). Migrations use this so a
 * transient failure defers them instead of filing every disk under its kernel
 * name — while a host whose disks simply have no usable ids still migrates.
 */
export async function readStableIdsStrict(): Promise<Map<string, string>> {
  let names: string[];
  try {
    names = await fs.readdir(BY_ID_DIR);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw err;
  }
  const links = await Promise.all(
    names.map(async (name) => {
      try {
        return { name, target: await fs.readlink(path.join(BY_ID_DIR, name)) };
      } catch {
        return null;
      }
    }),
  );
  return mapStableIds(links.filter((l): l is { name: string; target: string } => l !== null));
}

/** The storage key for a disk currently named `kname`. */
export function diskKey(kname: string, ids: Map<string, string>): string {
  return ids.get(kname) ?? kname;
}

/** Device path for a storage key. */
export function keyDevicePath(key: string): string {
  return DISK_ID_RE.test(key) ? `${BY_ID_DIR}/${key}` : `/dev/${key}`;
}

/**
 * Re-key a map whose keys may be legacy kernel names onto stable ids (pure).
 * - keys that already are stable ids are kept;
 * - a kernel-name key of a present disk with a stable id moves to that id
 *   (merged with any entry already there via `merge(existing, legacy)`);
 * - a kernel-name key of a present disk without a stable id is kept;
 * - a kernel-name key of an absent disk is left out and reported in `absent`.
 */
export function planKeyMigration<T>(
  map: Record<string, T>,
  ids: Map<string, string>,
  present: string[],
  merge: (existing: T, legacy: T) => T,
): { map: Record<string, T>; moved: [string, string][]; absent: string[] } {
  const out: Record<string, T> = {};
  const moved: [string, string][] = [];
  const absent: string[] = [];
  for (const [k, v] of Object.entries(map)) if (DISK_ID_RE.test(k)) out[k] = v;
  for (const [k, v] of Object.entries(map)) {
    if (DISK_ID_RE.test(k)) continue;
    const id = ids.get(k);
    if (id && present.includes(k)) {
      out[id] = id in out ? merge(out[id]!, v) : v;
      moved.push([k, id]);
    } else if (present.includes(k)) {
      out[k] = v;
    } else {
      absent.push(k);
    }
  }
  return { map: out, moved, absent };
}
