import { describe, it, expect } from "vitest";
import { buildSpiceVvFile } from "../services/pveconsole.js";

describe("buildSpiceVvFile", () => {
  it("emits a [virt-viewer] section with key=value lines", () => {
    const vv = buildSpiceVvFile({
      type: "spice",
      host: "10.0.0.5",
      "tls-port": 61000,
      password: "s3cret",
    });
    const lines = vv.trimEnd().split("\n");
    expect(lines[0]).toBe("[virt-viewer]");
    expect(lines).toContain("type=spice");
    expect(lines).toContain("host=10.0.0.5");
    expect(lines).toContain("tls-port=61000");
    expect(lines).toContain("password=s3cret");
  });

  it("escapes embedded newlines (the CA PEM) to literal \\n", () => {
    const ca = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
    const vv = buildSpiceVvFile({ ca });
    // Single physical line, newlines escaped.
    expect(vv).toContain("ca=-----BEGIN CERTIFICATE-----\\nMIIB\\n-----END CERTIFICATE-----\\n");
    expect(vv.trimEnd().split("\n")).toHaveLength(2); // header + the ca line
  });

  it("skips null/undefined values", () => {
    const vv = buildSpiceVvFile({ type: "spice", proxy: null, title: undefined });
    expect(vv).not.toContain("proxy=");
    expect(vv).not.toContain("title=");
  });
});
