import { describe, it, expect } from "vitest";
import { buildOpenApiDocument } from "../openapi/document.js";

describe("OpenAPI document", () => {
  const doc = buildOpenApiDocument();

  it("is a valid OpenAPI 3 document with servers under /api", () => {
    expect(doc.openapi).toBe("3.0.3");
    expect(doc.info.title).toBe("proxsyno API");
    expect(doc.servers?.[0]?.url).toBe("/api");
  });

  it("documents core paths generated from the route schemas", () => {
    for (const p of [
      "/health",
      "/auth/login",
      "/system/version",
      "/system/ups/policy",
      "/system/power/reboot",
      "/shares/smb/{name}",
    ]) {
      expect(doc.paths, `missing path ${p}`).toHaveProperty([p]);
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
