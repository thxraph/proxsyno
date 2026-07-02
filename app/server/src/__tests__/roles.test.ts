import { describe, it, expect } from "vitest";
import type { Request, Response } from "express";
import { signSession, verifySession } from "../auth/jwt.js";
import { requireWriter } from "../auth/middleware.js";
import { ApiError } from "../util/errors.js";

describe("session role round-trip", () => {
  it("preserves the viewer role (isAdmin false)", () => {
    const token = signSession(
      { name: "obs", groups: ["proxsyno-viewers"], role: "viewer", isAdmin: false },
      "jti-1",
    );
    const v = verifySession(token);
    expect(v?.role).toBe("viewer");
    expect(v?.isAdmin).toBe(false);
  });

  it("preserves the admin role (isAdmin true)", () => {
    const token = signSession(
      { name: "root", groups: ["sudo"], role: "admin", isAdmin: true },
      "jti-2",
    );
    const v = verifySession(token);
    expect(v?.role).toBe("admin");
    expect(v?.isAdmin).toBe(true);
  });
});

describe("requireWriter", () => {
  function run(role: "admin" | "viewer" | undefined, method: string) {
    const req = { method, user: role ? { role } : undefined } as unknown as Request;
    let nextErr: unknown = "unset";
    requireWriter(req, {} as Response, (err?: unknown) => {
      nextErr = err;
    });
    return nextErr;
  }

  it("blocks a viewer's mutating requests with 403 read_only", () => {
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) {
      const err = run("viewer", m);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(403);
      expect((err as ApiError).code).toBe("read_only");
    }
  });

  it("lets a viewer read (GET/HEAD/OPTIONS pass through)", () => {
    for (const m of ["GET", "HEAD", "OPTIONS", "get"]) {
      expect(run("viewer", m)).toBeUndefined();
    }
  });

  it("never blocks an admin", () => {
    for (const m of ["POST", "PUT", "DELETE", "GET"]) {
      expect(run("admin", m)).toBeUndefined();
    }
  });
});
