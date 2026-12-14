import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SmbShare } from "../services/samba.js";

// testparm / systemctl / exportfs are mocked; the config files are temp fixtures.
vi.mock("../util/exec.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../util/exec.js")>()),
  run: vi.fn(),
}));

let dir: string;
let smbConf: string;
let exportsFile: string;
let samba: typeof import("../services/samba.js");
let runMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-edit-"));
  smbConf = path.join(dir, "smb.conf");
  exportsFile = path.join(dir, "exports");
  process.env.SMB_CONF = smbConf;
  process.env.NFS_EXPORTS = exportsFile;
  vi.resetModules();
  samba = await import("../services/samba.js");
  runMock = (await import("../util/exec.js")).run as unknown as ReturnType<typeof vi.fn>;
  runMock.mockReset();
  runMock.mockResolvedValue({ stdout: "", stderr: "", code: 0 });
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
  delete process.env.SMB_CONF;
  delete process.env.NFS_EXPORTS;
  vi.resetModules();
});

const share = (name: string, p: string): SmbShare => ({
  name,
  path: p,
  readOnly: false,
  guestOk: false,
  validUsers: [],
  readList: [],
  recycle: false,
  timeMachine: false,
  managed: true,
});

describe("managed smb.conf markers", () => {
  it("editing/deleting share 'foo' never touches share 'foobar'", async () => {
    const foobar = samba.renderSmbBlock(share("foobar", "/mnt/foobar"));
    await fs.writeFile(smbConf, `[global]\n   workgroup = WG\n\n${foobar}\n`);

    await samba.upsertSmbShare(share("foo", "/mnt/foo"));
    await samba.upsertSmbShare(share("foo", "/mnt/foo2"));
    let content = await fs.readFile(smbConf, "utf8");
    expect(content).toContain(foobar);
    expect(content.match(/^\[foo\]$/gm)).toHaveLength(1);
    expect(content).toContain("path = /mnt/foo2");
    expect(content).not.toContain("path = /mnt/foo\n");

    await samba.deleteSmbShare("foo");
    content = await fs.readFile(smbConf, "utf8");
    expect(content.trimEnd()).toBe(`[global]\n   workgroup = WG\n\n${foobar}`);
    expect((await samba.listSmbShares()).map((s) => s.name)).toEqual(["foobar"]);

    // With foo gone, deleting it again is a 404 (foobar's markers don't count).
    await expect(samba.deleteSmbShare("foo")).rejects.toMatchObject({ status: 404 });
  });

  it("repeated create/delete does not accumulate blank lines", async () => {
    const base = `[global]\n   workgroup = WG\n`;
    await fs.writeFile(smbConf, base);
    for (let i = 0; i < 3; i++) {
      await samba.upsertSmbShare(share("tmp", "/mnt/tmp"));
      await samba.deleteSmbShare("tmp");
    }
    expect(await fs.readFile(smbConf, "utf8")).toBe(base);
  });
});

describe("/etc/exports editing", () => {
  const original = [
    "# /etc/exports: hand-written header",
    "/srv/a 10.0.0.1(rw) \\",
    "    10.0.0.2(ro)",
    "# comment between exports",
    "/srv/b *(ro,sync)",
    "",
  ].join("\n");

  it("joins backslash continuations when parsing", () => {
    const entries = samba.parseExports(original);
    expect(entries.map((e) => e.exp)).toEqual([
      { path: "/srv/a", clients: [{ host: "10.0.0.1", options: "rw" }, { host: "10.0.0.2", options: "ro" }] },
      { path: "/srv/b", clients: [{ host: "*", options: "ro,sync" }] },
    ]);
    expect(entries[0]).toMatchObject({ start: 1, end: 3 });
  });

  it("upsert rewrites only the target export, preserving comments and other lines", async () => {
    await fs.writeFile(exportsFile, original);
    await samba.upsertNfsExport({ path: "/srv/b", clients: [{ host: "10.0.0.0/24", options: "rw" }] });
    await samba.upsertNfsExport({ path: "/srv/c", clients: [{ host: "*", options: "" }] });
    expect(await fs.readFile(exportsFile, "utf8")).toBe(
      [
        "# /etc/exports: hand-written header",
        "/srv/a 10.0.0.1(rw) \\",
        "    10.0.0.2(ro)",
        "# comment between exports",
        "/srv/b 10.0.0.0/24(rw)",
        "/srv/c *",
        "",
      ].join("\n"),
    );
  });

  it("delete removes every physical line of a continued export", async () => {
    await fs.writeFile(exportsFile, original);
    await samba.deleteNfsExport("/srv/a");
    expect(await fs.readFile(exportsFile, "utf8")).toBe(
      ["# /etc/exports: hand-written header", "# comment between exports", "/srv/b *(ro,sync)", ""].join("\n"),
    );
    await expect(samba.deleteNfsExport("/srv/a")).rejects.toMatchObject({ status: 404 });
  });

  it("parses a bare path with no clients, so upsert replaces it instead of duplicating", async () => {
    await fs.writeFile(exportsFile, "/srv\n");
    expect(samba.parseExports("/srv\n").map((e) => e.exp)).toEqual([{ path: "/srv", clients: [] }]);
    await samba.upsertNfsExport({ path: "/srv", clients: [{ host: "*", options: "ro" }] });
    expect(await fs.readFile(exportsFile, "utf8")).toBe("/srv *(ro)\n");
  });

  it("a comment after a continuation line is not swallowed into the export", async () => {
    const content = ["/srv/a 10.0.0.1(rw) \\", "# keep me", "/srv/b *", ""].join("\n");
    const entries = samba.parseExports(content);
    expect(entries.map((e) => e.exp.path)).toEqual(["/srv/a", "/srv/b"]);
    expect(entries[0]).toMatchObject({ start: 0, end: 1 });
    await fs.writeFile(exportsFile, content);
    await samba.deleteNfsExport("/srv/a");
    expect(await fs.readFile(exportsFile, "utf8")).toBe(["# keep me", "/srv/b *", ""].join("\n"));
  });

  it("decodes \\040 escapes when matching and encodes spaces when writing", async () => {
    await fs.writeFile(exportsFile, "/srv/my\\040dir *(ro)\n");
    expect(samba.parseExports("/srv/my\\040dir *(ro)\n")[0]!.exp.path).toBe("/srv/my dir");
    await samba.upsertNfsExport({ path: "/srv/my dir", clients: [{ host: "*", options: "rw" }] });
    expect(await fs.readFile(exportsFile, "utf8")).toBe("/srv/my\\040dir *(rw)\n");
    await samba.deleteNfsExport("/srv/my dir");
    expect(await fs.readFile(exportsFile, "utf8")).toBe("");
  });

  it("restores the previous file when exportfs -ra fails", async () => {
    await fs.writeFile(exportsFile, original);
    runMock.mockRejectedValueOnce(new Error("bad option"));
    await expect(
      samba.upsertNfsExport({ path: "/srv/b", clients: [{ host: "x", options: "bogus" }] }),
    ).rejects.toThrow(/exportfs -ra failed/);
    expect(await fs.readFile(exportsFile, "utf8")).toBe(original);
  });
});

describe("share body schemas", () => {
  it("rejects backslashes in values written to smb.conf / exports", async () => {
    const { smbBodySchema, nfsBodySchema } = await import("../routes/shares.js");
    expect(smbBodySchema.safeParse({ name: "s", path: "/mnt/s", comment: "trailing\\" }).success).toBe(false);
    expect(smbBodySchema.safeParse({ name: "s", path: "/mnt/s\\" }).success).toBe(false);
    expect(nfsBodySchema.safeParse({ path: "/srv/x\\", clients: [{ host: "*" }] }).success).toBe(false);
    expect(smbBodySchema.safeParse({ name: "s", path: "/mnt/s", comment: "ok" }).success).toBe(true);
  });
});
