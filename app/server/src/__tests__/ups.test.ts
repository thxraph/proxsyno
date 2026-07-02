import { describe, it, expect } from "vitest";
import {
  parseUpsc,
  parseApcaccess,
  parseApcupsdConf,
  editApcupsdConf,
  evaluateUpsShutdown,
} from "../services/ups.js";
import type { UpsPolicy, UpsStatus } from "../services/ups.js";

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

// Captured `apcaccess status` output (units on values; STATUS token flags).
const APCACCESS = `APC      : 001,036,0879
UPSNAME  : nasups
MODEL    : Back-UPS ES 700G
STATUS   : ONBATT
LINEV    : 0.0 Volts
LOADPCT  : 23.0 Percent
BCHARGE  : 76.0 Percent
TIMELEFT : 12.5 Minutes
`;

describe("parseApcaccess", () => {
  it("parses status flags, units, and converts TIMELEFT minutes to seconds", () => {
    const s = parseApcaccess(APCACCESS);
    expect(s.onBattery).toBe(true);
    expect(s.online).toBe(false);
    expect(s.lowBattery).toBe(false);
    expect(s.batteryPct).toBe(76);
    expect(s.loadPct).toBe(23);
    expect(s.runtimeSec).toBe(750); // 12.5 min * 60
    expect(s.model).toBe("Back-UPS ES 700G");
    expect(s.name).toBe("nasups");
    expect(s.status).toBe("ONBATT");
  });

  it("detects ONLINE and multi-token LOWBATT", () => {
    const online = parseApcaccess("STATUS   : ONLINE\n");
    expect(online.online).toBe(true);
    const low = parseApcaccess("STATUS   : ONBATT LOWBATT\n");
    expect(low.onBattery).toBe(true);
    expect(low.lowBattery).toBe(true);
  });
});

const APCUPSD_CONF = `## apcupsd.conf v1.1 ##
UPSCABLE usb
UPSTYPE usb
#TIMEOUT 60
BATTERYLEVEL 15
MINUTES 5
`;

describe("parseApcupsdConf", () => {
  it("reads uncommented directives and ignores commented ones", () => {
    const c = parseApcupsdConf(APCUPSD_CONF);
    expect(c.batteryLevelPct).toBe(15);
    expect(c.minutes).toBe(5);
    expect(c.timeoutSeconds).toBe(0); // TIMEOUT is commented → default 0
  });

  it("uses compiled-in defaults when directives are absent", () => {
    const c = parseApcupsdConf("UPSCABLE usb\n");
    expect(c).toEqual({ timeoutSeconds: 0, batteryLevelPct: 5, minutes: 3 });
  });
});

describe("editApcupsdConf", () => {
  it("rewrites existing directives in place and round-trips through the parser", () => {
    const next = editApcupsdConf(APCUPSD_CONF, {
      timeoutSeconds: 90,
      batteryLevelPct: 20,
      minutes: 8,
    });
    expect(parseApcupsdConf(next)).toEqual({ timeoutSeconds: 90, batteryLevelPct: 20, minutes: 8 });
    // Existing BATTERYLEVEL line was edited, not duplicated.
    expect(next.match(/^BATTERYLEVEL /gm)?.length).toBe(1);
    // Commented "#TIMEOUT 60" is left intact; a real TIMEOUT is appended.
    expect(next).toContain("#TIMEOUT 60");
    expect(next.match(/^TIMEOUT 90$/m)).toBeTruthy();
  });

  it("does not touch unrelated lines", () => {
    const next = editApcupsdConf(APCUPSD_CONF, { timeoutSeconds: 0, batteryLevelPct: 15, minutes: 5 });
    expect(next).toContain("UPSCABLE usb");
    expect(next).toContain("UPSTYPE usb");
  });
});

describe("evaluateUpsShutdown (NUT enforcement)", () => {
  const ON = (over: Partial<UpsStatus> = {}): UpsStatus => ({
    available: true,
    provider: "nut",
    onBattery: true,
    online: false,
    lowBattery: false,
    ...over,
  });
  const policy = (over: Partial<UpsPolicy> = {}): UpsPolicy => ({
    enabled: true,
    onBatterySeconds: 300,
    minBatteryPct: 20,
    ...over,
  });

  it("does nothing when the policy is disabled", () => {
    const d = evaluateUpsShutdown(ON({ lowBattery: true }), policy({ enabled: false }), 1000, 999_999);
    expect(d.shutdown).toBe(false);
    expect(d.onBatterySince).toBeNull();
  });

  it("ignores apcupsd (it self-enforces) and offline/absent UPS", () => {
    expect(evaluateUpsShutdown(ON({ provider: "apcupsd", lowBattery: true }), policy(), 0, 10).shutdown).toBe(false);
    expect(evaluateUpsShutdown({ available: false }, policy(), 0, 10).shutdown).toBe(false);
    expect(evaluateUpsShutdown(ON({ onBattery: false }), policy(), 0, 10).shutdown).toBe(false);
  });

  it("starts the on-battery clock and does not fire before the time limit", () => {
    const d = evaluateUpsShutdown(ON({ batteryPct: 90 }), policy(), null, 1_000_000);
    expect(d.onBatterySince).toBe(1_000_000);
    expect(d.shutdown).toBe(false);
  });

  it("fires after onBatterySeconds elapsed", () => {
    const since = 1_000_000;
    const d = evaluateUpsShutdown(ON({ batteryPct: 90 }), policy({ onBatterySeconds: 300 }), since, since + 300_000);
    expect(d.shutdown).toBe(true);
    expect(d.reason).toMatch(/on battery/);
  });

  it("fires when battery drops to/below the percentage", () => {
    const d = evaluateUpsShutdown(ON({ batteryPct: 20 }), policy({ minBatteryPct: 20 }), 0, 10);
    expect(d.shutdown).toBe(true);
    expect(d.reason).toMatch(/20%/);
  });

  it("fires immediately on the UPS low-battery flag", () => {
    const d = evaluateUpsShutdown(ON({ batteryPct: 55, lowBattery: true }), policy(), 0, 10);
    expect(d.shutdown).toBe(true);
    expect(d.reason).toMatch(/low battery/);
  });

  it("treats a 0 threshold as opting that trigger out", () => {
    // Time trigger off, percent trigger off, still on battery at 5% → no shutdown.
    const d = evaluateUpsShutdown(ON({ batteryPct: 5 }), policy({ onBatterySeconds: 0, minBatteryPct: 0 }), 0, 999_999_999);
    expect(d.shutdown).toBe(false);
  });
});
