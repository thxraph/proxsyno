import { describe, it, expect } from "vitest";
import { parseMdadmDetail } from "../services/storage.js";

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
  });
});
