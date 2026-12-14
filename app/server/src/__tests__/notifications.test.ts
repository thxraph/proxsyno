/**
 * Tests for the notification evaluator: it must turn unhealthy conditions into
 * logged notifications and edge-trigger (fire once, resolve once) correctly.
 *
 * NOTE: env must be set BEFORE the service (and its `config`) is imported, so we
 * assign NOTIFY_STATE / NOTIFY_SETTINGS at the very top and import the service
 * dynamically inside beforeAll.
 */
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";

// --- unique temp file paths (env before import) ---------------------------
const stamp = `${process.pid}-${new Date().getTime()}`;
const STATE_PATH = path.join(os.tmpdir(), `proxsyno-notif-state-${stamp}.json`);
const SETTINGS_PATH = path.join(os.tmpdir(), `proxsyno-notif-settings-${stamp}.json`);
process.env.NOTIFY_STATE = STATE_PATH;
process.env.NOTIFY_SETTINGS = SETTINGS_PATH;

// --- mocks (vi.mock is hoisted; factories run at import time) --------------
vi.mock("../services/storage.js", () => ({
  listRaidArrays: vi.fn(),
  listBlockDevices: vi.fn(),
  listZfsPools: vi.fn(),
  getSmart: vi.fn(),
}));
vi.mock("../services/scrub.js", () => ({
  getScrubStatus: vi.fn(),
}));
vi.mock("../services/smarttest.js", () => ({
  getSelfTestStatus: vi.fn(),
}));
vi.mock("../services/backup.js", () => ({
  listBackupJobs: vi.fn(),
}));
vi.mock("../util/exec.js", () => ({
  run: vi.fn(),
}));

// Populated in beforeAll after env is set.
let svc: typeof import("../services/notifications.js");
let storage: typeof import("../services/storage.js");
let scrub: typeof import("../services/scrub.js");
let smarttest: typeof import("../services/smarttest.js");
let backup: typeof import("../services/backup.js");
let exec: typeof import("../util/exec.js");

// Healthy fixtures ---------------------------------------------------------
const healthyRaid = [
  { device: "/dev/md0", level: "raid5", state: "clean", sizeBytes: 0, active: 3, total: 3 },
];
const healthyBlockDevices = [{ name: "sda", type: "disk", sizeBytes: 0 }];
const healthySmart = { device: "/dev/sda", healthy: true, temperatureC: 30 };
const healthyScrub = [
  { array: "md0", syncAction: "idle", mismatchCnt: 0, schedule: { enabled: false } },
];
const healthySelfTest = [{ disk: "sda", history: [], schedule: { enabled: false } }];

function setHealthy(): void {
  vi.mocked(storage.listRaidArrays).mockResolvedValue(healthyRaid as never);
  vi.mocked(storage.listBlockDevices).mockResolvedValue(healthyBlockDevices as never);
  vi.mocked(storage.listZfsPools).mockResolvedValue([] as never);
  vi.mocked(storage.getSmart).mockResolvedValue(healthySmart as never);
  vi.mocked(scrub.getScrubStatus).mockResolvedValue(healthyScrub as never);
  vi.mocked(smarttest.getSelfTestStatus).mockResolvedValue(healthySelfTest as never);
  vi.mocked(backup.listBackupJobs).mockResolvedValue([] as never);
  // `df` returns no data rows => no disk-usage alerts.
  vi.mocked(exec.run).mockResolvedValue({ stdout: "", stderr: "", code: 0 } as never);
}

beforeAll(async () => {
  storage = await import("../services/storage.js");
  scrub = await import("../services/scrub.js");
  smarttest = await import("../services/smarttest.js");
  backup = await import("../services/backup.js");
  exec = await import("../util/exec.js");
  svc = await import("../services/notifications.js");
});

// Isolate every test by removing the persisted state file (fresh, empty state)
// and resetting all mocks back to a healthy baseline.
beforeEach(async () => {
  await fs.rm(STATE_PATH, { force: true });
  await fs.rm(SETTINGS_PATH, { force: true });
  setHealthy();
});

describe("notification evaluator", () => {
  it("logs nothing when everything is healthy", async () => {
    await svc.runNotificationCheck();
    const { items } = await svc.getNotifications();
    expect(items.length).toBe(0);
  });

  it("fires a critical alert when a RAID array is degraded", async () => {
    vi.mocked(storage.listRaidArrays).mockResolvedValue([
      { device: "/dev/md0", level: "raid5", state: "clean", sizeBytes: 0, active: 2, total: 3 },
    ] as never);

    await svc.runNotificationCheck();
    const { items, unreadCount } = await svc.getNotifications();

    const raidAlert = items.find(
      (n) => n.severity === "critical" && n.title.includes("md0"),
    );
    expect(raidAlert).toBeDefined();
    expect(unreadCount).toBeGreaterThanOrEqual(1);
  });

  it("edge-triggers: no duplicate on a repeated identical condition, resolves once cleared", async () => {
    const degraded = [
      { device: "/dev/md0", level: "raid5", state: "clean", sizeBytes: 0, active: 2, total: 3 },
    ];
    vi.mocked(storage.listRaidArrays).mockResolvedValue(degraded as never);

    // First check: fires once.
    await svc.runNotificationCheck();
    let items = (await svc.getNotifications()).items;
    const raidAlerts = () =>
      items.filter((n) => n.source === "RAID" && n.title.includes("md0"));
    expect(raidAlerts().length).toBe(1);

    // Second check, SAME degraded state: must NOT add a duplicate.
    await svc.runNotificationCheck();
    items = (await svc.getNotifications()).items;
    expect(raidAlerts().length).toBe(1);

    // Third check, now healthy again: appends a "Resolved:" info entry.
    setHealthy();
    await svc.runNotificationCheck();
    items = (await svc.getNotifications()).items;
    expect(raidAlerts().length).toBe(1); // original alert still there, no new one
    const resolved = items.find(
      (n) => n.severity === "info" && n.title.startsWith("Resolved:") && n.title.includes("md0"),
    );
    expect(resolved).toBeDefined();
  });

  it("fires a critical alert when a SMART self-test failed", async () => {
    vi.mocked(smarttest.getSelfTestStatus).mockResolvedValue([
      {
        disk: "sda",
        lastResult: { num: 1, description: "Short", status: "read failure", passed: false },
        history: [{ num: 1, description: "Short", status: "read failure", passed: false }],
        schedule: { enabled: false },
      },
    ] as never);

    await svc.runNotificationCheck();
    const { items } = await svc.getNotifications();

    const selftestAlert = items.find(
      (n) => n.severity === "critical" && n.source === "SMART" && n.title.includes("sda"),
    );
    expect(selftestAlert).toBeDefined();
  });

  it("fires a critical alert when a backup job's last run failed", async () => {
    vi.mocked(backup.listBackupJobs).mockResolvedValue([
      {
        name: "nightly",
        source: "/mnt/data",
        dest: "/mnt/backup",
        mirror: false,
        schedule: { frequency: "daily", weekday: 0, day: 1, hour: 2, minute: 0 },
        history: [],
        lastRun: { startMs: 1, endMs: 2, ok: false, exitCode: 23, message: "rsync failed" },
      },
    ] as never);

    await svc.runNotificationCheck();
    const { items } = await svc.getNotifications();

    const backupAlert = items.find(
      (n) => n.severity === "critical" && n.source === "Backup" && n.title.includes("nightly"),
    );
    expect(backupAlert).toBeDefined();
  });

  it("does not alert on unassessed (null) SMART health", async () => {
    vi.mocked(storage.getSmart).mockResolvedValue({ device: "/dev/sda", healthy: null } as never);
    await svc.runNotificationCheck();
    expect((await svc.getNotifications()).items).toHaveLength(0);
  });

  it("isolates a per-disk SMART failure and carries its alerts forward", async () => {
    vi.mocked(storage.listBlockDevices).mockResolvedValue([
      { name: "sda", type: "disk", sizeBytes: 0 },
      { name: "sdb", type: "disk", sizeBytes: 0 },
    ] as never);
    vi.mocked(storage.getSmart).mockImplementation((async (name: string) => ({
      device: `/dev/${name}`,
      healthy: name !== "sdb",
      temperatureC: 99,
    })) as never);
    await svc.runNotificationCheck();
    const before = (await svc.getNotifications()).items.length;
    expect(before).toBe(3); // sda hot, sdb hot, sdb failing

    // sda now unreadable; sdb still read fine (not aborted by sda's throw).
    vi.mocked(storage.getSmart).mockImplementation((async (name: string) => {
      if (name === "sda") throw new Error("smartctl timed out");
      return { device: "/dev/sdb", healthy: true, temperatureC: 30 };
    }) as never);
    await svc.runNotificationCheck();
    const titles = (await svc.getNotifications()).items.map((n) => n.title);
    // sdb's conditions cleared → resolved; sda's were carried forward.
    expect(titles.filter((t) => t.startsWith("Resolved:") && t.includes("sdb"))).toHaveLength(2);
    expect(titles.some((t) => t.startsWith("Resolved:") && t.includes("sda"))).toBe(false);
  });

  it("carries a failing SMART alert forward when health turns unknown (null)", async () => {
    vi.mocked(storage.getSmart).mockResolvedValue({ device: "/dev/sda", healthy: false } as never);
    await svc.runNotificationCheck();
    vi.mocked(storage.getSmart).mockResolvedValue({ device: "/dev/sda", healthy: null } as never);
    await svc.runNotificationCheck();
    const titles = (await svc.getNotifications()).items.map((n) => n.title);
    expect(titles.some((t) => t.startsWith("Resolved:"))).toBe(false);
  });

  it("carries RAID, ZFS, disk-usage and backup alerts forward when their check throws", async () => {
    vi.mocked(storage.listRaidArrays).mockResolvedValue([
      { device: "/dev/md0", level: "raid5", state: "clean", sizeBytes: 0, active: 2, total: 3 },
    ] as never);
    vi.mocked(storage.listZfsPools).mockResolvedValue([
      { pool: "tank", health: "DEGRADED", capPct: 10 },
    ] as never);
    vi.mocked(backup.listBackupJobs).mockResolvedValue([
      {
        name: "nightly",
        lastRun: { startMs: 1, endMs: 2, ok: false, exitCode: 23 },
      },
    ] as never);
    vi.mocked(exec.run).mockResolvedValue({
      stdout: "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/md0 100 99 1 99% /mnt/data\n",
      stderr: "",
      code: 0,
    } as never);
    await svc.runNotificationCheck();
    expect((await svc.getNotifications()).items).toHaveLength(4);

    vi.mocked(storage.listRaidArrays).mockRejectedValue(new Error("mdstat"));
    vi.mocked(storage.listZfsPools).mockRejectedValue(new Error("zpool"));
    vi.mocked(backup.listBackupJobs).mockRejectedValue(new Error("backups"));
    vi.mocked(exec.run).mockRejectedValue(new Error("df"));
    await svc.runNotificationCheck();
    const titles = (await svc.getNotifications()).items.map((n) => n.title);
    expect(titles.some((t) => t.startsWith("Resolved:"))).toBe(false);
  });

  it("encodes non-ASCII ntfy titles as RFC 2047 and leaves ASCII alone", () => {
    expect(svc.ntfyHeaderValue("RAID ok")).toBe("RAID ok");
    const enc = svc.ntfyHeaderValue("sda running hot: 60°C");
    expect(enc).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    const b64 = enc.slice("=?UTF-8?B?".length, -2);
    expect(Buffer.from(b64, "base64").toString("utf8")).toBe("sda running hot: 60°C");
  });

  it("markAllRead() resets unreadCount to 0", async () => {
    vi.mocked(storage.listRaidArrays).mockResolvedValue([
      { device: "/dev/md0", level: "raid5", state: "clean", sizeBytes: 0, active: 2, total: 3 },
    ] as never);

    await svc.runNotificationCheck();
    expect((await svc.getNotifications()).unreadCount).toBeGreaterThanOrEqual(1);

    await svc.markAllRead();
    expect((await svc.getNotifications()).unreadCount).toBe(0);
  });
});
