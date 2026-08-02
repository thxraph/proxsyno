import { describe, it, expect } from "vitest";
import { buildOpenApiDocument } from "../openapi/document.js";

describe("OpenAPI document", () => {
  const doc = buildOpenApiDocument();

  it("is a valid OpenAPI 3 document with servers under /api", () => {
    expect(doc.openapi).toBe("3.0.3");
    expect(doc.info.title).toBe("proxsyno API");
    expect(doc.servers?.[0]?.url).toBe("/api");
  });

  it("documents paths across every router, generated from the route schemas", () => {
    for (const p of [
      "/health",
      "/auth/login",
      "/auth/2fa/enable",
      "/system/version",
      "/system/ups/policy",
      "/system/cooling",
      "/system/cooling/config",
      "/system/power/reboot",
      "/system/metrics",
      "/shares/smb/{name}",
      "/shares/nfs",
      "/storage/raid/{array}/replace",
      "/users/{name}",
      "/files/upload",
      "/proxmox/vm",
      "/pve/{path}",
      "/docker/{type}/{vmid}/containers",
      "/apps/{type}/{vmid}/install",
      "/downloads",
      "/photos/thumb",
      "/surveillance/events",
      "/notes/{id}",
      "/notifications/settings",
      "/prefs/desktop-icons",
      "/backups/{name}/run",
      "/guest-backups",
      "/audit",
      "/console/vnc",
    ]) {
      expect(doc.paths, `missing path ${p}`).toHaveProperty([p]);
    }
  });

  it("covers the whole API (every router tag, 100+ paths)", () => {
    const pathCount = Object.keys(doc.paths).length;
    expect(pathCount).toBeGreaterThanOrEqual(100);
    const tags = new Set<string>();
    for (const p of Object.keys(doc.paths))
      for (const m of Object.keys(doc.paths[p]))
        for (const t of (doc.paths[p] as Record<string, { tags?: string[] }>)[m].tags ?? [])
          tags.add(t);
    for (const t of [
      "auth",
      "system",
      "shares",
      "storage",
      "users",
      "files",
      "proxmox",
      "pve",
      "docker",
      "apps",
      "downloads",
      "photos",
      "surveillance",
      "notes",
      "notifications",
      "prefs",
      "backups",
      "guest-backups",
      "audit",
      "console",
    ]) {
      expect(tags, `missing tag ${t}`).toContain(t);
    }
  });

  it("reuses the real request schema for PUT /system/ups/policy", () => {
    const body =
      doc.paths["/system/ups/policy"]?.put?.requestBody?.content?.["application/json"]?.schema;
    // upsPolicySchema → the three required numeric/boolean fields must be present.
    expect(body?.properties).toHaveProperty("enabled");
    expect(body?.properties).toHaveProperty("onBatterySeconds");
    expect(body?.properties).toHaveProperty("minBatteryPct");
  });

  it("declares the session cookie security scheme", () => {
    expect(doc.components?.securitySchemes).toHaveProperty("cookieAuth");
    // A secured path carries the requirement; a public one does not.
    expect(doc.paths["/system/version"]?.get?.security).toBeTruthy();
    expect(doc.paths["/health"]?.get?.security).toBeFalsy();
  });
});
