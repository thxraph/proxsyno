import { describe, it, expect } from "vitest";
import {
  autoEnableFor,
  curvePercent,
  dutyPercent,
  dutyRaw,
  isReliableTemp,
  reportsTemperature,
  targetPercent,
} from "../services/cooling.js";
import type { FanControl } from "../services/cooling.js";

const RAMP = [
  { tempC: 30, percent: 20 },
  { tempC: 50, percent: 50 },
  { tempC: 70, percent: 100 },
];

function control(overrides: Partial<FanControl>): FanControl {
  return {
    pwmId: "nct6776/pwm2",
    mode: "curve",
    percent: 50,
    sensorId: "nct6776/temp2",
    points: RAMP,
    ...overrides,
  };
}

describe("curvePercent", () => {
  it("is flat below the first point", () => {
    expect(curvePercent(RAMP, 10)).toBe(20);
    expect(curvePercent(RAMP, 30)).toBe(20);
  });

  it("is flat above the last point", () => {
    expect(curvePercent(RAMP, 70)).toBe(100);
    expect(curvePercent(RAMP, 95)).toBe(100);
  });

  it("interpolates linearly between points", () => {
    expect(curvePercent(RAMP, 40)).toBe(35);
    expect(curvePercent(RAMP, 60)).toBe(75);
  });

  it("sorts unordered points before interpolating", () => {
    expect(curvePercent([...RAMP].reverse(), 40)).toBe(35);
  });

  it("runs the fan full speed when the curve is empty", () => {
    expect(curvePercent([], 40)).toBe(100);
  });

  it("runs the fan full speed when a point is not a number", () => {
    expect(curvePercent([{ tempC: 30, percent: Number.NaN }, { tempC: 70, percent: 100 }], 40)).toBe(100);
  });

  it("takes the later point when two share a temperature", () => {
    const points = [
      { tempC: 30, percent: 20 },
      { tempC: 50, percent: 40 },
      { tempC: 50, percent: 90 },
      { tempC: 60, percent: 100 },
    ];
    expect(curvePercent(points, 50)).toBe(90);
  });
});

describe("isReliableTemp", () => {
  it("trusts an ordinary board sensor", () => {
    expect(isReliableTemp("nct6776", true, 45)).toBe(true);
    expect(isReliableTemp("it8772", false, 38)).toBe(true);
  });

  it("rejects pre-Zen k10temp, which reports Tctl and not a temperature", () => {
    expect(isReliableTemp("k10temp", false, 45)).toBe(false);
    expect(reportsTemperature("k10temp", false)).toBe(false);
  });

  it("trusts a labelled k10temp sensor (Zen reports Tdie/Tccd)", () => {
    expect(isReliableTemp("k10temp", true, 45)).toBe(true);
    expect(reportsTemperature("k10temp", true)).toBe(true);
  });

  it("rejects a reading colder than anything powered can be", () => {
    expect(isReliableTemp("radeon", false, 9)).toBe(false);
    // ...but a cold reading never blocks it as a curve source (it would flap).
    expect(reportsTemperature("radeon", false)).toBe(true);
    expect(isReliableTemp("nct6776", true, 14.9)).toBe(false);
    expect(isReliableTemp("nct6776", true, 15)).toBe(true);
  });
});

describe("duty scale", () => {
  it("converts against hwmon's usual 0-255 scale", () => {
    expect(dutyPercent(255, 255)).toBe(100);
    expect(dutyPercent(128, 255)).toBe(50);
    expect(dutyRaw(100, 255)).toBe(255);
    expect(dutyRaw(50, 255)).toBe(128);
  });

  it("converts against a 0-100 scale (nouveau) without overshooting it", () => {
    expect(dutyPercent(100, 100)).toBe(100);
    expect(dutyPercent(30, 100)).toBe(30);
    expect(dutyRaw(100, 100)).toBe(100);
    expect(dutyRaw(30, 100)).toBe(30);
  });

  it("never writes past the chip's full scale", () => {
    expect(dutyRaw(140, 100)).toBe(100);
    expect(dutyRaw(-20, 255)).toBe(0);
  });
});

describe("targetPercent", () => {
  it("releases the channel in auto mode", () => {
    expect(targetPercent(control({ mode: "auto" }), 45, 90)).toBeNull();
  });

  it("holds a fixed duty in manual mode, ignoring the sensor", () => {
    expect(targetPercent(control({ mode: "manual", percent: 65 }), 95, 90)).toBe(65);
  });

  it("clamps an out-of-range manual duty", () => {
    expect(targetPercent(control({ mode: "manual", percent: 140 }), 40, 90)).toBe(100);
    expect(targetPercent(control({ mode: "manual", percent: -5 }), 40, 90)).toBe(0);
  });

  it("falls back to full speed when a stored duty is not a number", () => {
    expect(targetPercent(control({ mode: "manual", percent: Number.NaN }), 40, 90)).toBe(100);
  });

  it("follows the curve in curve mode", () => {
    expect(targetPercent(control({}), 40, 90)).toBe(35);
  });

  it("forces full speed at or above the critical temperature", () => {
    expect(targetPercent(control({ points: [{ tempC: 20, percent: 10 }] }), 90, 90)).toBe(100);
    expect(targetPercent(control({ points: [{ tempC: 20, percent: 10 }] }), 91, 90)).toBe(100);
  });

  it("releases the channel when the curve's sensor has disappeared", () => {
    expect(targetPercent(control({}), undefined, 90)).toBeNull();
  });

  it("still follows the curve when the chip reports no critical temperature", () => {
    expect(targetPercent(control({}), 60, undefined)).toBe(75);
  });
});

describe("autoEnableFor", () => {
  it("uses Smart Fan IV (5) on the nct6775 family, 2 elsewhere", () => {
    expect(autoEnableFor("nct6776")).toBe("5");
    expect(autoEnableFor("nct6798")).toBe("5");
    expect(autoEnableFor("it8728")).toBe("2");
    expect(autoEnableFor("nct6683")).toBe("2");
    expect(autoEnableFor("amdgpu")).toBe("2");
  });
});
