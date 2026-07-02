import { describe, it, expect } from "vitest";
import { renderOnCalendar, parseRsyncBytes, type BackupSchedule } from "../services/backup.js";

const sched = (over: Partial<BackupSchedule>): BackupSchedule => ({
  frequency: "disabled",
  weekday: 0,
  day: 1,
  hour: 2,
  minute: 0,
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

describe("parseRsyncBytes", () => {
  it("parses the transferred size, stripping thousands separators", () => {
    const out = "Number of files: 3\nTotal transferred file size: 1,234,567 bytes\n";
    expect(parseRsyncBytes(out)).toBe(1234567);
  });

  it("returns undefined when the line is absent", () => {
    expect(parseRsyncBytes("sent 100 bytes")).toBeUndefined();
  });
});
