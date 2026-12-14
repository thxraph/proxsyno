import { describe, it, expect } from "vitest";
import {
  buildLxcCreateArgs,
  buildRestoreArgs,
  buildVmCreateArgs,
  parseBackupList,
  type CreateLxcInput,
  type CreateVmInput,
  type RestoreInput,
} from "../services/proxmox.js";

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
    expect(args).not.toContain("--ide0");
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
    // A cloud-init drive is attached on the disk storage.
    expect(argOf(args, "--ide0")).toBe("local-lvm:cloudinit");
  });

  it("attaches the cloud-init drive alongside an ISO without bus clash", () => {
    const args = buildVmCreateArgs(103, { ...base, isoVolid: "local:iso/x.iso", ciuser: "u" });
    expect(argOf(args, "--ide0")).toBe("local-lvm:cloudinit");
    expect(argOf(args, "--ide2")).toBe("local:iso/x.iso,media=cdrom");
  });

  it("includes the ISO cdrom + boot order when isoVolid is set", () => {
    const args = buildVmCreateArgs(102, { ...base, isoVolid: "local:iso/debian.iso" });
    expect(argOf(args, "--ide2")).toBe("local:iso/debian.iso,media=cdrom");
    expect(argOf(args, "--boot")).toBe("order=scsi0;ide2");
  });
});

describe("buildLxcCreateArgs", () => {
  const lxc: CreateLxcInput = {
    hostname: "ct01",
    templateVolid: "local:vztmpl/debian-12.tar.zst",
    cores: 2,
    memoryMB: 1024,
    diskGB: 8,
    storage: "local-lvm",
    bridge: "vmbr0",
    password: "s3cr3t-pw",
    unprivileged: true,
    startOnCreate: false,
  };

  it("builds the base pct create argv", () => {
    const args = buildLxcCreateArgs(200, lxc);
    expect(args.slice(0, 3)).toEqual(["create", "200", "local:vztmpl/debian-12.tar.zst"]);
    expect(argOf(args, "--hostname")).toBe("ct01");
    expect(argOf(args, "--rootfs")).toBe("local-lvm:8");
    expect(argOf(args, "--net0")).toBe("name=eth0,bridge=vmbr0,ip=dhcp");
    expect(argOf(args, "--unprivileged")).toBe("1");
  });

  it("keeps the root password OUT of argv (it's fed over stdin instead)", () => {
    const args = buildLxcCreateArgs(200, lxc);
    // The flag is present but empty; the real secret never appears on the argv.
    expect(argOf(args, "--password")).toBe("");
    expect(args).not.toContain("s3cr3t-pw");
  });

  it("omits --unprivileged for a privileged container", () => {
    const args = buildLxcCreateArgs(201, { ...lxc, unprivileged: false });
    expect(args).not.toContain("--unprivileged");
  });
});

describe("parseBackupList", () => {
  it("maps pvesm volumes and sorts newest-first by ctime", () => {
    const rows = [
      { volid: "local:backup/vzdump-qemu-100-a.vma.zst", format: "vma.zst", size: 100, ctime: 10, vmid: 100 },
      { volid: "local:backup/vzdump-lxc-101-b.tar.zst", format: "tar.zst", size: 200, ctime: 20, vmid: "101" },
    ];
    const out = parseBackupList(rows);
    expect(out.map((b) => b.volid)).toEqual([
      "local:backup/vzdump-lxc-101-b.tar.zst",
      "local:backup/vzdump-qemu-100-a.vma.zst",
    ]);
    expect(out[0]).toEqual({
      volid: "local:backup/vzdump-lxc-101-b.tar.zst",
      format: "tar.zst",
      sizeBytes: 200,
      ctime: 20,
      vmid: 101, // coerced from string
    });
  });

  it("drops rows without a usable volid and omits absent/zero vmid", () => {
    const out = parseBackupList([
      { format: "vma.zst", size: 5, ctime: 1 }, // no volid → dropped
      { volid: "local:backup/orphan.vma.zst", ctime: 2 }, // no vmid → omitted
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.volid).toBe("local:backup/orphan.vma.zst");
    expect(out[0]?.vmid).toBeUndefined();
    expect(out[0]?.format).toBe("");
    expect(out[0]?.sizeBytes).toBe(0);
  });

  it("returns [] for non-array input", () => {
    expect(parseBackupList(null)).toEqual([]);
    expect(parseBackupList({})).toEqual([]);
  });
});

describe("buildRestoreArgs", () => {
  const base: RestoreInput = {
    volid: "local:backup/vzdump-qemu-100.vma.zst",
    storage: "local-lvm",
    vmid: 200,
    type: "qemu",
  };

  it("builds a qmrestore command for QEMU (volid before vmid)", () => {
    expect(buildRestoreArgs(base)).toEqual({
      bin: "qmrestore",
      args: ["local:backup/vzdump-qemu-100.vma.zst", "200", "--storage", "local-lvm"],
    });
  });

  it("builds a `pct restore` command for LXC (vmid before volid)", () => {
    const out = buildRestoreArgs({
      ...base,
      type: "lxc",
      volid: "local:backup/vzdump-lxc-101.tar.zst",
    });
    expect(out).toEqual({
      bin: "pct",
      args: ["restore", "200", "local:backup/vzdump-lxc-101.tar.zst", "--storage", "local-lvm"],
    });
  });

  it("appends --force only when force is set", () => {
    expect(buildRestoreArgs(base).args).not.toContain("--force");
    expect(buildRestoreArgs({ ...base, force: true }).args).toContain("--force");
    expect(buildRestoreArgs({ ...base, type: "lxc", force: true }).args.at(-1)).toBe("--force");
  });
});
