import { describe, it, expect } from "vitest";
import { parsePendingUpdates } from "../services/hostupdate.js";

// Captured `LC_ALL=C apt-get -s -q dist-upgrade` on a Proxmox host with a mix of
// Debian security updates, Proxmox repo updates, and one NEW package (the signed
// kernel, which has no [old-version] bracket). Trimmed to the interesting lines.
const SIMULATE = `Reading package lists...
Building dependency tree...
Reading state information...
Calculating upgrade...
The following NEW packages will be installed:
  proxmox-kernel-7.0.14-12-pve-signed
The following packages will be upgraded:
  bsdutils eject postfix proxmox-backup-client proxmox-kernel-7.0 zip
19 upgraded, 1 newly installed, 0 to remove and 0 not upgraded.
Inst bsdutils [1:2.41-5] (1:2.41.5-0+deb13u1 Debian-Security:13/stable-security [amd64])
Conf bsdutils (1:2.41.5-0+deb13u1 Debian-Security:13/stable-security [amd64])
Inst eject [2.41-5] (2.41.5-0+deb13u1 Debian-Security:13/stable-security [amd64]) []
Inst postfix [3.10.12-0+deb13u2] (3.10.13-0+deb13u1 Debian-Security:13/stable-security [amd64])
Inst proxmox-backup-client [4.2.3-1] (4.2.5-1 Proxmox Debian Repository:stable [amd64])
Inst proxmox-kernel-7.0.14-12-pve-signed (7.0.14-12 Proxmox Debian Repository:stable [amd64])
Inst proxmox-kernel-7.0 [7.0.14-11] (7.0.14-12 Proxmox Debian Repository:stable [amd64])
Inst zip [3.0-15] (3.0-15+deb13u1 Debian-Security:13/stable-security [amd64])
Conf zip (3.0-15+deb13u1 Debian-Security:13/stable-security [amd64])
`;

// An up-to-date host emits no Inst lines at all.
const UP_TO_DATE = `Reading package lists...
Building dependency tree...
Reading state information...
Calculating upgrade...
0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.
`;

describe("parsePendingUpdates", () => {
  it("reads one entry per Inst line, ignoring Conf lines", () => {
    const pending = parsePendingUpdates(SIMULATE);
    expect(pending.map((p) => p.name)).toEqual([
      "bsdutils",
      "eject",
      "postfix",
      "proxmox-backup-client",
      "proxmox-kernel-7.0.14-12-pve-signed",
      "proxmox-kernel-7.0",
      "zip",
    ]);
  });

  it("takes the candidate version, not the installed one", () => {
    const pending = parsePendingUpdates(SIMULATE);
    expect(pending.find((p) => p.name === "postfix")?.version).toBe("3.10.13-0+deb13u1");
    expect(pending.find((p) => p.name === "proxmox-kernel-7.0")?.version).toBe("7.0.14-12");
  });

  it("handles a newly-installed package with no [old-version] bracket", () => {
    const signed = parsePendingUpdates(SIMULATE).find(
      (p) => p.name === "proxmox-kernel-7.0.14-12-pve-signed",
    );
    expect(signed).toEqual({
      name: "proxmox-kernel-7.0.14-12-pve-signed",
      version: "7.0.14-12",
      security: false,
    });
  });

  it("flags only packages whose origin is a security archive", () => {
    const pending = parsePendingUpdates(SIMULATE);
    expect(pending.filter((p) => p.security).map((p) => p.name)).toEqual([
      "bsdutils",
      "eject",
      "postfix",
      "zip",
    ]);
  });

  it("does not treat a package merely named like security as a security update", () => {
    const pending = parsePendingUpdates(
      "Inst libsecurity-perl [1.0] (1.1 Debian:13/stable [amd64])\n",
    );
    expect(pending).toEqual([{ name: "libsecurity-perl", version: "1.1", security: false }]);
  });

  it("returns nothing for an up-to-date host", () => {
    expect(parsePendingUpdates(UP_TO_DATE)).toEqual([]);
  });
});
