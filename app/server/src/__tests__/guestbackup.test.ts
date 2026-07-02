import { describe, it, expect } from "vitest";
import {
  renderOnCalendar,
  buildVzdumpArgs,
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
  it("builds a snapshot+zstd dump for the vmid to the storage", () => {
    expect(buildVzdumpArgs(cfg({ vmid: 101, storage: "backupvol", keep: 0 }))).toEqual([
      "101",
      "--storage",
      "backupvol",
      "--mode",
      "snapshot",
      "--compress",
      "zstd",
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
