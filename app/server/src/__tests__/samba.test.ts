import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
// renderSmbBlock and hasUnmanagedSection are pure; safe to import statically.
import { renderSmbBlock, hasUnmanagedSection, parseDuBytes } from "../services/samba.js";
import type { SmbShare } from "../services/samba.js";

describe("renderSmbBlock", () => {
  it("renders a full managed block with markers, path, flags and valid users", () => {
    const share: SmbShare = {
      name: "media",
      path: "/mnt/media",
      comment: "Media",
      readOnly: false,
      guestOk: true,
      validUsers: ["alice", "bob"],
      readList: [],
      recycle: false,
      timeMachine: false,
      managed: true,
    };
    const out = renderSmbBlock(share);
    expect(out).toContain("# >>> proxsyno managed: media");
    expect(out).toContain("[media]");
    expect(out).toContain("path = /mnt/media");
    expect(out).toContain("read only = no");
    expect(out).toContain("guest ok = yes");
    expect(out).toContain("valid users = alice, bob");
    expect(out).toContain("# <<< proxsyno managed: media");
  });

  it("omits the 'valid users' line when validUsers is empty", () => {
    const share: SmbShare = {
      name: "public",
      path: "/mnt/public",
      readOnly: true,
      guestOk: false,
      validUsers: [],
      readList: [],
      recycle: false,
      timeMachine: false,
      managed: true,
    };
    const out = renderSmbBlock(share);
    expect(out).toContain("[public]");
    expect(out).not.toContain("valid users");
    expect(out).not.toContain("read list");
    expect(out).not.toContain("vfs objects");
  });

  it("renders a read list and a vfs_recycle block when set", () => {
    const share: SmbShare = {
      name: "docs",
      path: "/mnt/docs",
      readOnly: false,
      guestOk: false,
      validUsers: ["alice", "@staff"],
      readList: ["bob", "@interns"],
      recycle: true,
      timeMachine: false,
      managed: true,
    };
    const out = renderSmbBlock(share);
    expect(out).toContain("valid users = alice, @staff");
    expect(out).toContain("read list = bob, @interns");
    expect(out).toContain("vfs objects = recycle");
    expect(out).toContain("recycle:repository = .recycle");
    expect(out).toContain("recycle:keeptree = yes");
    expect(out).not.toContain("fruit");
  });

  it("renders a fruit VFS block when timeMachine is set", () => {
    const share: SmbShare = {
      name: "tm",
      path: "/mnt/tm",
      readOnly: false,
      guestOk: false,
      validUsers: [],
      readList: [],
      recycle: false,
      timeMachine: true,
      managed: true,
    };
    const out = renderSmbBlock(share);
    expect(out).toContain("vfs objects = catia fruit streams_xattr");
    expect(out).toContain("fruit:time machine = yes");
    expect(out).toContain("fruit:metadata = stream");
    expect(out).toContain("fruit:model = TimeCapsule");
    expect(out).not.toContain("recycle:repository");
  });

  it("merges recycle + timeMachine into a single vfs objects line", () => {
    const share: SmbShare = {
      name: "both",
      path: "/mnt/both",
      readOnly: false,
      guestOk: false,
      validUsers: [],
      readList: [],
      recycle: true,
      timeMachine: true,
      managed: true,
    };
    const out = renderSmbBlock(share);
    // Exactly one `vfs objects` line, carrying both feature's modules.
    const vfsLines = out.split("\n").filter((l) => /^\s*vfs objects\s*=/.test(l));
    expect(vfsLines).toEqual(["   vfs objects = catia fruit streams_xattr recycle"]);
    expect(out).toContain("fruit:time machine = yes");
    expect(out).toContain("recycle:repository = .recycle");
  });

  it("renders a proxsyno:quota-bytes comment when quotaBytes is set", () => {
    const out = renderSmbBlock({
      name: "q",
      path: "/mnt/q",
      readOnly: false,
      guestOk: false,
      validUsers: [],
      readList: [],
      recycle: false,
      timeMachine: false,
      quotaBytes: 5368709120,
      managed: true,
    });
    expect(out).toContain("# proxsyno:quota-bytes = 5368709120");
  });

  it("omits the quota comment when quotaBytes is 0 or undefined", () => {
    const none = renderSmbBlock({
      name: "q0",
      path: "/mnt/q0",
      readOnly: false,
      guestOk: false,
      validUsers: [],
      readList: [],
      recycle: false,
      timeMachine: false,
      quotaBytes: 0,
      managed: true,
    });
    expect(none).not.toContain("proxsyno:quota-bytes");
  });
});

describe("parseDuBytes", () => {
  it("parses the leading byte count from `du -sb` output", () => {
    expect(parseDuBytes("123456\t/mnt/media\n")).toBe(123456);
    expect(parseDuBytes("0\t/mnt/empty\n")).toBe(0);
    expect(parseDuBytes("  789  /mnt/x")).toBe(789);
  });

  it("throws on output without a leading number", () => {
    expect(() => parseDuBytes("du: cannot access '/nope'")).toThrow();
    expect(() => parseDuBytes("")).toThrow();
  });
});

describe("hasUnmanagedSection", () => {
  it("returns true for a plain [raid] section with no markers", () => {
    const content = ["[raid]", "   path = /mnt/raid", ""].join("\n");
    expect(hasUnmanagedSection(content, "raid")).toBe(true);
  });

  it("returns false when the [media] section sits inside proxsyno markers", () => {
    const content = renderSmbBlock({
      name: "media",
      path: "/mnt/media",
      readOnly: false,
      guestOk: false,
      validUsers: [],
      readList: [],
      recycle: false,
      timeMachine: false,
      managed: true,
    });
    expect(hasUnmanagedSection(content, "media")).toBe(false);
  });

  it("returns false when the section name is not present", () => {
    const content = ["[raid]", "   path = /mnt/raid"].join("\n");
    expect(hasUnmanagedSection(content, "nope")).toBe(false);
  });
});

// listSmbShares reads config.smbConfPath, which is frozen from SMB_CONF at the
// moment config.js is first evaluated. We must set SMB_CONF and vi.resetModules()
// so a fresh dynamic import re-reads the env against our fixture.
async function importSambaWith(smbConf: string): Promise<typeof import("../services/samba.js")> {
  process.env.SMB_CONF = smbConf;
  vi.resetModules();
  return import("../services/samba.js");
}

describe("listSmbShares (via SMB_CONF fixture)", () => {
  let dir: string;
  let tmpFile: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-smb-"));
    tmpFile = path.join(dir, "smb.conf");

    const managedMedia = renderSmbBlock({
      name: "media",
      path: "/mnt/media",
      comment: "Media library",
      readOnly: false,
      guestOk: true,
      validUsers: [],
      readList: [],
      recycle: true,
      timeMachine: true,
      quotaBytes: 10737418240,
      managed: true,
    });

    const content = [
      "[global]",
      "   workgroup = WORKGROUP",
      "",
      "[homes]",
      "   browseable = no",
      "",
      "[printers]",
      "   path = /var/spool/samba",
      "",
      "[raid]",
      "   path = /mnt/raid",
      "   comment = RAID array",
      "   valid users = alice",
      "   read list = bob, @interns",
      "   read only = no",
      "",
      managedMedia,
      "",
    ].join("\n");

    await fs.writeFile(tmpFile, content, "utf8");
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
    delete process.env.SMB_CONF;
    vi.resetModules();
  });

  it("returns only the non-special shares (raid + media), not global/homes/printers", async () => {
    const { listSmbShares } = await importSambaWith(tmpFile);
    const shares = await listSmbShares();
    const names = shares.map((s) => s.name).sort();
    expect(names).toEqual(["media", "raid"]);
  });

  it("flags managed vs unmanaged and parses fields correctly", async () => {
    const { listSmbShares } = await importSambaWith(tmpFile);
    const shares = await listSmbShares();
    const raid = shares.find((s) => s.name === "raid")!;
    const media = shares.find((s) => s.name === "media")!;

    expect(raid.managed).toBe(false);
    expect(media.managed).toBe(true);
    expect(raid.path).toBe("/mnt/raid");
    expect(raid.validUsers).toEqual(["alice"]);
    expect(raid.readList).toEqual(["bob", "@interns"]);
    expect(raid.recycle).toBe(false);
    expect(raid.timeMachine).toBe(false);
    // The managed media block was rendered with recycle + Time Machine enabled.
    expect(media.recycle).toBe(true);
    expect(media.timeMachine).toBe(true);
    // Soft quota round-trips via the proxsyno:quota-bytes comment.
    expect(media.quotaBytes).toBe(10737418240);
    // Unmanaged shares carry no quota comment.
    expect(raid.quotaBytes).toBeUndefined();
  });

  it("treats 'writable = yes' as the inverse of read only (readOnly === false)", async () => {
    const wdir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-smb-w-"));
    const wfile = path.join(wdir, "smb.conf");
    await fs.writeFile(
      wfile,
      ["[scratch]", "   path = /mnt/scratch", "   writable = yes", ""].join("\n"),
      "utf8",
    );
    try {
      const { listSmbShares } = await importSambaWith(wfile);
      const shares = await listSmbShares();
      const scratch = shares.find((s) => s.name === "scratch")!;
      expect(scratch).toBeDefined();
      expect(scratch.readOnly).toBe(false);
    } finally {
      await fs.rm(wdir, { recursive: true, force: true });
    }
  });
});
