import { describe, it, expect, vi, afterEach } from "vitest";
import { config } from "../config.js";
import { actionQbTorrent, mapQbState, normalizeTorrent, type RawTorrent } from "../services/qbittorrent.js";

function raw(overrides: Partial<RawTorrent> = {}): RawTorrent {
  return {
    hash: "0123456789abcdef0123456789abcdef01234567",
    name: "ubuntu.iso",
    size: 1000,
    completed: 400,
    progress: 0.4,
    dlspeed: 1234,
    state: "downloading",
    added_on: 1_700_000_000,
    ...overrides,
  };
}

describe("mapQbState", () => {
  it("maps error states", () => {
    expect(mapQbState("error", 0.5)).toBe("error");
    expect(mapQbState("missingFiles", 0.5)).toBe("error");
  });

  it("treats a fully-downloaded torrent as done even while seeding", () => {
    expect(mapQbState("uploading", 1)).toBe("done");
    expect(mapQbState("stalledUP", 1)).toBe("done");
    expect(mapQbState("pausedUP", 1)).toBe("done");
  });

  it("maps paused/stopped download states to paused", () => {
    expect(mapQbState("pausedDL", 0.3)).toBe("paused");
    expect(mapQbState("stoppedDL", 0.3)).toBe("paused");
  });

  it("maps in-flight download states to active", () => {
    for (const s of ["downloading", "forcedDL", "stalledDL", "metaDL"]) {
      expect(mapQbState(s, 0.2)).toBe("active");
    }
  });

  it("maps queued/checking states to queued", () => {
    for (const s of ["queuedDL", "checkingDL", "allocating", "moving"]) {
      expect(mapQbState(s, 0)).toBe("queued");
    }
  });

  it("prioritises an error over completion", () => {
    expect(mapQbState("error", 1)).toBe("error");
  });
});

describe("normalizeTorrent", () => {
  it("maps the raw fields onto the DownloadJob-compatible shape", () => {
    const t = normalizeTorrent(raw());
    expect(t).toEqual({
      hash: "0123456789abcdef0123456789abcdef01234567",
      name: "ubuntu.iso",
      status: "active",
      bytesTotal: 1000,
      bytesDone: 400,
      speed: 1234,
      progress: 0.4,
      addedAt: 1_700_000_000_000,
      state: "downloading",
    });
  });

  it("zeroes the reported speed unless the torrent is actively downloading", () => {
    expect(normalizeTorrent(raw({ state: "pausedDL", dlspeed: 999 })).speed).toBe(0);
    expect(normalizeTorrent(raw({ state: "stalledUP", progress: 1, dlspeed: 999 })).speed).toBe(0);
  });

  it("coerces missing/NaN numeric fields to 0", () => {
    const t = normalizeTorrent(
      raw({ size: NaN as unknown as number, completed: NaN as unknown as number, added_on: 0 }),
    );
    expect(t.bytesTotal).toBe(0);
    expect(t.bytesDone).toBe(0);
    expect(t.addedAt).toBe(0);
  });
});

describe("actionQbTorrent endpoint selection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    config.qbittorrentUrl = "";
  });

  function stubQb(known: string[]): string[] {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = new URL(url).pathname;
        calls.push(path);
        if (path === "/api/v2/auth/login") {
          return new Response("Ok.", { headers: { "set-cookie": "SID=abc; path=/" } });
        }
        return new Response("", { status: known.includes(path) ? 200 : 404 });
      }),
    );
    config.qbittorrentUrl = "http://qb.test";
    return calls;
  }

  it("uses torrents/stop on qBittorrent 5.x", async () => {
    const calls = stubQb(["/api/v2/torrents/stop"]);
    await actionQbTorrent("h", "pause");
    expect(calls.filter((c) => c.includes("torrents"))).toEqual(["/api/v2/torrents/stop"]);
  });

  it("falls back to torrents/resume on older versions", async () => {
    const calls = stubQb(["/api/v2/torrents/resume"]);
    await actionQbTorrent("h", "resume");
    expect(calls.filter((c) => c.includes("torrents"))).toEqual([
      "/api/v2/torrents/start",
      "/api/v2/torrents/resume",
    ]);
  });
});
