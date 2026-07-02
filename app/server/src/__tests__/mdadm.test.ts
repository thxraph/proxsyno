import { describe, it, expect } from "vitest";
import {
  assessReplacementDevice,
  levelHasRedundancy,
  parseMdadmDetail,
  type BlockDevice,
} from "../services/storage.js";

// Captured `mdadm --detail /dev/md0` output for a raid1 with two active
// members and one hot spare.
const DETAIL = `/dev/md0:
           Version : 1.2
     Creation Time : Mon Jan  6 12:00:00 2026
        Raid Level : raid1
        Array Size : 976630464 (931.39 GiB 1000.07 GB)
     Used Dev Size : 976630464 (931.39 GiB 1000.07 GB)
      Raid Devices : 2
     Total Devices : 3
       Persistence : Superblock is persistent

       Update Time : Thu Jul  2 09:00:00 2026
             State : clean
    Active Devices : 2
   Working Devices : 3
    Failed Devices : 0
     Spare Devices : 1

    Number   Major   Minor   RaidDevice State
       0       8        1        0      active sync   /dev/sda1
       1       8       17        1      active sync   /dev/sdb1

       2       8       33        -      spare   /dev/sdc1
`;

describe("parseMdadmDetail", () => {
  it("extracts spare device basenames from the member table", () => {
    const d = parseMdadmDetail(DETAIL);
    expect(d.spares).toEqual(["sdc1"]);
  });

  it("parses array size (KiB → bytes), state and level", () => {
    const d = parseMdadmDetail(DETAIL);
    expect(d.sizeBytes).toBe(976630464 * 1024);
    expect(d.state).toBe("clean");
    expect(d.level).toBe("raid1");
  });

  it("returns no spares for an array with only active members", () => {
    const detail = DETAIL.replace(/\n\s+2\s+8\s+33.*spare.*\/dev\/sdc1\n/, "\n")
      .replace("Spare Devices : 1", "Spare Devices : 0")
      .replace("Total Devices : 3", "Total Devices : 2");
    const d = parseMdadmDetail(detail);
    expect(d.spares).toEqual([]);
  });

  it("collects multiple spares", () => {
    const detail = DETAIL.replace(
      "       2       8       33        -      spare   /dev/sdc1\n",
      "       2       8       33        -      spare   /dev/sdc1\n" +
        "       3       8       49        -      spare   /dev/sdd1\n",
    );
    const d = parseMdadmDetail(detail);
    expect(d.spares).toEqual(["sdc1", "sdd1"]);
  });

  it("is empty on garbage input", () => {
    const d = parseMdadmDetail("not mdadm output");
    expect(d.spares).toEqual([]);
    expect(d.sizeBytes).toBeUndefined();
    expect(d.members).toEqual([]);
  });

  it("parses the full member table and used dev size", () => {
    const d = parseMdadmDetail(DETAIL);
    expect(d.usedDevSizeBytes).toBe(976630464 * 1024);
    expect(d.members).toEqual([
      { slot: 0, state: "active sync", faulty: false, device: "sda1" },
      { slot: 1, state: "active sync", faulty: false, device: "sdb1" },
      { slot: -1, state: "spare", faulty: false, device: "sdc1" },
    ]);
  });

  it("parses faulty and removed members of a degraded array", () => {
    const degraded = `/dev/md0:
        Raid Level : raid5
        Array Size : 5860270080 (5588.79 GiB 6000.92 GB)
     Used Dev Size : 2930135040 (2794.39 GiB 3000.46 GB)
             State : clean, degraded

    Number   Major   Minor   RaidDevice State
       0       8       32        0      active sync   /dev/sdc
       -       0        0        1      removed
       3       8       80        2      faulty   /dev/sdf
`;
    const d = parseMdadmDetail(degraded);
    expect(d.members).toEqual([
      { slot: 0, state: "active sync", faulty: false, device: "sdc" },
      { slot: 1, state: "removed", faulty: false },
      { slot: 2, state: "faulty", faulty: true, device: "sdf" },
    ]);
  });
});

describe("levelHasRedundancy", () => {
  it("is true for mirrored/parity levels", () => {
    for (const l of ["raid1", "raid4", "raid5", "raid6", "raid10"]) {
      expect(levelHasRedundancy(l)).toBe(true);
    }
  });
  it("is false for striped/linear levels", () => {
    for (const l of ["raid0", "linear", "unknown"]) {
      expect(levelHasRedundancy(l)).toBe(false);
    }
  });
});

describe("assessReplacementDevice", () => {
  const bigEnough = 2_930_135_040 * 1024;

  it("accepts a clean, large-enough whole disk", () => {
    const dev: BlockDevice = { name: "sdx", sizeBytes: bigEnough, type: "disk" };
    expect(assessReplacementDevice(dev, bigEnough)).toEqual({ safe: true });
  });

  it("rejects a mounted disk (or a disk with a mounted partition)", () => {
    const dev: BlockDevice = {
      name: "sda",
      sizeBytes: bigEnough,
      type: "disk",
      children: [{ name: "sda1", sizeBytes: bigEnough, type: "part", mountpoint: "/mnt/backup" }],
    };
    const r = assessReplacementDevice(dev, bigEnough);
    expect(r.safe).toBe(false);
    expect(r.reason).toMatch(/mounted at \/mnt\/backup/);
  });

  it("rejects a disk backing LVM/ZFS/swap", () => {
    const dev: BlockDevice = {
      name: "sdb",
      sizeBytes: bigEnough,
      type: "disk",
      children: [{ name: "sdb1", sizeBytes: bigEnough, type: "part", fstype: "zfs_member" }],
    };
    const r = assessReplacementDevice(dev, bigEnough);
    expect(r.safe).toBe(false);
    expect(r.reason).toMatch(/zfs_member/);
  });

  it("rejects a disk smaller than one component", () => {
    const dev: BlockDevice = { name: "sdx", sizeBytes: 500 * 1024 ** 3, type: "disk" };
    const r = assessReplacementDevice(dev, bigEnough);
    expect(r.safe).toBe(false);
    expect(r.reason).toMatch(/too small/);
  });
});
