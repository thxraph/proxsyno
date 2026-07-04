import { describe, it, expect, vi, afterEach } from "vitest";

// The catalog is discovered from the live GitHub tree (list of ct/*.sh) and then
// enriched with the committed metadata snapshot (data/communityScripts.ts). We
// mock the tree fetch and assert the join: known slugs get real name/category,
// unknown slugs fall back to a humanized name and no category.
const tree = {
  tree: [
    { type: "blob", path: "ct/jellyfin.sh" },
    { type: "blob", path: "ct/zzz-not-a-real-script.sh" },
    { type: "blob", path: "misc/build.func" }, // ignored: not ct/*.sh
    { type: "tree", path: "ct" }, // ignored: not a blob
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("community-scripts catalog discovery", () => {
  it("lists the live ct/*.sh and enriches from the snapshot", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => tree })),
    );
    const { getScripts } = await import("../services/proxmox.js");
    const scripts = await getScripts();

    const jellyfin = scripts.find((s) => s.slug === "jellyfin");
    expect(jellyfin).toBeDefined();
    expect(jellyfin!.name).toBe("Jellyfin Media Server");
    expect(jellyfin!.category).toBe("Media & Streaming");
    expect(jellyfin!.description).toBeTruthy();
    expect(jellyfin!.url).toBe(
      "https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/jellyfin.sh",
    );

    const unknown = scripts.find((s) => s.slug === "zzz-not-a-real-script");
    expect(unknown).toBeDefined();
    expect(unknown!.name).toBe("Zzz Not A Real Script"); // humanized fallback
    expect(unknown!.category).toBeUndefined();

    // Non-ct paths are excluded.
    expect(scripts.map((s) => s.slug)).toEqual(["jellyfin", "zzz-not-a-real-script"]);
  });

  it("isScriptInCatalog only accepts slugs present in the discovered tree", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => tree })),
    );
    const { isScriptInCatalog } = await import("../services/proxmox.js");
    expect(await isScriptInCatalog("jellyfin")).toBe(true);
    expect(await isScriptInCatalog("zzz-not-a-real-script")).toBe(true);
    expect(await isScriptInCatalog("../etc/passwd")).toBe(false);
    expect(await isScriptInCatalog("definitely-not-listed")).toBe(false);
  });
});
