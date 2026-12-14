import { describe, it, expect } from "vitest";
import {
  parseUpsc,
  parseApcaccess,
  parseApcupsdConf,
  editApcupsdConf,
  evaluateUpsShutdown,
} from "../services/ups.js";
import type { ApcupsdConfig, UpsPolicy, UpsStatus } from "../services/ups.js";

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
DEVICE
#UPSNAME
NETSERVER on
NISIP 127.0.0.1
NISPORT 3551
#TIMEOUT 60
BATTERYLEVEL 15
MINUTES 5
`;

// Full config factory so each test only states what it varies.
const cfg = (over: Partial<ApcupsdConfig> = {}): ApcupsdConfig => ({
  upsName: "",
  connectionType: "usb",
  cable: "usb",
  device: "",
  netServer: true,
  nisIp: "0.0.0.0",
  nisPort: 3551,
  timeoutSeconds: 0,
  batteryLevelPct: 5,
  minutes: 3,
  ...over,
});

describe("parseApcupsdConf", () => {
  it("reads connection, server, and threshold directives; ignores commented ones", () => {
    const c = parseApcupsdConf(APCUPSD_CONF);
    expect(c.connectionType).toBe("usb");
    expect(c.cable).toBe("usb");
    expect(c.device).toBe(""); // bare DEVICE line → empty
    expect(c.upsName).toBe(""); // UPSNAME commented → empty
    expect(c.netServer).toBe(true);
    expect(c.nisIp).toBe("127.0.0.1");
    expect(c.nisPort).toBe(3551);
    expect(c.batteryLevelPct).toBe(15);
    expect(c.minutes).toBe(5);
    expect(c.timeoutSeconds).toBe(0); // TIMEOUT is commented → default 0
  });

  it("uses compiled-in defaults when directives are absent", () => {
    expect(parseApcupsdConf("UPSCABLE usb\n")).toEqual(cfg());
  });

  it("recognizes net/snmp UPSTYPE and its device address", () => {
    const net = parseApcupsdConf("UPSTYPE net\nDEVICE 10.0.0.5:3551\n");
    expect(net.connectionType).toBe("net");
    expect(net.device).toBe("10.0.0.5:3551");
    const snmp = parseApcupsdConf("UPSTYPE snmp\nDEVICE 10.0.0.5:161:APC:private\n");
    expect(snmp.connectionType).toBe("snmp");
    expect(snmp.device).toBe("10.0.0.5:161:APC:private");
  });

  it("falls back to usb for an unknown UPSTYPE", () => {
    expect(parseApcupsdConf("UPSTYPE dumb\n").connectionType).toBe("usb");
  });

  it("reads NETSERVER off", () => {
    expect(parseApcupsdConf("NETSERVER off\n").netServer).toBe(false);
  });
});

describe("editApcupsdConf", () => {
  it("rewrites existing directives in place and round-trips through the parser", () => {
    const next = editApcupsdConf(APCUPSD_CONF, cfg({ timeoutSeconds: 90, batteryLevelPct: 20, minutes: 8 }));
    expect(parseApcupsdConf(next)).toEqual(cfg({ timeoutSeconds: 90, batteryLevelPct: 20, minutes: 8 }));
    // Existing BATTERYLEVEL line was edited, not duplicated.
    expect(next.match(/^BATTERYLEVEL /gm)?.length).toBe(1);
    // Commented "#TIMEOUT 60" is left intact; a real TIMEOUT is appended.
    expect(next).toContain("#TIMEOUT 60");
    expect(next.match(/^TIMEOUT 90$/m)).toBeTruthy();
  });

  it("switches to a network connection and round-trips", () => {
    const next = editApcupsdConf(APCUPSD_CONF, cfg({
      connectionType: "net",
      cable: "ether",
      device: "10.0.0.5:3551",
      upsName: "nasups",
    }));
    const parsed = parseApcupsdConf(next);
    expect(parsed.connectionType).toBe("net");
    expect(parsed.cable).toBe("ether");
    expect(parsed.device).toBe("10.0.0.5:3551");
    expect(parsed.upsName).toBe("nasups");
    // UPSTYPE/UPSCABLE/DEVICE rewritten in place, not duplicated.
    expect(next.match(/^UPSTYPE /gm)?.length).toBe(1);
    expect(next.match(/^DEVICE /gm)?.length).toBe(1);
    // UPSNAME was commented; a real one is appended.
    expect(next.match(/^UPSNAME nasups$/m)).toBeTruthy();
  });

  it("writes a bare DEVICE line for USB and toggles NETSERVER", () => {
    const next = editApcupsdConf(APCUPSD_CONF, cfg({ device: "", netServer: false }));
    expect(next.match(/^DEVICE$/m)).toBeTruthy();
    expect(next.match(/^NETSERVER off$/m)).toBeTruthy();
  });

  it("keeps the line after a bare DEVICE across repeated saves", () => {
    const text = "UPSTYPE usb\nDEVICE\nLOCKFILE /var/lock\n";
    const once = editApcupsdConf(text, cfg({ connectionType: "usb", device: "" }));
    const twice = editApcupsdConf(once, cfg({ connectionType: "usb", device: "" }));
    expect(twice).toMatch(/^DEVICE\nLOCKFILE \/var\/lock$/m);
    expect(twice.match(/^DEVICE$/gm)?.length).toBe(1);
  });

  it("removing UPSNAME does not swallow the following line", () => {
    const next = editApcupsdConf("UPSNAME\nLOCKFILE /var/lock\n", cfg({ upsName: "" }));
    expect(next).toContain("LOCKFILE /var/lock");
  });

  it("removes an active UPSNAME when cleared to empty", () => {
    const withName = "UPSNAME oldname\nUPSCABLE usb\n";
    const next = editApcupsdConf(withName, cfg({ upsName: "" }));
    expect(next).not.toMatch(/^UPSNAME/m);
  });

  it("does not touch unrelated lines", () => {
    const next = editApcupsdConf(APCUPSD_CONF, cfg({ batteryLevelPct: 15, minutes: 5 }));
    expect(next).toContain("## apcupsd.conf v1.1 ##");
  });
});

describe("evaluateUpsShutdown (NUT enforcement)", () => {
  const CONFIRM = 30_000; // debounce window used in these tests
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
  const fresh = { onBatterySince: null, criticalSince: null };

  it("does nothing when the policy is disabled", () => {
    const d = evaluateUpsShutdown(ON({ lowBattery: true }), policy({ enabled: false }), { onBatterySince: 1000, criticalSince: 1000 }, 999_999, CONFIRM);
    expect(d.shutdown).toBe(false);
    expect(d.onBatterySince).toBeNull();
    expect(d.criticalSince).toBeNull();
  });

  it("ignores apcupsd (it self-enforces) and offline/absent UPS", () => {
    expect(evaluateUpsShutdown(ON({ provider: "apcupsd", lowBattery: true }), policy(), fresh, 10, CONFIRM).shutdown).toBe(false);
    expect(evaluateUpsShutdown({ available: false }, policy(), fresh, 10, CONFIRM).shutdown).toBe(false);
    expect(evaluateUpsShutdown(ON({ onBattery: false }), policy(), fresh, 10, CONFIRM).shutdown).toBe(false);
  });

  it("starts the on-battery clock and does not fire before the time limit", () => {
    const d = evaluateUpsShutdown(ON({ batteryPct: 90 }), policy(), fresh, 1_000_000, CONFIRM);
    expect(d.onBatterySince).toBe(1_000_000);
    expect(d.shutdown).toBe(false);
  });

  it("fires after onBatterySeconds elapsed (time trigger is sustained)", () => {
    const since = 1_000_000;
    const d = evaluateUpsShutdown(ON({ batteryPct: 90 }), policy({ onBatterySeconds: 300 }), { onBatterySince: since, criticalSince: null }, since + 300_000, CONFIRM);
    expect(d.shutdown).toBe(true);
    expect(d.reason).toMatch(/on battery/);
  });

  it("does NOT fire on the FIRST critical (low-pct) reading — debounced", () => {
    // First tick sees battery ≤ threshold: record criticalSince, don't fire yet.
    const d = evaluateUpsShutdown(ON({ batteryPct: 20 }), policy({ minBatteryPct: 20 }), fresh, 1_000_000, CONFIRM);
    expect(d.shutdown).toBe(false);
    expect(d.criticalSince).toBe(1_000_000);
  });

  it("fires once the low-pct condition has held for the confirm window", () => {
    const t0 = 1_000_000;
    const d = evaluateUpsShutdown(ON({ batteryPct: 20 }), policy({ minBatteryPct: 20 }), { onBatterySince: t0, criticalSince: t0 }, t0 + CONFIRM, CONFIRM);
    expect(d.shutdown).toBe(true);
    expect(d.reason).toMatch(/20%/);
  });

  it("does NOT fire on the FIRST low-battery (LB) reading — debounced", () => {
    const d = evaluateUpsShutdown(ON({ batteryPct: 55, lowBattery: true }), policy(), fresh, 1_000_000, CONFIRM);
    expect(d.shutdown).toBe(false);
    expect(d.criticalSince).toBe(1_000_000);
  });

  it("fires once the LB flag has held for the confirm window", () => {
    const t0 = 1_000_000;
    const d = evaluateUpsShutdown(ON({ batteryPct: 55, lowBattery: true }), policy(), { onBatterySince: t0, criticalSince: t0 }, t0 + CONFIRM, CONFIRM);
    expect(d.shutdown).toBe(true);
    expect(d.reason).toMatch(/low battery/);
  });

  it("resets the critical clock when a transient reading clears (self-test blip)", () => {
    const t0 = 1_000_000;
    // Tick 1: LB asserted → criticalSince set, no fire.
    const d1 = evaluateUpsShutdown(ON({ lowBattery: true }), policy(), { onBatterySince: t0, criticalSince: null }, t0, CONFIRM);
    expect(d1.criticalSince).toBe(t0);
    expect(d1.shutdown).toBe(false);
    // Tick 2 (still on battery but LB cleared): criticalSince resets to null.
    const d2 = evaluateUpsShutdown(ON({ lowBattery: false, batteryPct: 90 }), policy(), d1, t0 + 20_000, CONFIRM);
    expect(d2.criticalSince).toBeNull();
    expect(d2.shutdown).toBe(false);
    // Tick 3: LB re-asserts → clock restarts from now, still no immediate fire.
    const d3 = evaluateUpsShutdown(ON({ lowBattery: true }), policy(), d2, t0 + 40_000, CONFIRM);
    expect(d3.criticalSince).toBe(t0 + 40_000);
    expect(d3.shutdown).toBe(false);
  });

  it("treats a 0 threshold as opting that trigger out", () => {
    // Time trigger off, percent trigger off, still on battery at 5% → no shutdown.
    const d = evaluateUpsShutdown(ON({ batteryPct: 5 }), policy({ onBatterySeconds: 0, minBatteryPct: 0 }), { onBatterySince: 0, criticalSince: 0 }, 999_999_999, CONFIRM);
    expect(d.shutdown).toBe(false);
  });
});
