import { describe, it, expect, vi } from "vitest";
import { getSmart } from "../services/storage.js";
import {
  gatherReportData,
  renderReport,
  renderReportOnCalendar,
  DEFAULT_REPORT_CONFIG,
  type ReportData,
  type ReportConfig,
} from "../services/report.js";

vi.mock("../services/storage.js", () => ({
  listRaidArrays: vi.fn(async () => []),
  listBlockDevices: vi.fn(async () => [
    { name: "sda", type: "disk", sizeBytes: 0 },
    { name: "sdb", type: "disk", sizeBytes: 0 },
  ]),
  getSmart: vi.fn(),
}));
vi.mock("../services/backup.js", () => ({ listBackupJobs: vi.fn(async () => []) }));
vi.mock("../services/notifications.js", () => ({
  getSettings: vi.fn(async () => ({})),
  gatherAlerts: vi.fn(async () => []),
  readDiskUsage: vi.fn(async () => []),
  dispatchReport: vi.fn(),
}));

const cfg = (over: Partial<ReportConfig>): ReportConfig => ({
  ...DEFAULT_REPORT_CONFIG,
  enabled: true,
  ...over,
});

describe("renderReportOnCalendar", () => {
  it("returns null when disabled", () => {
    expect(renderReportOnCalendar(cfg({ enabled: false }))).toBeNull();
  });

  it("renders weekly with the weekday name and padded time", () => {
    expect(
      renderReportOnCalendar(cfg({ frequency: "weekly", weekday: 1, hour: 8, minute: 5 })),
    ).toBe("Mon *-*-* 08:05:00");
  });

  it("renders monthly with a zero-padded day", () => {
    expect(
      renderReportOnCalendar(cfg({ frequency: "monthly", day: 3, hour: 23, minute: 0 })),
    ).toBe("*-*-03 23:00:00");
  });
});

const healthy: ReportData = {
  generatedMs: Date.UTC(2026, 0, 2, 8, 0, 0),
  hostname: "nas",
  raid: [{ device: "/dev/md0", level: "raid5", state: "clean", active: 3, total: 3 }],
  disks: [{ name: "sda", healthy: true, temperatureC: 31 }],
  filesystems: [{ mount: "/mnt/data", source: "/dev/md0", pct: 42 }],
  backups: [{ name: "nightly", ok: true, whenMs: 1, message: "Completed" }],
  issues: [],
};

describe("renderReport", () => {
  it("subject reports all-healthy when there are no issues", () => {
    const r = renderReport(healthy);
    expect(r.subject).toBe("proxsyno health report — nas — all healthy");
  });

  it("subject counts issues (singular/plural)", () => {
    const one = renderReport({
      ...healthy,
      issues: [{ severity: "critical", source: "RAID", title: "md0 degraded" }],
    });
    expect(one.subject).toBe("proxsyno health report — nas — 1 issue");

    const two = renderReport({
      ...healthy,
      issues: [
        { severity: "critical", source: "RAID", title: "md0 degraded" },
        { severity: "warning", source: "SMART", title: "sda hot" },
      ],
    });
    expect(two.subject).toContain("2 issues");
  });

  it("text includes each health section with its data", () => {
    const { text } = renderReport(healthy);
    expect(text).toContain("Generated: 2026-01-02 08:00 UTC");
    expect(text).toContain("/dev/md0 (raid5) clean — 3/3 members");
    expect(text).toContain("sda: healthy 31°C");
    expect(text).toContain("/mnt/data (/dev/md0): 42%");
    expect(text).toContain("nightly: OK");
  });

  it("marks failing disks and never-run backups", () => {
    const { text } = renderReport({
      ...healthy,
      disks: [{ name: "sdb", healthy: false }],
      backups: [{ name: "weekly" }],
    });
    expect(text).toContain("sdb: FAILING");
    expect(text).toContain("weekly: never run");
  });

  it("shows unassessed SMART health as unknown, not failing", () => {
    const { text } = renderReport({ ...healthy, disks: [{ name: "zd0", healthy: null }] });
    expect(text).toContain("zd0: unknown");
    expect(text).not.toContain("FAILING");
  });

  it("html escapes user-derived values", () => {
    const { html } = renderReport({
      ...healthy,
      filesystems: [{ mount: "/mnt/<x>", source: "/dev/md0", pct: 10 }],
    });
    expect(html).toContain("/mnt/&lt;x&gt;");
    expect(html).not.toContain("/mnt/<x>");
  });
});

describe("gatherReportData", () => {
  it("isolates a per-disk SMART failure: that disk is unreadable, the others still report", async () => {
    vi.mocked(getSmart).mockImplementation(async (name: string) => {
      if (name === "sda") throw new Error("smartctl could not open /dev/sda");
      return { device: "/dev/sdb", healthy: true, temperatureC: 30 };
    });
    const d = await gatherReportData();
    expect(d.disks).toEqual([
      { name: "sda", healthy: null, unreadable: true },
      { name: "sdb", healthy: true, temperatureC: 30 },
    ]);
    expect(renderReport(d).text).toContain("sda: UNREADABLE");
  });
});
