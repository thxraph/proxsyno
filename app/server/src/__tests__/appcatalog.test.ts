import { describe, it, expect } from "vitest";
import { getCatalogApp, listCatalog } from "../services/appcatalog.js";
import { appComposePath } from "../services/dockerguest.js";

describe("appcatalog", () => {
  it("lists catalog metadata without a render fn (serializable)", () => {
    const catalog = listCatalog();
    expect(catalog.length).toBeGreaterThan(0);
    for (const app of catalog) {
      expect(app.slug).toMatch(/^[a-z0-9][a-z0-9_.-]*$/);
      expect(typeof app.name).toBe("string");
      expect(app.defaultPort).toBeGreaterThan(0);
      expect(app).not.toHaveProperty("render");
      expect(JSON.stringify(app)).toContain(app.slug);
    }
  });

  it("renders a single-service compose with the chosen port and data path", () => {
    const app = getCatalogApp("jellyfin")!;
    const { compose, secrets } = app.render(9000, "/srv/media/jellyfin");
    expect(compose).toContain('"9000:8096"');
    expect(compose).toContain('"/srv/media/jellyfin/config:/config"');
    expect(secrets).toEqual({});
  });

  it("generates and returns admin credentials for apps that need them", () => {
    const app = getCatalogApp("paperless-ngx")!;
    const { compose, secrets } = app.render(8000, "/srv/paperless");
    expect(secrets["Admin username"]).toBe("admin");
    expect(secrets["Admin password"]).toMatch(/^[0-9a-f]{24}$/);
    // The generated password is embedded into the compose environment.
    expect(compose).toContain(`"${secrets["Admin password"]}"`);
    // A distinct secret key is generated but kept internal (not user-facing).
    expect(compose).toMatch(/PAPERLESS_SECRET_KEY: "[0-9a-f]{64}"/);
    expect(secrets).not.toHaveProperty("PAPERLESS_SECRET_KEY");
  });

  it("fresh installs get fresh secrets", () => {
    const app = getCatalogApp("paperless-ngx")!;
    const a = app.render(8000, "/srv/a").secrets["Admin password"];
    const b = app.render(8000, "/srv/b").secrets["Admin password"];
    expect(a).not.toBe(b);
  });

  it("returns undefined for an unknown slug", () => {
    expect(getCatalogApp("does-not-exist")).toBeUndefined();
  });

  it("derives the managed compose path from the slug", () => {
    expect(appComposePath("jellyfin")).toBe("/opt/proxsyno-apps/jellyfin/docker-compose.yml");
  });
});
