import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";

// Exercise the real WebDAV method handlers (PROPFIND/GET/PUT/…) against a temp
// jail, with Basic auth stubbed out. FILES_ROOT is set + modules reset BEFORE
// importing so the router's transitive config/fsbrowse jail points at our dir.
let root: string;
let server: http.Server;
let base: string;

// Minimal WebDAV client over node:http (fetch is fussy about custom methods).
function req(
  method: string,
  urlPath: string,
  opts: { body?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(base + urlPath);
    const r = http.request(
      { method, hostname: u.hostname, port: u.port, path: u.pathname, headers: opts.headers },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }),
        );
      },
    );
    r.on("error", reject);
    if (opts.body !== undefined) r.write(opts.body);
    r.end();
  });
}

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-dav-"));
  await fs.mkdir(path.join(root, "docs"));
  await fs.writeFile(path.join(root, "docs", "hello.txt"), "hi there");

  process.env.FILES_ROOT = root;
  vi.resetModules();

  // Stub Basic auth: role from an x-test-role header (default admin).
  vi.doMock("../auth/webdavAuth.js", () => ({
    requireWebdavAuth: async (
      r: { headers: Record<string, string>; davRole?: string },
      _res: unknown,
      next: () => void,
    ) => {
      r.davRole = r.headers["x-test-role"] === "viewer" ? "viewer" : "admin";
      next();
    },
  }));

  const express = (await import("express")).default;
  const { webdavRouter } = await import("../routes/webdav.js");
  const { ApiError } = await import("../util/errors.js");

  const app = express();
  app.use("/webdav", webdavRouter);
  // Convert any forwarded ApiError to its status (the real app has this).
  app.use((err: unknown, _req: unknown, res: http.ServerResponse, _next: unknown) => {
    const status = err instanceof ApiError ? err.status : 500;
    res.statusCode = status;
    res.end(err instanceof Error ? err.message : "error");
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address() as AddressInfo;
  base = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
  delete process.env.FILES_ROOT;
  vi.resetModules();
});

describe("WebDAV method handlers", () => {
  it("OPTIONS advertises DAV class 1,2 and the allowed methods", async () => {
    const r = await req("OPTIONS", "/webdav/");
    expect(r.status).toBe(200);
    expect(r.headers["dav"]).toContain("2");
    expect(r.headers["allow"]).toContain("PROPFIND");
    expect(r.headers["allow"]).toContain("LOCK");
  });

  it("PROPFIND Depth 1 lists a collection's children", async () => {
    const r = await req("PROPFIND", "/webdav/", { headers: { Depth: "1" } });
    expect(r.status).toBe(207);
    expect(r.body).toContain("<D:multistatus");
    expect(r.body).toContain("/webdav/docs/");
    // Depth 1 on the root includes the collection itself + child.
    expect(r.body).toContain("<D:collection/>");
  });

  it("PROPFIND Depth 0 returns only the resource", async () => {
    const r = await req("PROPFIND", "/webdav/docs", { headers: { Depth: "0" } });
    expect(r.status).toBe(207);
    expect(r.body.match(/<D:response>/g)?.length).toBe(1);
  });

  it("GET streams a file with its length", async () => {
    const r = await req("GET", "/webdav/docs/hello.txt");
    expect(r.status).toBe(200);
    expect(r.body).toBe("hi there");
    expect(r.headers["content-length"]).toBe("8");
  });

  it("PUT creates a new file (201) then overwrites it (204)", async () => {
    const created = await req("PUT", "/webdav/docs/new.txt", { body: "first" });
    expect(created.status).toBe(201);
    expect(await fs.readFile(path.join(root, "docs", "new.txt"), "utf8")).toBe("first");
    const overwritten = await req("PUT", "/webdav/docs/new.txt", { body: "second" });
    expect(overwritten.status).toBe(204);
    expect(await fs.readFile(path.join(root, "docs", "new.txt"), "utf8")).toBe("second");
  });

  it("MKCOL creates a collection (201) and 405s if it exists", async () => {
    expect((await req("MKCOL", "/webdav/pics")).status).toBe(201);
    await expect(fs.stat(path.join(root, "pics"))).resolves.toBeDefined();
    expect((await req("MKCOL", "/webdav/pics")).status).toBe(405);
  });

  it("MOVE renames within the jail", async () => {
    await req("PUT", "/webdav/docs/moveme.txt", { body: "x" });
    const r = await req("MOVE", "/webdav/docs/moveme.txt", {
      headers: { Destination: "/webdav/docs/moved.txt" },
    });
    expect([201, 204]).toContain(r.status);
    await expect(fs.stat(path.join(root, "docs", "moved.txt"))).resolves.toBeDefined();
    await expect(fs.stat(path.join(root, "docs", "moveme.txt"))).rejects.toThrow();
  });

  it("COPY duplicates a file", async () => {
    const r = await req("COPY", "/webdav/docs/hello.txt", {
      headers: { Destination: "/webdav/docs/hello-copy.txt" },
    });
    expect([201, 204]).toContain(r.status);
    expect(await fs.readFile(path.join(root, "docs", "hello-copy.txt"), "utf8")).toBe("hi there");
  });

  it("DELETE removes a resource", async () => {
    await req("PUT", "/webdav/docs/gone.txt", { body: "bye" });
    expect((await req("DELETE", "/webdav/docs/gone.txt")).status).toBe(204);
    expect((await req("GET", "/webdav/docs/gone.txt")).status).toBe(404);
  });

  it("LOCK returns a token so class-2 clients mount read-write", async () => {
    const r = await req("LOCK", "/webdav/docs/hello.txt");
    expect(r.status).toBe(200);
    expect(r.headers["lock-token"]).toMatch(/opaquelocktoken:/);
    expect(r.body).toContain("<D:locktoken>");
  });

  it("blocks writes from a viewer role but allows reads", async () => {
    const put = await req("PUT", "/webdav/docs/nope.txt", {
      body: "x",
      headers: { "x-test-role": "viewer" },
    });
    expect(put.status).toBe(403);
    const get = await req("GET", "/webdav/docs/hello.txt", { headers: { "x-test-role": "viewer" } });
    expect(get.status).toBe(200);
  });

  it("PUT does not write THROUGH a symlink out of the jail", async () => {
    // Plant a symlink inside the jail pointing at an external file (as an SMB
    // user could), then PUT to it. The external file must be untouched and the
    // link replaced by a regular file (temp+rename, not write-through).
    const outside = path.join(root, "..", `proxsyno-dav-outside-${Date.now()}`);
    await fs.writeFile(outside, "ORIGINAL");
    await fs.symlink(outside, path.join(root, "docs", "evil.txt"));
    try {
      const r = await req("PUT", "/webdav/docs/evil.txt", { body: "PWNED" });
      expect([201, 204]).toContain(r.status);
      expect(await fs.readFile(outside, "utf8")).toBe("ORIGINAL"); // NOT overwritten
      const st = await fs.lstat(path.join(root, "docs", "evil.txt"));
      expect(st.isSymbolicLink()).toBe(false); // link replaced by the real file
      expect(await fs.readFile(path.join(root, "docs", "evil.txt"), "utf8")).toBe("PWNED");
    } finally {
      await fs.rm(outside, { force: true });
    }
  });

  it("does not escape the jail via a .. destination", async () => {
    const r = await req("MOVE", "/webdav/docs/hello.txt", {
      headers: { Destination: "/webdav/../../etc/evil" },
    });
    // parseDestination strips to a jail-relative path; the escape can't resolve out.
    expect(r.status).not.toBe(201);
    expect(r.status).not.toBe(204);
    await expect(fs.stat("/etc/evil")).rejects.toThrow();
  });
});

describe("WebDAV MOVE/COPY safety and RFC 4918 status codes", () => {
  const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

  it("MOVE onto itself is 403 and keeps the file", async () => {
    await fs.writeFile(path.join(root, "same.txt"), "S");
    const r = await req("MOVE", "/webdav/same.txt", { headers: { Destination: "/webdav/same.txt" } });
    expect(r.status).toBe(403);
    expect(await exists(path.join(root, "same.txt"))).toBe(true);
  });

  it("MOVE/COPY onto an alias of the same inode is 403 and keeps the file", async () => {
    // A hardlink pair stands in for a case-insensitive FS (a.txt vs A.txt).
    await fs.writeFile(path.join(root, "alias-a.txt"), "A");
    await fs.link(path.join(root, "alias-a.txt"), path.join(root, "alias-b.txt"));
    for (const m of ["COPY", "MOVE"]) {
      const r = await req(m, "/webdav/alias-a.txt", { headers: { Destination: "/webdav/alias-b.txt" } });
      expect(r.status).toBe(403);
    }
    expect(await fs.readFile(path.join(root, "alias-a.txt"), "utf8")).toBe("A");
    expect(await fs.readFile(path.join(root, "alias-b.txt"), "utf8")).toBe("A");
  });

  it("MOVE of a child onto its ancestor is refused and nothing is deleted", async () => {
    await fs.mkdir(path.join(root, "anc", "b"), { recursive: true });
    await fs.writeFile(path.join(root, "anc", "keep.txt"), "K");
    const r = await req("MOVE", "/webdav/anc/b", { headers: { Destination: "/webdav/anc" } });
    expect(r.status).toBe(409);
    expect(await exists(path.join(root, "anc", "keep.txt"))).toBe(true);
    expect(await exists(path.join(root, "anc", "b"))).toBe(true);
  });

  it("MOVE/COPY of a folder into its own existing child is refused", async () => {
    await fs.mkdir(path.join(root, "desc", "x"), { recursive: true });
    await fs.writeFile(path.join(root, "desc", "x", "data"), "D");
    for (const m of ["MOVE", "COPY"]) {
      const r = await req(m, "/webdav/desc", { headers: { Destination: "/webdav/desc/x" } });
      expect(r.status).toBe(409);
    }
    expect(await exists(path.join(root, "desc", "x", "data"))).toBe(true);
  });

  it("PUT/MKCOL/COPY/MOVE to a missing parent are 409", async () => {
    expect((await req("PUT", "/webdav/nope/f.txt", { body: "hi" })).status).toBe(409);
    expect((await req("MKCOL", "/webdav/nope/d")).status).toBe(409);
    expect(
      (await req("COPY", "/webdav/docs", { headers: { Destination: "/webdav/nope/z" } })).status,
    ).toBe(409);
    expect(
      (await req("MOVE", "/webdav/docs", { headers: { Destination: "/webdav/nope/z" } })).status,
    ).toBe(409);
  });

  it("DELETE of a symlink removes the link, not its target", async () => {
    await fs.mkdir(path.join(root, "dreal"));
    await fs.writeFile(path.join(root, "dreal", "precious"), "x");
    await fs.symlink(path.join(root, "dreal"), path.join(root, "dlink"));
    const r = await req("DELETE", "/webdav/dlink");
    expect(r.status).toBe(204);
    expect(await exists(path.join(root, "dlink"))).toBe(false);
    expect(await exists(path.join(root, "dreal", "precious"))).toBe(true);
  });
});
