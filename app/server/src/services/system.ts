/**
 * Host telemetry: static info (/api/system) and a live sampler used by the
 * /ws/system WebSocket. All reads come from node:os and /proc; no user input.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import { run, CommandNotFoundError } from "../util/exec.js";

export interface SystemInfo {
  hostname: string;
  /** Primary non-internal IPv4 address, or "" if none. */
  ip: string;
  os: string;
  kernel: string;
  uptimeSec: number;
  cpu: { model: string; cores: number; loadAvg: [number, number, number] };
  mem: { totalKb: number; usedKb: number; freeKb: number };
  isProxmox: boolean;
  pveVersion?: string;
}

/** Parse /etc/os-release into a friendly distro string, falling back to os info. */
async function readOsRelease(): Promise<string> {
  try {
    const text = await fs.readFile("/etc/os-release", "utf8");
    const map = new Map<string, string>();
    for (const line of text.split("\n")) {
      const idx = line.indexOf("=");
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim().replace(/^"|"$/g, "");
      map.set(key, val);
    }
    return map.get("PRETTY_NAME") ?? map.get("NAME") ?? `${os.type()} ${os.release()}`;
  } catch {
    return `${os.type()} ${os.release()}`;
  }
}

/** /proc/meminfo gives accurate free/available; node:os only has free. */
async function readMemInfoKb(): Promise<{ totalKb: number; freeKb: number; usedKb: number }> {
  try {
    const text = await fs.readFile("/proc/meminfo", "utf8");
    const get = (key: string): number => {
      const m = text.match(new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, "m"));
      return m ? Number.parseInt(m[1]!, 10) : 0;
    };
    const totalKb = get("MemTotal");
    // Prefer MemAvailable (accounts for reclaimable cache) for "free".
    const availableKb = get("MemAvailable") || get("MemFree");
    return { totalKb, freeKb: availableKb, usedKb: Math.max(0, totalKb - availableKb) };
  } catch {
    const totalKb = Math.round(os.totalmem() / 1024);
    const freeKb = Math.round(os.freemem() / 1024);
    return { totalKb, freeKb, usedKb: Math.max(0, totalKb - freeKb) };
  }
}

/**
 * CPU temperature from sysfs (no exec). Resolves a single temp file once, then
 * reads it per sample. Cached: `undefined` = unresolved, `null` = none found.
 *
 * Sensor choice is scored by label so it generalizes across platforms. The
 * package reading wins (coretemp "Package id", k10temp "Tdie"), then "Tctl"
 * (Tdie plus a vendor offset — equal to Tdie on everything but Threadripper),
 * then "Tccd<n>": that is one core-complex die, which runs hotter than the
 * package and is not what a CPU temperature normally means. Per-core readings
 * come next, then a Super-I/O CPU header ("CPUTIN") — the best available on
 * older AMD boards, where bare k10temp reports a non-physical offset — then an
 * unlabeled reading from a known CPU chip, then the cpu/x86_pkg thermal zone.
 */
let cpuTempPath: string | null | undefined;

const CPU_CHIPS = new Set(["coretemp", "k10temp", "zenpower", "cpu_thermal"]);

/** Higher = better CPU-temperature candidate; 0 = not a CPU sensor. */
export function scoreCpuSensor(label: string, chip: string): number {
  const l = label.toLowerCase();
  if (/package id|tdie/.test(l)) return 100; // on-die package
  if (/tctl/.test(l)) return 90; // = Tdie + offset
  if (/tccd/.test(l)) return 85; // one CCD, hotter than the package
  if (/^core\s*\d+/.test(l)) return 80;
  if (/cputin|cpu/.test(l)) return 70; // Super-I/O CPU header (e.g. nct6776 CPUTIN)
  if (label === "" && CPU_CHIPS.has(chip)) return 50; // bare k10temp/coretemp input
  return 0;
}

/**
 * Forget the resolved sensor. The path is picked once and reused, so loading a
 * driver mid-run (the fan-controller autodetect does exactly that) would
 * otherwise keep the old, worse sensor until the service restarts.
 */
export function resetCpuTempSensor(): void {
  cpuTempPath = undefined;
}

async function resolveCpuTempPath(): Promise<string | null> {
  const HWMON = "/sys/class/hwmon";
  let best: { score: number; path: string } | null = null;
  try {
    for (const dir of await fs.readdir(HWMON)) {
      let chip: string;
      try {
        chip = (await fs.readFile(`${HWMON}/${dir}/name`, "utf8")).trim();
      } catch {
        continue;
      }
      let files: string[];
      try {
        files = await fs.readdir(`${HWMON}/${dir}`);
      } catch {
        continue;
      }
      for (const inp of files) {
        const m = inp.match(/^temp(\d+)_input$/);
        if (!m) continue;
        let raw: number;
        try {
          raw = Number.parseInt(await fs.readFile(`${HWMON}/${dir}/${inp}`, "utf8"), 10);
        } catch {
          continue;
        }
        const c = raw / 1000;
        if (!Number.isFinite(c) || c <= 0 || c >= 150) continue; // disabled/implausible
        let label = "";
        try {
          label = (await fs.readFile(`${HWMON}/${dir}/temp${m[1]}_label`, "utf8")).trim();
        } catch {
          /* no label file */
        }
        const score = scoreCpuSensor(label, chip);
        if (score > 0 && (!best || score > best.score)) {
          best = { score, path: `${HWMON}/${dir}/${inp}` };
        }
      }
    }
  } catch {
    /* no hwmon — fall through to thermal zones */
  }
  if (best) return best.path;
  const THERMAL = "/sys/class/thermal";
  try {
    for (const zone of await fs.readdir(THERMAL)) {
      if (!zone.startsWith("thermal_zone")) continue;
      let type: string;
      try {
        type = (await fs.readFile(`${THERMAL}/${zone}/type`, "utf8")).trim();
      } catch {
        continue;
      }
      if (/x86_pkg_temp|cpu[-_]?thermal|coretemp/i.test(type)) return `${THERMAL}/${zone}/temp`;
    }
  } catch {
    /* no thermal zones */
  }
  return null;
}

async function readCpuTempC(): Promise<number | undefined> {
  if (cpuTempPath === undefined) cpuTempPath = await resolveCpuTempPath();
  if (!cpuTempPath) return undefined;
  try {
    const raw = Number.parseInt(await fs.readFile(cpuTempPath, "utf8"), 10);
    return Number.isFinite(raw) ? Math.round(raw / 1000) : undefined;
  } catch {
    cpuTempPath = undefined; // path went away — re-resolve next call
    return undefined;
  }
}

/** First non-internal IPv4 across the host's interfaces (no exec), or "". */
function primaryIpv4(): string {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return "";
}

/** Detect Proxmox VE and its version via `pveversion`. Best-effort. */
async function detectProxmox(): Promise<{ isProxmox: boolean; pveVersion?: string }> {
  try {
    const { stdout } = await run("pveversion", [], { timeoutMs: 5000 });
    const line = stdout.trim().split("\n")[0] ?? "";
    // e.g. "pve-manager/8.2.2/9355359cdf9b6909 (running kernel: 6.8.4-2-pve)"
    const m = line.match(/pve-manager\/([^\s/]+)/);
    return { isProxmox: true, pveVersion: m ? m[1] : line || undefined };
  } catch (err) {
    if (err instanceof CommandNotFoundError) return { isProxmox: false };
    // pveversion exists but errored — still treat host as proxmox-ish.
    return { isProxmox: false };
  }
}

export async function getSystemInfo(): Promise<SystemInfo> {
  const [osName, mem, pve] = await Promise.all([readOsRelease(), readMemInfoKb(), detectProxmox()]);
  const cpus = os.cpus();
  const load = os.loadavg();

  return {
    hostname: os.hostname(),
    ip: primaryIpv4(),
    os: osName,
    kernel: os.release(),
    uptimeSec: Math.round(os.uptime()),
    cpu: {
      model: cpus[0]?.model?.trim() ?? "unknown",
      cores: cpus.length,
      loadAvg: [load[0] ?? 0, load[1] ?? 0, load[2] ?? 0],
    },
    mem,
    isProxmox: pve.isProxmox,
    pveVersion: pve.pveVersion,
  };
}

// ---------------------------------------------------------------------------
// Live sampler (WebSocket)
// ---------------------------------------------------------------------------

/**
 * Whether an interface carries host traffic exactly once: a physical NIC
 * (`device` link present) that is not a bond slave, or a bond master. Bridges,
 * VLANs, veth/tap and bond slaves are skipped — counting them as well would
 * add the same bytes two or three times on a typical Proxmox host.
 */
async function isUplink(sysNet: string, iface: string): Promise<boolean> {
  const has = (p: string) => fs.access(`${sysNet}/${iface}/${p}`).then(() => true, () => false);
  if (await has("bonding")) return true;
  return (await has("device")) && !(await has("bonding_slave"));
}

/** Parse /proc/net/dev, keeping only uplink interfaces. Exported for testing. */
export async function parseNetDev(
  text: string,
  sysNet = "/sys/class/net",
): Promise<Map<string, NetCounters>> {
  const result = new Map<string, NetCounters>();
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*([^:]+):\s*(.*)$/);
    if (!m) continue;
    const iface = m[1]!.trim();
    if (!(await isUplink(sysNet, iface))) continue;
    const cols = m[2]!.trim().split(/\s+/).map((n) => Number.parseInt(n, 10));
    // Receive bytes = col[0], Transmit bytes = col[8].
    result.set(iface, { rx: cols[0] ?? 0, tx: cols[8] ?? 0 });
  }
  return result;
}

interface CpuTimes {
  idle: number;
  total: number;
}

export interface NetCounters {
  rx: number;
  tx: number;
}

export interface SystemSample {
  tsMs: number;
  cpuPct: number;
  cpuTempC?: number;
  mem: { usedKb: number; totalKb: number };
  net: Array<{ iface: string; rxBps: number; txBps: number }>;
  load: [number, number, number];
}

/**
 * Stateful per-connection sampler: CPU% and net Bps are deltas, so each
 * WebSocket connection keeps its own previous-reading baseline.
 */
export class SystemSampler {
  private prevCpu: CpuTimes | null = null;
  private prevNet: Map<string, NetCounters> = new Map();
  private prevTsMs = 0;

  private static aggregateCpuTimes(): CpuTimes {
    let idle = 0;
    let total = 0;
    for (const c of os.cpus()) {
      const t = c.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    return { idle, total };
  }

  private static async readNet(): Promise<Map<string, NetCounters>> {
    try {
      const text = await fs.readFile("/proc/net/dev", "utf8");
      return await parseNetDev(text);
    } catch {
      /* /proc/net/dev unavailable — return empty */
      return new Map();
    }
  }

  /** Take one sample. The first call returns 0 deltas (no baseline yet). */
  async sample(): Promise<SystemSample> {
    const now = Date.now();
    const cpu = SystemSampler.aggregateCpuTimes();
    const net = await SystemSampler.readNet();
    const mem = await readMemInfoKb();
    const cpuTempC = await readCpuTempC();
    const load = os.loadavg();

    // CPU%: 1 - (idleDelta / totalDelta)
    let cpuPct = 0;
    if (this.prevCpu) {
      const idleDelta = cpu.idle - this.prevCpu.idle;
      const totalDelta = cpu.total - this.prevCpu.total;
      cpuPct = totalDelta > 0 ? Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100)) : 0;
    }
    this.prevCpu = cpu;

    // Net Bps per interface from byte-counter deltas / elapsed seconds.
    const elapsedSec = this.prevTsMs ? (now - this.prevTsMs) / 1000 : 0;
    const netOut: SystemSample["net"] = [];
    for (const [iface, cur] of net) {
      const prev = this.prevNet.get(iface);
      if (prev && elapsedSec > 0) {
        netOut.push({
          iface,
          rxBps: Math.max(0, Math.round((cur.rx - prev.rx) / elapsedSec)),
          txBps: Math.max(0, Math.round((cur.tx - prev.tx) / elapsedSec)),
        });
      } else {
        netOut.push({ iface, rxBps: 0, txBps: 0 });
      }
    }
    this.prevNet = net;
    this.prevTsMs = now;

    return {
      tsMs: now,
      cpuPct: Math.round(cpuPct * 10) / 10,
      cpuTempC,
      mem: { usedKb: mem.usedKb, totalKb: mem.totalKb },
      net: netOut,
      load: [load[0] ?? 0, load[1] ?? 0, load[2] ?? 0],
    };
  }
}
