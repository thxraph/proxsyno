import { describe, it, expect } from "vitest";
import { parseCookieHeader } from "../auth/cookies.js";

describe("parseCookieHeader", () => {
  it("parses and decodes cookies", () => {
    expect(parseCookieHeader("a=1; b=hello%20world")).toEqual({ a: "1", b: "hello world" });
    expect(parseCookieHeader(undefined)).toEqual({});
  });

  it("never throws on a malformed %-escape (keeps the raw value)", () => {
    // decodeURIComponent throws URIError on these; this ran unauthenticated in the
    // WS upgrade handler and used to crash the whole process.
    expect(() => parseCookieHeader("a=%E0%A4%A")).not.toThrow();
    expect(parseCookieHeader("a=%E0%A4%A; s=tok")).toEqual({ a: "%E0%A4%A", s: "tok" });
    expect(parseCookieHeader("x=%; y=%zz")).toEqual({ x: "%", y: "%zz" });
  });
});
