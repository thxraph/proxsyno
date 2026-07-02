import { describe, it, expect } from "vitest";
import { parseDirty, parseBehind } from "../services/selfupdate.js";

describe("parseDirty", () => {
  it("is false for a clean tree (empty porcelain)", () => {
    expect(parseDirty("")).toBe(false);
    expect(parseDirty("\n")).toBe(false);
    expect(parseDirty("   \n  \n")).toBe(false);
  });
  it("is true when there are staged/unstaged changes", () => {
    expect(parseDirty(" M app/server/src/config.ts\n")).toBe(true);
    expect(parseDirty("?? new.txt\n M other\n")).toBe(true);
  });
});

describe("parseBehind", () => {
  it("parses a non-negative integer", () => {
    expect(parseBehind("0\n")).toBe(0);
    expect(parseBehind("3\n")).toBe(3);
    expect(parseBehind("  12 ")).toBe(12);
  });
  it("returns null for non-numeric / error output (e.g. no upstream)", () => {
    expect(parseBehind("")).toBeNull();
    expect(parseBehind("fatal: no upstream configured")).toBeNull();
    expect(parseBehind("-1")).toBeNull();
  });
});
