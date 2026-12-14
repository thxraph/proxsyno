import { describe, it, expect } from "vitest";
import { trimOld, downsample, migrateHistory, type SmartHistoryPoint } from "../services/smarthistory.js";

const pt = (t: number, tempC?: number, realloc?: number): SmartHistoryPoint => ({
  t,
  ...(tempC !== undefined ? { tempC } : {}),
  ...(realloc !== undefined ? { realloc } : {}),
});

describe("trimOld", () => {
  const now = 1_000_000_000_000;

  it("drops points older than the retention window", () => {
    const out = trimOld([pt(now - 5000, 40), pt(now - 1000, 41)], now, 2000);
    expect(out.map((p) => p.t)).toEqual([now - 1000]);
  });

  it("hard-caps to the most recent N (chronological input)", () => {
    const points = Array.from({ length: 8 }, (_, i) => pt(now - (7 - i), 40));
    const out = trimOld(points, now, 1_000_000, 3);
    expect(out.map((p) => p.t)).toEqual([now - 2, now - 1, now]);
  });
});

describe("downsample", () => {
  it("returns input unchanged when at/below target", () => {
    const points = [pt(1, 40), pt(2, 41)];
    expect(downsample(points, 5)).toEqual(points);
  });

  it("averages temperature but keeps the last reallocated count per bucket", () => {
    // stride 2 → buckets [1,2] and [3,4]
    const points = [pt(1, 40, 0), pt(2, 42, 0), pt(3, 44, 0), pt(4, 46, 8)];
    const out = downsample(points, 2);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ t: 2, tempC: 41, realloc: 0 });
    // realloc jumps to 8 in the last point — must be preserved, not averaged to 4.
    expect(out[1]).toMatchObject({ t: 4, tempC: 45, realloc: 8 });
  });

  it("omits tempC when a bucket has no temperature readings", () => {
    const out = downsample([pt(1, undefined, 1), pt(2, undefined, 1), pt(3, undefined, 2)], 1);
    expect(out[0]!.tempC).toBeUndefined();
    expect(out[0]!.realloc).toBe(2);
  });
});

describe("migrateHistory", () => {
  const ids = new Map([["sda", "wwn-0xa"]]);

  it("re-keys a legacy kernel-name file and keeps absent disks under their name", () => {
    const r = migrateHistory({ sda: [{ t: 2 }], sdg: [{ t: 1 }] }, ids, ["sda"]);
    expect(r.migrated).toBe(true);
    expect(r.state.disks).toEqual({ "wwn-0xa": [{ t: 2 }], sdg: [{ t: 1 }] });
    expect(r.state.names).toEqual({ "wwn-0xa": "sda", sdg: "sdg" });
    expect(r.moved).toEqual([["sda", "wwn-0xa"]]);
    expect(r.absent).toEqual(["sdg"]);
  });

  it("leaves a v2 file untouched (no re-migration of kernel-name keys)", () => {
    const v2 = { version: 2, disks: { sdg: [{ t: 1 }] }, names: { sdg: "sdg" } };
    const r = migrateHistory(v2, ids, ["sdg"]);
    expect(r.migrated).toBe(false);
    expect(r.state.disks).toEqual({ sdg: [{ t: 1 }] });
  });
});
