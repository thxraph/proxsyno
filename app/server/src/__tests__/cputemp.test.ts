import { describe, it, expect } from "vitest";
import { scoreCpuSensor } from "../services/system.js";

/** The sensor the status bar shows is the highest-scoring one on the host. */
function pick(sensors: [label: string, chip: string][]): string {
  return sensors
    .map(([label, chip]) => ({ label, score: scoreCpuSensor(label, chip) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)[0]!.label;
}

describe("scoreCpuSensor", () => {
  it("prefers the package reading over everything else", () => {
    expect(scoreCpuSensor("Package id 0", "coretemp")).toBeGreaterThan(
      scoreCpuSensor("Core 0", "coretemp"),
    );
    expect(scoreCpuSensor("Tdie", "k10temp")).toBeGreaterThan(scoreCpuSensor("Tctl", "k10temp"));
  });

  it("ranks Tctl above a single CCD, which runs hotter than the package", () => {
    expect(scoreCpuSensor("Tctl", "k10temp")).toBeGreaterThan(scoreCpuSensor("Tccd1", "k10temp"));
  });

  it("takes a Super-I/O CPU header over a bare unlabelled k10temp", () => {
    expect(scoreCpuSensor("CPUTIN", "nct6776")).toBeGreaterThan(scoreCpuSensor("", "k10temp"));
  });

  it("ignores sensors that aren't the CPU's", () => {
    expect(scoreCpuSensor("SYSTIN", "nct6776")).toBe(0);
    expect(scoreCpuSensor("Composite", "nvme")).toBe(0);
    expect(scoreCpuSensor("", "nouveau")).toBe(0);
  });

  // A Ryzen 3600 on an X470 board: Tccd1 reads ~5 °C above Tctl, and CPUTIN is
  // the socket thermistor ~20 °C below the die. Tctl is the CPU temperature.
  it("picks Tctl on a Zen box that also exposes Tccd1 and CPUTIN", () => {
    expect(
      pick([
        ["Composite", "nvme"],
        ["Tctl", "k10temp"],
        ["Tccd1", "k10temp"],
        ["SYSTIN", "nct6795"],
        ["CPUTIN", "nct6795"],
      ]),
    ).toBe("Tctl");
  });

  // Pre-Zen k10temp reports a non-physical offset, so the board header wins.
  it("picks CPUTIN on an older AMD box whose k10temp is unlabelled", () => {
    expect(
      pick([
        ["", "k10temp"],
        ["SYSTIN", "nct6776"],
        ["CPUTIN", "nct6776"],
      ]),
    ).toBe("CPUTIN");
  });
});
