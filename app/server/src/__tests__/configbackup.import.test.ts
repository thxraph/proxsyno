import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

// importConfigArchive restores into config.configDir / smbConfPath / nfsExportsPath,
// frozen from env when config.js is first evaluated: point them at a temp tree
// and reset modules BEFORE the dynamic import.
let base: string;
let configDir: string;
let smbConf: string;
let exportsFile: string;
let cb: typeof import("../services/configbackup.js");

const rel = (abs: string) => path.relative("/", abs);

/**
 * Build a .tar.gz like the exporter does: `members` (absolute host paths) are
 * staged by `build` and archived relative to "/" with no parent-dir entries.
 */
async function makeArchive(members: string[], build: (stage: string) => Promise<void>): Promise<string> {
  const stage = await fs.mkdtemp(path.join(base, "stage-"));
  await build(stage);
  const out = path.join(base, `a-${Date.now()}-${Math.random()}.tgz`);
  execFileSync("tar", ["-czf", out, "-C", stage, ...members.map(rel)]);
  return out;
}

/** Path inside a staging dir that mirrors `abs` (relative to "/"). */
const staged = (stage: string, abs: string) => path.join(stage, rel(abs));

beforeAll(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-cbimport-"));
  configDir = path.join(base, "etc", "pxs");
  smbConf = path.join(base, "etc", "smb.conf");
  exportsFile = path.join(base, "etc", "exports");
  process.env.PROXSYNO_CONFIG_DIR = configDir;
  process.env.SMB_CONF = smbConf;
  process.env.NFS_EXPORTS = exportsFile;
  vi.resetModules();
  cb = await import("../services/configbackup.js");
});

afterAll(async () => {
  await fs.rm(base, { recursive: true, force: true });
  delete process.env.PROXSYNO_CONFIG_DIR;
  delete process.env.SMB_CONF;
  delete process.env.NFS_EXPORTS;
  vi.resetModules();
});

beforeEach(async () => {
  await fs.rm(path.join(base, "etc"), { recursive: true, force: true });
  await fs.mkdir(configDir, { recursive: true });
  await fs.writeFile(path.join(configDir, "state.json"), "ORIGINAL");
  await fs.writeFile(smbConf, "ORIGINAL-SMB");
});

describe("importConfigArchive shape validation", () => {
  it("restores a well-formed archive", async () => {
    const tgz = await makeArchive([configDir, smbConf], async (st) => {
      await fs.mkdir(staged(st, configDir), { recursive: true });
      await fs.writeFile(path.join(staged(st, configDir), "state.json"), "NEW");
      await fs.writeFile(staged(st, smbConf), "NEW-SMB");
    });
    const r = await cb.importConfigArchive(tgz);
    expect(r.restored).toEqual([configDir, smbConf]);
    expect(await fs.readFile(path.join(configDir, "state.json"), "utf8")).toBe("NEW");
    expect(await fs.readFile(smbConf, "utf8")).toBe("NEW-SMB");
  });

  it("400s when the config dir is a regular file, leaving the live config intact", async () => {
    const tgz = await makeArchive([configDir], async (st) => {
      await fs.mkdir(path.dirname(staged(st, configDir)), { recursive: true });
      await fs.writeFile(staged(st, configDir), "not a dir");
    });
    await expect(cb.importConfigArchive(tgz)).rejects.toMatchObject({ status: 400 });
    expect(await fs.readFile(path.join(configDir, "state.json"), "utf8")).toBe("ORIGINAL");
  });

  it("400s when smb.conf is a directory, before the config dir is replaced", async () => {
    const tgz = await makeArchive([configDir, smbConf], async (st) => {
      await fs.mkdir(staged(st, configDir), { recursive: true });
      await fs.writeFile(path.join(staged(st, configDir), "state.json"), "NEW");
      await fs.mkdir(staged(st, smbConf), { recursive: true });
      await fs.writeFile(path.join(staged(st, smbConf), "x"), "y");
    });
    await expect(cb.importConfigArchive(tgz)).rejects.toMatchObject({ status: 400 });
    expect(await fs.readFile(path.join(configDir, "state.json"), "utf8")).toBe("ORIGINAL");
    expect(await fs.readFile(smbConf, "utf8")).toBe("ORIGINAL-SMB");
  });

  it("rolls back the config dir if a later restore step fails", async () => {
    // exports' parent is a FILE, so restoring exports fails after configDir swapped.
    const blocker = path.join(base, "blocker");
    await fs.writeFile(blocker, "");
    process.env.NFS_EXPORTS = path.join(blocker, "exports");
    vi.resetModules();
    const cb2 = await import("../services/configbackup.js");
    const tgz = await makeArchive([configDir, process.env.NFS_EXPORTS], async (st) => {
      await fs.mkdir(staged(st, configDir), { recursive: true });
      await fs.writeFile(path.join(staged(st, configDir), "state.json"), "NEW");
      await fs.mkdir(path.dirname(staged(st, process.env.NFS_EXPORTS!)), { recursive: true });
      await fs.writeFile(staged(st, process.env.NFS_EXPORTS!), "NEW-EXPORTS");
    });
    try {
      await expect(cb2.importConfigArchive(tgz)).rejects.toThrow();
      expect(await fs.readFile(path.join(configDir, "state.json"), "utf8")).toBe("ORIGINAL");
      expect((await fs.readdir(path.dirname(configDir))).filter((n) => n.includes(".bak-"))).toEqual([]);
    } finally {
      process.env.NFS_EXPORTS = exportsFile;
      vi.resetModules();
    }
  });
});
