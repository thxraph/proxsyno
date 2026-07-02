import { describe, it, expect } from "vitest";
import { normalizeRrd } from "../services/proxmox.js";

describe("normalizeRrd", () => {
  it("converts cpu fraction to percent and passes rates through", () => {
    const out = normalizeRrd([
      { time: 100, cpu: 0.25, mem: 512, maxmem: 1024, netin: 10, netout: 20, diskread: 1, diskwrite: 2 },
    ]);
    expect(out).toEqual([
      {
        time: 100,
        cpuPct: 25,
        memUsed: 512,
        memTotal: 1024,
        netinBps: 10,
        netoutBps: 20,
        diskread: 1,
        diskwrite: 2,
      },
    ]);
  });

  it("defaults absent/non-finite fields to 0 but keeps the sample", () => {
    const out = normalizeRrd([{ time: 200 }, { time: 300, cpu: Number.NaN, mem: null }]);
    expect(out).toEqual([
      { time: 200, cpuPct: 0, memUsed: 0, memTotal: 0, netinBps: 0, netoutBps: 0, diskread: 0, diskwrite: 0 },
      { time: 300, cpuPct: 0, memUsed: 0, memTotal: 0, netinBps: 0, netoutBps: 0, diskread: 0, diskwrite: 0 },
    ]);
  });

  it("drops rows without a numeric time", () => {
    const out = normalizeRrd([{ cpu: 0.5 }, { time: 400, cpu: 0.5 }, null, undefined]);
    expect(out.map((p) => p.time)).toEqual([400]);
  });

  it("returns [] for non-array input", () => {
    expect(normalizeRrd(undefined)).toEqual([]);
    expect(normalizeRrd({})).toEqual([]);
    expect(normalizeRrd(null)).toEqual([]);
  });
});
