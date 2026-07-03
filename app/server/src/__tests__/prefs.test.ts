import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// prefs.ts resolves PREFS_DIR from PROXSYNO_DATA_DIR at import, so point it at a
// fresh temp dir BEFORE the dynamic import.
let dataDir: string;
let prefs: typeof import("../services/prefs.js");

beforeAll(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-prefs-"));
  process.env.PROXSYNO_DATA_DIR = dataDir;
  vi.resetModules();
  prefs = await import("../services/prefs.js");
});

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true });
  delete process.env.PROXSYNO_DATA_DIR;
  vi.resetModules();
});

// Wipe each user's file between tests so state doesn't leak.
beforeEach(async () => {
  await fs.rm(path.join(dataDir, "prefs"), { recursive: true, force: true });
});

describe("prefs service", () => {
  it("returns {} for a user with no saved prefs", async () => {
    expect(await prefs.getPrefs("alice")).toEqual({});
  });

  it("stores a section and reads it back", async () => {
    await prefs.setPrefSection("alice", "locale", "fr");
    expect(await prefs.getPrefs("alice")).toEqual({ locale: "fr" });
  });

  it("merges sections, leaving the others intact", async () => {
    await prefs.setPrefSection("bob", "locale", "de");
    const merged = await prefs.setPrefSection("bob", "desktop-icons", { files: { x: 1, y: 2 } });
    expect(merged).toEqual({ locale: "de", "desktop-icons": { files: { x: 1, y: 2 } } });
    // A later locale change doesn't drop the icon layout.
    const again = await prefs.setPrefSection("bob", "locale", "es");
    expect(again).toEqual({ locale: "es", "desktop-icons": { files: { x: 1, y: 2 } } });
  });

  it("keeps users isolated from one another", async () => {
    await prefs.setPrefSection("alice", "locale", "en");
    await prefs.setPrefSection("bob", "locale", "fr");
    expect(await prefs.getPrefs("alice")).toEqual({ locale: "en" });
    expect(await prefs.getPrefs("bob")).toEqual({ locale: "fr" });
  });

  it("persists atomically to <user>.json under the prefs dir", async () => {
    await prefs.setPrefSection("carol", "locale", "de");
    const raw = await fs.readFile(path.join(dataDir, "prefs", "carol.json"), "utf8");
    expect(JSON.parse(raw)).toEqual({ locale: "de" });
  });

  it("rejects an invalid / path-traversing username", async () => {
    await expect(prefs.getPrefs("../etc/passwd")).rejects.toThrow();
    await expect(prefs.setPrefSection("../../evil", "locale", "en")).rejects.toThrow();
    await expect(prefs.getPrefs("bad/name")).rejects.toThrow();
  });

  it("rejects a blob that exceeds the size cap", async () => {
    const huge = "x".repeat(70 * 1024);
    await expect(prefs.setPrefSection("dave", "desktop-icons", huge)).rejects.toThrow();
  });
});

describe("prefs route schemas", () => {
  let localeSchema: typeof import("../routes/prefs.js").localeSchema;
  let iconPositionsSchema: typeof import("../routes/prefs.js").iconPositionsSchema;

  beforeAll(async () => {
    ({ localeSchema, iconPositionsSchema } = await import("../routes/prefs.js"));
  });

  it("localeSchema accepts the four supported locales", () => {
    for (const locale of ["en", "de", "fr", "es"]) {
      expect(localeSchema.parse({ locale })).toEqual({ locale });
    }
  });

  it("localeSchema rejects an unsupported locale and a missing field", () => {
    expect(localeSchema.safeParse({ locale: "zz" }).success).toBe(false);
    expect(localeSchema.safeParse({ locale: "EN" }).success).toBe(false);
    expect(localeSchema.safeParse({}).success).toBe(false);
  });

  it("iconPositionsSchema accepts a bounded position map and rejects bad keys/counts", () => {
    expect(iconPositionsSchema.parse({ files: { x: 10, y: 20 } })).toEqual({
      files: { x: 10, y: 20 },
    });
    // Non-finite coordinates are rejected.
    expect(iconPositionsSchema.safeParse({ files: { x: Infinity, y: 0 } }).success).toBe(false);
    // Too many icons.
    const many: Record<string, { x: number; y: number }> = {};
    for (let i = 0; i < 201; i++) many[`app${i}`] = { x: 0, y: 0 };
    expect(iconPositionsSchema.safeParse(many).success).toBe(false);
  });
});
