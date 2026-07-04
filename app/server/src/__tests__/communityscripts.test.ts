import { describe, it, expect, vi, afterEach } from "vitest";

// The catalog is discovered from the live GitHub tree (ct/*.sh = LXC, vm/*.sh =
// VM) and enriched with the committed metadata snapshot (data/communityScripts.ts).
// We mock the tree fetch and assert: known slugs get real name/category, the kind
// is derived from the directory, and the raw URL points at the right ct/ or vm/.
const tree = {
  tree: [
    { type: "blob", path: "ct/jellyfin.sh" },
    { type: "blob", path: "ct/zzz-not-a-real-script.sh" },
    { type: "blob", path: "vm/haos-vm.sh" },
    { type: "blob", path: "misc/build.func" }, // ignored: not ct/ or vm/
    { type: "tree", path: "ct" }, // ignored: not a blob
  ],
};

const mockFetch = () =>
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => tree })));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("community-scripts catalog discovery", () => {
  it("lists ct/ (lxc) and vm/ (vm) scripts, enriched from the snapshot", async () => {
    mockFetch();
    const { getScripts } = await import("../services/proxmox.js");
    const scripts = await getScripts();

    const jellyfin = scripts.find((s) => s.slug === "jellyfin");
    expect(jellyfin!.kind).toBe("lxc");
    expect(jellyfin!.name).toBe("Jellyfin Media Server");
    expect(jellyfin!.category).toBe("Media & Streaming");
    expect(jellyfin!.url).toBe(
      "https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/jellyfin.sh",
    );

    const haos = scripts.find((s) => s.slug === "haos-vm");
    expect(haos!.kind).toBe("vm");
    expect(haos!.name).toBe("Home Assistant OS");
    expect(haos!.category).toBe("IoT & Smart Home");
    expect(haos!.source).toBe("vm/haos-vm.sh");
    expect(haos!.url).toBe(
      "https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/vm/haos-vm.sh",
    );

    const unknown = scripts.find((s) => s.slug === "zzz-not-a-real-script");
    expect(unknown!.kind).toBe("lxc");
    expect(unknown!.name).toBe("Zzz Not A Real Script"); // humanized fallback
    expect(unknown!.category).toBeUndefined();

    // Only ct/ and vm/ blobs; misc/ and tree nodes excluded.
    expect(scripts.map((s) => s.slug).sort()).toEqual(
      ["haos-vm", "jellyfin", "zzz-not-a-real-script"],
    );
  });

  it("findCatalogScript returns the entry (with kind) for the console WS", async () => {
    mockFetch();
    const { findCatalogScript } = await import("../services/proxmox.js");
    expect((await findCatalogScript("haos-vm"))?.kind).toBe("vm");
    expect((await findCatalogScript("jellyfin"))?.kind).toBe("lxc");
    expect(await findCatalogScript("../etc/passwd")).toBeUndefined();
    expect(await findCatalogScript("definitely-not-listed")).toBeUndefined();
  });
});
