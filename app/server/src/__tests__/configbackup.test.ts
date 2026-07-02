import { describe, it, expect } from "vitest";
import { isSafeTarEntry, MANIFEST_NAME } from "../services/configbackup.js";

// Mirrors the prefixes derived from config in production (configDir + the two
// system files). The helper is pure, so we pass them explicitly.
const PREFIXES = ["etc/proxsyno", "etc/samba/smb.conf", "etc/exports"];

describe("isSafeTarEntry", () => {
  it("accepts the config dir entry itself and files under it", () => {
    expect(isSafeTarEntry("etc/proxsyno", PREFIXES)).toBe(true);
    expect(isSafeTarEntry("etc/proxsyno/", PREFIXES)).toBe(true);
    expect(isSafeTarEntry("etc/proxsyno/scrub.json", PREFIXES)).toBe(true);
    expect(isSafeTarEntry("etc/proxsyno/backup-runs/job.jsonl", PREFIXES)).toBe(true);
  });

  it("accepts the exact managed system files", () => {
    expect(isSafeTarEntry("etc/samba/smb.conf", PREFIXES)).toBe(true);
    expect(isSafeTarEntry("etc/exports", PREFIXES)).toBe(true);
  });

  it("accepts a leading ./ and collapses redundant slashes", () => {
    expect(isSafeTarEntry("./etc/proxsyno/twofactor.json", PREFIXES)).toBe(true);
    expect(isSafeTarEntry("etc/proxsyno//metrics.json", PREFIXES)).toBe(true);
  });

  it("accepts the manifest at the archive root", () => {
    expect(isSafeTarEntry(MANIFEST_NAME, PREFIXES)).toBe(true);
  });

  it("rejects absolute paths", () => {
    expect(isSafeTarEntry("/etc/proxsyno/scrub.json", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("/etc/passwd", PREFIXES)).toBe(false);
  });

  it("rejects .. traversal in any segment", () => {
    expect(isSafeTarEntry("etc/proxsyno/../../root/.ssh/authorized_keys", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("../etc/proxsyno/scrub.json", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("etc/../etc/proxsyno/x", PREFIXES)).toBe(false);
  });

  it("rejects entries outside the allowed prefixes", () => {
    expect(isSafeTarEntry("etc/passwd", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("etc/shadow", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("root/.bashrc", PREFIXES)).toBe(false);
    // A sibling with the same prefix string but not a real child.
    expect(isSafeTarEntry("etc/proxsyno-evil/x", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("etc/samba/smb.conf.bak", PREFIXES)).toBe(false);
  });

  it("rejects empty and NUL-bearing entries", () => {
    expect(isSafeTarEntry("", PREFIXES)).toBe(false);
    expect(isSafeTarEntry("etc/proxsyno/\0evil", PREFIXES)).toBe(false);
  });
});
