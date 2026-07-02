import { describe, it, expect } from "vitest";
import { normalizeEvents, distinctLabels } from "../services/surveillance.js";

const rawEvent = (over: Record<string, unknown> = {}) => ({
  id: "1719765432.123456-abcde",
  camera: "front_door",
  label: "person",
  sub_label: null,
  start_time: 1719765432,
  end_time: 1719765440,
  has_clip: true,
  has_snapshot: true,
  zones: ["porch"],
  ...over,
});

describe("normalizeEvents", () => {
  it("maps Frigate fields to the camelCase shape and computes duration", () => {
    const out = normalizeEvents([rawEvent()]);
    expect(out).toEqual([
      {
        id: "1719765432.123456-abcde",
        camera: "front_door",
        label: "person",
        subLabel: null,
        startTime: 1719765432,
        endTime: 1719765440,
        durationSec: 8,
        hasClip: true,
        hasSnapshot: true,
        zones: ["porch"],
      },
    ]);
  });

  it("treats a missing end_time as an ongoing event (null duration)", () => {
    const [ev] = normalizeEvents([rawEvent({ end_time: null })]);
    expect(ev.endTime).toBeNull();
    expect(ev.durationSec).toBeNull();
  });

  it("keeps a non-empty sub_label", () => {
    const [ev] = normalizeEvents([rawEvent({ sub_label: "amazon" })]);
    expect(ev.subLabel).toBe("amazon");
  });

  it("coerces missing has_clip/has_snapshot and zones to safe defaults", () => {
    const [ev] = normalizeEvents([
      rawEvent({ has_clip: undefined, has_snapshot: undefined, zones: undefined }),
    ]);
    expect(ev.hasClip).toBe(false);
    expect(ev.hasSnapshot).toBe(false);
    expect(ev.zones).toEqual([]);
  });

  it("drops rows missing required fields", () => {
    const out = normalizeEvents([
      rawEvent({ id: "" }),
      rawEvent({ camera: 5 }),
      rawEvent({ start_time: "nope" }),
      null,
      "garbage",
      rawEvent({ id: "keep-me" }),
    ]);
    expect(out.map((e) => e.id)).toEqual(["keep-me"]);
  });

  it("returns [] for non-array input", () => {
    expect(normalizeEvents(undefined)).toEqual([]);
    expect(normalizeEvents({})).toEqual([]);
    expect(normalizeEvents(null)).toEqual([]);
  });
});

describe("distinctLabels", () => {
  it("returns sorted, de-duplicated labels", () => {
    const events = normalizeEvents([
      rawEvent({ id: "a", label: "person" }),
      rawEvent({ id: "b", label: "car" }),
      rawEvent({ id: "c", label: "person" }),
      rawEvent({ id: "d", label: "cat" }),
    ]);
    expect(distinctLabels(events)).toEqual(["car", "cat", "person"]);
  });

  it("returns [] for no events", () => {
    expect(distinctLabels([])).toEqual([]);
  });
});
