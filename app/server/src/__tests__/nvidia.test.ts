import { describe, it, expect } from "vitest";
import { parseNvidiaCsv } from "../services/nvidia.js";

describe("parseNvidiaCsv", () => {
  it("reads one GPU per row", () => {
    expect(parseNvidiaCsv("0, NVIDIA GeForce RTX 3060, 45\n")).toEqual([
      { index: 0, name: "NVIDIA GeForce RTX 3060", tempC: 45 },
    ]);
  });

  it("keeps multiple cards in index order", () => {
    const out = parseNvidiaCsv("0, NVIDIA A2, 38\n1, NVIDIA A2, 41\n");
    expect(out.map((g) => [g.index, g.tempC])).toEqual([
      [0, 38],
      [1, 41],
    ]);
  });

  it("drops a card that can't report a temperature", () => {
    expect(parseNvidiaCsv("0, NVIDIA GeForce GT 710, [N/A]\n")).toEqual([]);
    expect(parseNvidiaCsv("0, Some GPU, [Not Supported]\n")).toEqual([]);
  });

  it("ignores blank lines and trailing newlines", () => {
    expect(parseNvidiaCsv("\n0, NVIDIA T400, 33\n\n")).toHaveLength(1);
  });

  it("falls back to an index-based name when the field is empty", () => {
    expect(parseNvidiaCsv("2, , 50")[0]).toEqual({ index: 2, name: "GPU 2", tempC: 50 });
  });

  it("returns nothing for empty output", () => {
    expect(parseNvidiaCsv("")).toEqual([]);
  });
});
