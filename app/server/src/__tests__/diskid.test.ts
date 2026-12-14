import { describe, it, expect } from "vitest";
import {
  DISK_ID_RE,
  keyDevicePath,
  mapStableIds,
  pickStableId,
  planKeyMigration,
} from "../services/diskid.js";

describe("pickStableId", () => {
  it("prefers wwn over ata/scsi", () => {
    expect(
      pickStableId([
        "scsi-350014ee25f9e9b5a",
        "ata-WDC_WD30EFRX-68EUZN0_WD-WCC4N1311578",
        "wwn-0x50014ee25f9e9b5a",
      ]),
    ).toBe("wwn-0x50014ee25f9e9b5a");
  });

  it("falls back to ata model_serial without a wwn", () => {
    expect(pickStableId(["scsi-SATA_X_1", "ata-X_1"])).toBe("ata-X_1");
  });

  it("prefers nvme model_serial over eui and the namespace-suffixed variant", () => {
    expect(
      pickStableId(["nvme-eui.0025385b71b07e2f", "nvme-Samsung_SSD_970_S123_1", "nvme-Samsung_SSD_970_S123"]),
    ).toBe("nvme-Samsung_SSD_970_S123");
  });

  it("ignores partitions and unsafe names", () => {
    expect(pickStableId(["wwn-0x5000-part1", "ata-bad name", "ata-x%i", "md-uuid-1"])).toBeUndefined();
  });
});

describe("DISK_ID_RE", () => {
  it("accepts real by-id names", () => {
    expect(DISK_ID_RE.test("wwn-0x50014ee25f9e9b5a")).toBe(true);
    expect(DISK_ID_RE.test("ata-Crucial_CT275MX300SSD1_17421943C340")).toBe(true);
    expect(DISK_ID_RE.test("nvme-eui.0025385b71b07e2f")).toBe(true);
  });

  it("rejects kernel names, traversal and unit-unsafe characters", () => {
    for (const bad of ["sda", "wwn-", "wwn-a/b", "ata-../../sda", "ata-a b", "ata-a%n", "ata-a\\x20", "dm-name-x", "ata-a@b"]) {
      expect(DISK_ID_RE.test(bad), bad).toBe(false);
    }
  });
});

describe("mapStableIds / keyDevicePath", () => {
  it("maps kernel names to their preferred id from by-id links", () => {
    const ids = mapStableIds([
      { name: "ata-A_1", target: "../../sda" },
      { name: "wwn-0x1", target: "../../sda" },
      { name: "wwn-0x1-part1", target: "../../sda1" },
      { name: "ata-B_2", target: "../../sdb" },
      { name: "md-uuid-x", target: "../../md0" },
    ]);
    expect(Object.fromEntries(ids)).toEqual({ sda: "wwn-0x1", sdb: "ata-B_2" });
  });

  it("resolves a key to a device path", () => {
    expect(keyDevicePath("wwn-0x1")).toBe("/dev/disk/by-id/wwn-0x1");
    expect(keyDevicePath("vda")).toBe("/dev/vda");
  });
});

describe("planKeyMigration", () => {
  const ids = new Map([
    ["sda", "wwn-0xa"],
    ["sdb", "wwn-0xb"],
  ]);
  const keepExisting = (e: number) => e;

  it("moves present kernel-name keys onto their stable id", () => {
    const plan = planKeyMigration({ sda: 1, sdb: 2 }, ids, ["sda", "sdb"], keepExisting);
    expect(plan.map).toEqual({ "wwn-0xa": 1, "wwn-0xb": 2 });
    expect(plan.moved).toEqual([
      ["sda", "wwn-0xa"],
      ["sdb", "wwn-0xb"],
    ]);
    expect(plan.absent).toEqual([]);
  });

  it("keeps id keys, keeps id-less present disks, reports absent ones", () => {
    const plan = planKeyMigration({ "wwn-0xz": 9, vda: 3, sdg: 4 }, ids, ["sda", "vda"], keepExisting);
    expect(plan.map).toEqual({ "wwn-0xz": 9, vda: 3 });
    expect(plan.absent).toEqual(["sdg"]);
  });

  it("merges a legacy entry into an existing id entry", () => {
    const plan = planKeyMigration({ "wwn-0xa": 1, sda: 2 }, ids, ["sda"], (e, l) => e + l);
    expect(plan.map).toEqual({ "wwn-0xa": 3 });
  });
});
