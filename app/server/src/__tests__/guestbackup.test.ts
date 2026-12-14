import { describe, it, expect } from "vitest";
import {
  renderOnCalendar,
  buildVzdumpArgs,
  vzdumpFailureMessage,
  type GuestBackupSchedule,
  type GuestBackupJobConfig,
} from "../services/guestbackup.js";

const sched = (over: Partial<GuestBackupSchedule>): GuestBackupSchedule => ({
  frequency: "disabled",
  weekday: 0,
  day: 1,
  hour: 2,
  minute: 0,
  ...over,
});

const cfg = (over: Partial<GuestBackupJobConfig>): GuestBackupJobConfig => ({
  name: "nightly",
  vmid: 100,
  storage: "local",
  keep: 3,
  schedule: sched({}),
  ...over,
});

describe("renderOnCalendar", () => {
  it("returns null when disabled", () => {
    expect(renderOnCalendar(sched({ frequency: "disabled" }))).toBeNull();
  });

  it("renders daily at the given time", () => {
    expect(renderOnCalendar(sched({ frequency: "daily", hour: 3, minute: 30 }))).toBe(
      "*-*-* 03:30:00",
    );
  });

  it("renders weekly with the weekday name", () => {
    expect(renderOnCalendar(sched({ frequency: "weekly", weekday: 1, hour: 2, minute: 0 }))).toBe(
      "Mon *-*-* 02:00:00",
    );
  });

  it("renders monthly with a zero-padded day", () => {
    expect(renderOnCalendar(sched({ frequency: "monthly", day: 5, hour: 1, minute: 5 }))).toBe(
      "*-*-05 01:05:00",
    );
  });
});

describe("buildVzdumpArgs", () => {
  it("builds a snapshot+zstd dump that keeps all backups when keep is 0", () => {
    expect(buildVzdumpArgs(cfg({ vmid: 101, storage: "backupvol", keep: 0 }))).toEqual([
      "101",
      "--storage",
      "backupvol",
      "--mode",
      "snapshot",
      "--compress",
      "zstd",
      "--prune-backups",
      "keep-all=1",
    ]);
  });

  it("appends prune-backups keep-last when a retention count is set", () => {
    expect(buildVzdumpArgs(cfg({ vmid: 100, storage: "local", keep: 5 }))).toEqual([
      "100",
      "--storage",
      "local",
      "--mode",
      "snapshot",
      "--compress",
      "zstd",
      "--prune-backups",
      "keep-last=5",
    ]);
  });
});

describe("vzdumpFailureMessage", () => {
  it("prefers the ERROR line over leading INFO lines", () => {
    const stderr = "INFO: starting new backup job\nINFO: Starting Backup of VM 100\nERROR: Backup of VM 100 failed - no space\nINFO: Failed at x";
    expect(vzdumpFailureMessage(stderr, "", 1)).toBe("ERROR: Backup of VM 100 failed - no space");
  });

  it("falls back to the last non-empty line, then the exit code", () => {
    expect(vzdumpFailureMessage("INFO: starting new backup job\nsomething broke\n\n", "", 2)).toBe("something broke");
    expect(vzdumpFailureMessage("", "", 2)).toBe("vzdump exited 2");
  });
});
