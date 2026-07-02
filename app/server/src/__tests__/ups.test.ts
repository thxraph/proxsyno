import { describe, it, expect } from "vitest";
import { parseUpsc } from "../services/ups.js";

// Captured `upsc ups` output for an APC Back-UPS on mains, battery charging.
const ONLINE = `battery.charge: 100
battery.charge.low: 10
battery.runtime: 3600
battery.type: PbAc
battery.voltage: 27.3
device.mfr: American Power Conversion
device.model: Back-UPS ES 700G
device.type: ups
driver.name: usbhid-ups
input.voltage: 230.0
ups.load: 12
ups.mfr: American Power Conversion
ups.model: Back-UPS ES 700G
ups.status: OL CHRG
`;

// On battery, discharging, battery low.
const ON_BATTERY_LOW = `battery.charge: 18
battery.runtime: 120
ups.load: 45
ups.model: Back-UPS ES 700G
ups.status: OB DISCHRG LB
`;

describe("parseUpsc", () => {
  it("parses an online (on-mains) UPS", () => {
    const s = parseUpsc(ONLINE);
    expect(s.batteryPct).toBe(100);
    expect(s.loadPct).toBe(12);
    expect(s.runtimeSec).toBe(3600);
    expect(s.status).toBe("OL CHRG");
    expect(s.online).toBe(true);
    expect(s.onBattery).toBe(false);
    expect(s.lowBattery).toBe(false);
    expect(s.model).toBe("Back-UPS ES 700G");
  });

  it("parses an on-battery, low-battery UPS", () => {
    const s = parseUpsc(ON_BATTERY_LOW);
    expect(s.batteryPct).toBe(18);
    expect(s.loadPct).toBe(45);
    expect(s.runtimeSec).toBe(120);
    expect(s.online).toBe(false);
    expect(s.onBattery).toBe(true);
    expect(s.lowBattery).toBe(true);
  });

  it("rounds fractional numeric values", () => {
    const s = parseUpsc("battery.charge: 87.6\nups.load: 12.4\nbattery.runtime: 900.9\n");
    expect(s.batteryPct).toBe(88);
    expect(s.loadPct).toBe(12);
    expect(s.runtimeSec).toBe(901);
  });

  it("falls back to device.model when ups.model is absent", () => {
    const s = parseUpsc("device.model: Eaton 5E\nups.status: OL\n");
    expect(s.model).toBe("Eaton 5E");
  });

  it("defaults status flags to false with no ups.status", () => {
    const s = parseUpsc("battery.charge: 50\n");
    expect(s.online).toBe(false);
    expect(s.onBattery).toBe(false);
    expect(s.lowBattery).toBe(false);
    expect(s.status).toBeUndefined();
  });

  it("omits numeric fields for non-numeric or missing values", () => {
    const s = parseUpsc("battery.charge: n/a\nups.status: OL\n");
    expect(s.batteryPct).toBeUndefined();
    expect(s.loadPct).toBeUndefined();
    expect(s.runtimeSec).toBeUndefined();
  });

  it("ignores blank lines and lines without a colon", () => {
    const s = parseUpsc("\ngarbage line\nups.status: OB\n\n");
    expect(s.onBattery).toBe(true);
  });
});
