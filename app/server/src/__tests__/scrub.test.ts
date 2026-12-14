import { describe, it, expect } from "vitest";
import { renderOnCalendar, parseProgress, parseTimerStates, parseCronCheckarray } from "../services/scrub.js";
import type { ScrubSchedule } from "../services/scrub.js";

function schedule(overrides: Partial<ScrubSchedule>): ScrubSchedule {
  return { frequency: "disabled", weekday: 0, day: 1, hour: 2, minute: 0, ...overrides };
}

describe("renderOnCalendar", () => {
  it("renders a weekly schedule on Sunday", () => {
    expect(renderOnCalendar(schedule({ frequency: "weekly", weekday: 0, hour: 2, minute: 0 }))).toBe(
      "Sun *-*-* 02:00:00",
    );
  });

  it("renders a weekly schedule on Wednesday", () => {
    expect(renderOnCalendar(schedule({ frequency: "weekly", weekday: 3, hour: 23, minute: 5 }))).toBe(
      "Wed *-*-* 23:05:00",
    );
  });

  it("renders a monthly schedule", () => {
    expect(renderOnCalendar(schedule({ frequency: "monthly", day: 8, hour: 3, minute: 30 }))).toBe(
      "*-*-08 03:30:00",
    );
  });

  it("returns null when disabled", () => {
    expect(renderOnCalendar(schedule({ frequency: "disabled" }))).toBeNull();
  });

  it("zero-pads hour and minute", () => {
    expect(renderOnCalendar(schedule({ frequency: "weekly", weekday: 0, hour: 1, minute: 1 }))).toBe(
      "Sun *-*-* 01:01:00",
    );
  });
});

describe("parseProgress", () => {
  it("computes a percentage rounded to one decimal", () => {
    expect(parseProgress("12345 / 67890")).toBeCloseTo(18.2, 1);
  });

  it("returns 0 at the start", () => {
    expect(parseProgress("0 / 100")).toBe(0);
  });

  it("returns 100 when complete", () => {
    expect(parseProgress("100 / 100")).toBe(100);
  });

  it("returns undefined for 'none'", () => {
    expect(parseProgress("none")).toBeUndefined();
  });

  it("returns undefined for undefined input", () => {
    expect(parseProgress(undefined)).toBeUndefined();
  });

  it("returns undefined instead of dividing by zero", () => {
    expect(parseProgress("5 / 0")).toBeUndefined();
  });

  it("returns undefined for garbage", () => {
    expect(parseProgress("garbage")).toBeUndefined();
  });
});

describe("parseTimerStates", () => {
  it("reports enabled/active mdcheck timers and skips missing ones", () => {
    const out = `Id=mdcheck_start.timer
LoadState=loaded
ActiveState=active
UnitFileState=enabled

Id=mdcheck_continue.timer
LoadState=not-found
ActiveState=inactive
UnitFileState=
`;
    expect(parseTimerStates(out)).toEqual(["mdcheck_start.timer"]);
  });

  it("reports nothing when both are disabled and inactive", () => {
    const out = `Id=mdcheck_start.timer
LoadState=loaded
ActiveState=inactive
UnitFileState=disabled

Id=mdcheck_continue.timer
LoadState=loaded
ActiveState=inactive
UnitFileState=disabled
`;
    expect(parseTimerStates(out)).toEqual([]);
  });

  it("ignores units other than the fixed mdcheck timers", () => {
    expect(parseTimerStates("Id=other.timer\nLoadState=loaded\nActiveState=active\nUnitFileState=enabled\n")).toEqual([]);
  });
});

describe("parseCronCheckarray", () => {
  it("detects Debian's checkarray cron line", () => {
    const cron = `# cron.d/mdadm
57 0 * * 0 root if [ -x /usr/share/mdadm/checkarray ] && [ $(date +\\%d) -le 7 ]; then /usr/share/mdadm/checkarray --cron --all --idle --quiet; fi
`;
    expect(parseCronCheckarray(cron)).toBe(true);
  });

  it("ignores a commented-out line", () => {
    expect(parseCronCheckarray("#57 0 * * 0 root /usr/share/mdadm/checkarray --cron --all\n")).toBe(false);
  });
});
