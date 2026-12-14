import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// fsbrowse resolves against config.filesRoot, frozen from FILES_ROOT when
// config.js is first evaluated. Set FILES_ROOT + vi.resetModules() BEFORE the
// dynamic import so the jail root points at our fresh temp dir.
let root: string;
let fsb: typeof import("../services/fsbrowse.js");

beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-jail-"));
  // A real dir inside the jail for the "inside resolves OK" case.
  await fs.mkdir(path.join(root, "inside"), { recursive: true });
  // A symlink inside the jail that points OUT of it (to /etc).
  await fs.symlink("/etc", path.join(root, "escape-link"));

  // A small nested tree for search tests.
  await fs.mkdir(path.join(root, "inside", "sub"), { recursive: true });
  await fs.writeFile(path.join(root, "inside", "Report.txt"), "x");
  await fs.writeFile(path.join(root, "inside", "sub", "report-2.log"), "x");
  await fs.writeFile(path.join(root, "inside", "notes.md"), "x");

  process.env.FILES_ROOT = root;
  vi.resetModules();
  fsb = await import("../services/fsbrowse.js");
});

afterAll(async () => {
  await fs.rm(root, { recursive: true, force: true });
  delete process.env.FILES_ROOT;
  vi.resetModules();
});

describe("resolveInsideJail (no filesystem touch)", () => {
  it("resolves a relative path inside the jail to a path within root", () => {
    const resolved = fsb.resolveInsideJail("inside");
    expect(resolved.startsWith(root)).toBe(true);
    expect(resolved).toBe(path.join(root, "inside"));
  });

  it("rejects a `..` traversal escaping the root", () => {
    expect(() => fsb.resolveInsideJail("../../../etc/passwd")).toThrow();
  });

  it("rejects an absolute path outside the root", () => {
    expect(() => fsb.resolveInsideJail("/etc/passwd")).toThrow();
  });
});

describe("resolveExistingInsideJail (realpath / symlink check)", () => {
  it("resolves an existing path inside the jail", async () => {
    const resolved = await fsb.resolveExistingInsideJail("inside");
    expect(resolved.startsWith(root)).toBe(true);
  });

  it("rejects a `..` traversal escaping the root", async () => {
    await expect(fsb.resolveExistingInsideJail("../../etc")).rejects.toThrow();
  });

  it("rejects an absolute path outside the root", async () => {
    await expect(fsb.resolveExistingInsideJail("/etc/passwd")).rejects.toThrow();
  });

  it("rejects a symlink inside the jail that points outside (symlink escape)", async () => {
    await expect(fsb.resolveExistingInsideJail("escape-link")).rejects.toThrow();
  });
});

describe("searchDir", () => {
  it("finds nested matches by case-insensitive substring", async () => {
    const res = await fsb.searchDir(".", "report");
    const names = res.hits.map((h) => h.name).sort();
    expect(names).toEqual(["Report.txt", "report-2.log"]);
    expect(res.truncated).toBe(false);
    // Hit paths are absolute and inside the jail.
    for (const h of res.hits) expect(h.path.startsWith(root)).toBe(true);
  });

  it("also matches directory names", async () => {
    const res = await fsb.searchDir(".", "sub");
    expect(res.hits.some((h) => h.name === "sub" && h.type === "dir")).toBe(true);
  });

  it("returns no hits when nothing matches", async () => {
    const res = await fsb.searchDir(".", "no-such-token");
    expect(res.hits).toEqual([]);
  });

  it("does NOT descend a symlink that escapes the jail", async () => {
    // /etc has a `passwd`; if the walk followed escape-link it would appear.
    const res = await fsb.searchDir(".", "passwd");
    expect(res.hits).toEqual([]);
  });

  it("rejects a search path outside the jail", async () => {
    await expect(fsb.searchDir("/etc", "passwd")).rejects.toThrow();
  });
});

describe("copyPath", () => {
  it("copies a file into an existing folder", async () => {
    await fsb.copyPath("inside/Report.txt", "inside/sub/Report.txt");
    const copied = await fs.readFile(path.join(root, "inside", "sub", "Report.txt"), "utf8");
    expect(copied).toBe("x");
    // Original is left in place.
    await expect(fs.stat(path.join(root, "inside", "Report.txt"))).resolves.toBeDefined();
  });

  it("copies a directory recursively", async () => {
    await fsb.copyPath("inside/sub", "sub-copy");
    const f = await fs.readFile(path.join(root, "sub-copy", "report-2.log"), "utf8");
    expect(f).toBe("x");
  });

  it("refuses to overwrite an existing target (409)", async () => {
    await expect(fsb.copyPath("inside/notes.md", "inside/Report.txt")).rejects.toThrow();
  });

  it("rejects a source that escapes the jail via symlink", async () => {
    // escape-link → /etc; realpath lands outside root.
    await expect(fsb.copyPath("escape-link", "etc-copy")).rejects.toThrow();
  });
});

describe("resolveZipSelection", () => {
  it("accepts direct children of a jailed dir", async () => {
    const { baseDir, names } = await fsb.resolveZipSelection("inside", ["Report.txt", "notes.md"]);
    expect(baseDir).toBe(path.join(root, "inside"));
    expect(names).toEqual(["Report.txt", "notes.md"]);
  });

  it("rejects an empty selection", async () => {
    await expect(fsb.resolveZipSelection("inside", [])).rejects.toThrow();
  });

  it("rejects names with slashes or traversal", async () => {
    await expect(fsb.resolveZipSelection("inside", ["sub/report-2.log"])).rejects.toThrow();
    await expect(fsb.resolveZipSelection("inside", [".."])).rejects.toThrow();
  });

  it("rejects a name that does not exist", async () => {
    await expect(fsb.resolveZipSelection("inside", ["nope.txt"])).rejects.toThrow();
  });

  it("rejects a name whose realpath escapes the jail", async () => {
    await expect(fsb.resolveZipSelection(".", ["escape-link"])).rejects.toThrow();
  });

  it("rejects a name starting with '-' (zip argv-injection guard)", async () => {
    await fs.writeFile(path.join(root, "inside", "-TT"), "x");
    await expect(fsb.resolveZipSelection("inside", ["-TT"])).rejects.toThrow();
  });
});

describe("entry ops act on a symlink itself, never its target", () => {
  const exists = (p: string) => fs.lstat(p).then(() => true, () => false);

  it("deletePath removes a symlink, not the directory it points to", async () => {
    await fs.mkdir(path.join(root, "del-real"));
    await fs.writeFile(path.join(root, "del-real", "precious.txt"), "x");
    await fs.symlink(path.join(root, "del-real"), path.join(root, "del-link"));
    await fsb.deletePath("del-link");
    expect(await exists(path.join(root, "del-link"))).toBe(false);
    expect(await exists(path.join(root, "del-real", "precious.txt"))).toBe(true);
  });

  it("deletePath can remove a symlink pointing out of the jail", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-outside-"));
    try {
      await fs.writeFile(path.join(outside, "keep.txt"), "x");
      await fs.symlink(outside, path.join(root, "out-link"));
      await fsb.deletePath("out-link");
      expect(await exists(path.join(root, "out-link"))).toBe(false);
      expect(await exists(path.join(outside, "keep.txt"))).toBe(true);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it("renamePath renames the link and leaves its target in place", async () => {
    await fs.writeFile(path.join(root, "ren-target.txt"), "t");
    await fs.symlink(path.join(root, "ren-target.txt"), path.join(root, "ren-link"));
    await fsb.renamePath("ren-link", "ren-link2");
    expect(await exists(path.join(root, "ren-target.txt"))).toBe(true);
    expect((await fs.lstat(path.join(root, "ren-link2"))).isSymbolicLink()).toBe(true);
  });
});

describe("renamePath conflicts", () => {
  it("409s instead of silently overwriting an existing file", async () => {
    await fs.writeFile(path.join(root, "ra.txt"), "A");
    await fs.writeFile(path.join(root, "rb.txt"), "B-important");
    await expect(fsb.renamePath("ra.txt", "rb.txt")).rejects.toMatchObject({ status: 409 });
    expect(await fs.readFile(path.join(root, "rb.txt"), "utf8")).toBe("B-important");
  });

  it("renaming to its own name is a no-op", async () => {
    await fs.writeFile(path.join(root, "rself.txt"), "S");
    await expect(fsb.renamePath("rself.txt", "rself.txt")).resolves.toBeDefined();
    expect(await fs.readFile(path.join(root, "rself.txt"), "utf8")).toBe("S");
  });

  it("409s for case-variant hard links on a case-sensitive FS (both names really exist)", async () => {
    // On a case-insensitive FS photo.jpg would resolve to the source itself and
    // the rename is allowed; that path can't be exercised on the test FS.
    await fs.writeFile(path.join(root, "photo.JPG"), "P");
    await fs.link(path.join(root, "photo.JPG"), path.join(root, "photo.jpg"));
    await expect(fsb.renamePath("photo.JPG", "photo.jpg")).rejects.toMatchObject({ status: 409 });
  });

  it("409s for two hard links with different names (rename would silently no-op)", async () => {
    await fs.writeFile(path.join(root, "hl-a.txt"), "H");
    await fs.link(path.join(root, "hl-a.txt"), path.join(root, "hl-b.txt"));
    await expect(fsb.renamePath("hl-a.txt", "hl-b.txt")).rejects.toMatchObject({ status: 409 });
    expect(await fs.readFile(path.join(root, "hl-a.txt"), "utf8")).toBe("H");
  });

  it("400s when moving a folder into itself", async () => {
    await fs.mkdir(path.join(root, "rd", "sub"), { recursive: true });
    await expect(fsb.renamePath("rd", "rd/sub/rd")).rejects.toMatchObject({ status: 400 });
  });
});
