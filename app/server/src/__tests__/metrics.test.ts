import { describe, it, expect } from "vitest";
import { trimOld, downsample, type MetricsPoint } from "../services/metrics.js";

const pt = (t: number, cpu = 0): MetricsPoint => ({ t, cpu, memPct: cpu, rxBps: cpu, txBps: cpu });

describe("trimOld", () => {
  const now = 1_000_000_000_000;

  it("drops points older than the retention window", () => {
    const points = [pt(now - 5000), pt(now - 3000), pt(now - 1000)];
    const out = trimOld(points, now, 2000);
    expect(out.map((p) => p.t)).toEqual([now - 1000]);
  });

  it("keeps points exactly on the cutoff", () => {
    const out = trimOld([pt(now - 2000), pt(now - 2001)], now, 2000);
    expect(out.map((p) => p.t)).toEqual([now - 2000]);
  });

  it("hard-caps length to the most recent N after age filtering", () => {
    // Chronological order (oldest first), as the real ring is built via push().
    const points = Array.from({ length: 10 }, (_, i) => pt(now - (9 - i)));
    const out = trimOld(points, now, 1_000_000, 3);
    expect(out).toHaveLength(3);
    expect(out.map((p) => p.t)).toEqual([now - 2, now - 1, now]);
  });
});

describe("downsample", () => {
  it("returns the input unchanged when at or below target", () => {
    const points = [pt(1, 10), pt(2, 20)];
    expect(downsample(points, 5)).toEqual(points);
  });

  it("averages each contiguous chunk and keeps the chunk's last timestamp", () => {
    const points = [pt(1, 10), pt(2, 20), pt(3, 30), pt(4, 40)];
    const out = downsample(points, 2); // stride 2 → two buckets
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ t: 2, cpu: 15, memPct: 15, rxBps: 15, txBps: 15 });
    expect(out[1]).toMatchObject({ t: 4, cpu: 35 });
  });

  it("handles a trailing partial chunk", () => {
    const points = [pt(1, 10), pt(2, 20), pt(3, 30)];
    const out = downsample(points, 2); // stride 2 → [1,2] then [3]
    expect(out).toHaveLength(2);
    expect(out[0]!.cpu).toBe(15);
    expect(out[1]).toMatchObject({ t: 3, cpu: 30 });
  });

  it("rounds cpu/mem to one decimal", () => {
    const out = downsample([pt(1, 10), pt(2, 11), pt(3, 12)], 1); // avg 11 -> 11
    expect(out[0]!.cpu).toBe(11);
    const out2 = downsample([pt(1, 10), pt(2, 11)], 1); // avg 10.5
    expect(out2[0]!.cpu).toBe(10.5);
  });
});
