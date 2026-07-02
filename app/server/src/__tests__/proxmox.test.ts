import { describe, it, expect } from "vitest";
import { buildVmCreateArgs, type CreateVmInput } from "../services/proxmox.js";

const base: CreateVmInput = {
  name: "web01",
  cores: 2,
  memoryMB: 2048,
  diskGB: 32,
  storage: "local-lvm",
  bridge: "vmbr0",
};

// Pull the value that follows a given `--flag` in the argv, or undefined.
function argOf(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

describe("buildVmCreateArgs", () => {
  it("builds the base qm create argv without cloud-init", () => {
    const args = buildVmCreateArgs(100, base);
    expect(args.slice(0, 2)).toEqual(["create", "100"]);
    expect(argOf(args, "--name")).toBe("web01");
    expect(argOf(args, "--scsi0")).toBe("local-lvm:32");
    expect(argOf(args, "--net0")).toBe("virtio,bridge=vmbr0");
    expect(argOf(args, "--boot")).toBe("order=scsi0");
    // Cloud-init flags omitted when unset.
    expect(args).not.toContain("--ciuser");
    expect(args).not.toContain("--sshkeys");
    expect(args).not.toContain("--ipconfig0");
  });

  it("appends cloud-init flags and URL-encodes sshkeys", () => {
    const args = buildVmCreateArgs(101, {
      ...base,
      ciuser: "ubuntu",
      sshkeys: "ssh-ed25519 AAAAC3Nz key@host",
      ipconfig0: "ip=192.168.1.50/24,gw=192.168.1.1",
    });
    expect(argOf(args, "--ciuser")).toBe("ubuntu");
    expect(argOf(args, "--sshkeys")).toBe("ssh-ed25519%20AAAAC3Nz%20key%40host");
    expect(argOf(args, "--ipconfig0")).toBe("ip=192.168.1.50/24,gw=192.168.1.1");
  });

  it("includes the ISO cdrom + boot order when isoVolid is set", () => {
    const args = buildVmCreateArgs(102, { ...base, isoVolid: "local:iso/debian.iso" });
    expect(argOf(args, "--ide2")).toBe("local:iso/debian.iso,media=cdrom");
    expect(argOf(args, "--boot")).toBe("order=scsi0;ide2");
  });
});
