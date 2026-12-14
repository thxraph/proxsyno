import { describe, it, expect, vi } from "vitest";
import { parseSmart, getSmart } from "../services/storage.js";
import { run } from "../util/exec.js";

vi.mock("../util/exec.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../util/exec.js")>()),
  run: vi.fn(),
}));

describe("parseSmart", () => {
  it("reads temp and power-on-hours from RAW_VALUE (last column), not the FLAG column", () => {
    // Regression: ATA rows are ID# NAME FLAG VALUE WORST THRESH TYPE UPDATED
    // WHEN_FAILED RAW_VALUE. The value must come from the LAST column.
    const stdout = [
      "SMART overall-health self-assessment test result: PASSED",
      "  9 Power_On_Hours          0x0032   034   034   000    Old_age   Always       -       48613",
      "194 Temperature_Celsius     0x0022   119   097   000    Old_age   Always       -       31",
    ].join("\n");

    const info = parseSmart(stdout, "/dev/sda");
    expect(info.healthy).toBe(true);
    expect(info.temperatureC).toBe(31); // NOT 22 (from the 0x0022 flag)
    expect(info.powerOnHours).toBe(48613); // NOT 32 (from the 0x0032 flag)
  });

  it("reads power-on hours from Seagate's Power_On_Hours_and_Msec", () => {
    const stdout = [
      "SMART overall-health self-assessment test result: PASSED",
      "  9 Power_On_Hours_and_Msec 0x0032   007   007   000    Old_age   Always       -       81538h+36m+42.550s",
    ].join("\n");
    expect(parseSmart(stdout, "/dev/sda").powerOnHours).toBe(81538);
  });

  it("reads reallocated sectors from RAW_VALUE (attribute 5)", () => {
    const stdout = [
      "SMART overall-health self-assessment test result: PASSED",
      "  5 Reallocated_Sector_Ct   0x0033   100   100   036    Pre-fail  Always       -       8",
    ].join("\n");
    const info = parseSmart(stdout, "/dev/sda");
    expect(info.reallocatedSectors).toBe(8); // NOT 33 (from the 0x0033 flag)
  });

  it("marks unhealthy when the overall result is FAILED!", () => {
    const stdout = "SMART overall-health self-assessment test result: FAILED!";
    const info = parseSmart(stdout, "/dev/sdb");
    expect(info.healthy).toBe(false);
  });

  it("parses the leading integer of a RAW_VALUE with a Min/Max suffix", () => {
    const stdout = [
      "SMART overall-health self-assessment test result: PASSED",
      "194 Temperature_Celsius     0x0022   119   097   000    Old_age   Always       -       35 (Min/Max 20/45)",
    ].join("\n");
    const info = parseSmart(stdout, "/dev/sdc");
    expect(info.temperatureC).toBe(35);
  });

  it("falls back to 'Current Drive Temperature' (SCSI)", () => {
    const stdout = [
      "SMART overall-health self-assessment test result: PASSED",
      "Current Drive Temperature:     34 C",
    ].join("\n");
    const info = parseSmart(stdout, "/dev/sdd");
    expect(info.temperatureC).toBe(34);
  });

  it("falls back to 'Temperature: N Celsius' (NVMe)", () => {
    const stdout = [
      "SMART overall-health self-assessment test result: PASSED",
      "Temperature:                        40 Celsius",
    ].join("\n");
    const info = parseSmart(stdout, "/dev/nvme0");
    expect(info.temperatureC).toBe(40);
  });

  it("returns unknown health with undefined metrics on empty/garbage input", () => {
    for (const stdout of ["", "   \n  ", "not smart output at all"]) {
      const info = parseSmart(stdout, "/dev/sde");
      expect(info.healthy).toBeNull();
      expect(info.temperatureC).toBeUndefined();
      expect(info.powerOnHours).toBeUndefined();
    }
  });

  it("reads the SCSI/SAS 'SMART Health Status' line", () => {
    expect(parseSmart("SMART Health Status: OK", "/dev/sdf").healthy).toBe(true);
    expect(parseSmart("SMART Health Status: FAILURE PREDICTION THRESHOLD EXCEEDED", "/dev/sdf").healthy).toBe(false);
  });

  it("passes the device string through unchanged", () => {
    const info = parseSmart("", "/dev/whatever0");
    expect(info.device).toBe("/dev/whatever0");
  });

  it("reports failing health when smartctl sets exit bit 3, whatever the text says", () => {
    const stdout = "SMART overall-health self-assessment test result: PASSED";
    expect(parseSmart(stdout, "/dev/sda", 8).healthy).toBe(false);
    expect(parseSmart(stdout, "/dev/sda", 4).healthy).toBe(true);
  });
});

describe("getSmart", () => {
  it("throws (unreadable) when smartctl could not open the device (exit bit 1)", async () => {
    vi.mocked(run).mockResolvedValue({
      stdout: "smartctl 7.3 2022-02-28\nSmartctl open device: /dev/sdz failed: No such device\n",
      stderr: "",
      code: 2,
    });
    await expect(getSmart("sdz")).rejects.toThrow(/could not read/);
  });
});
