import { describe, it, expect } from "vitest";
import {
  parseZpoolStatus,
  parseBtrfsShow,
  parseBtrfsScrubStatus,
} from "../services/storage.js";

// ---------------------------------------------------------------------------
// zpool status
// ---------------------------------------------------------------------------

// Captured `zpool status tank` for a healthy mirror with a completed scrub.
const ZPOOL_HEALTHY = `  pool: tank
 state: ONLINE
  scan: scrub repaired 0B in 00:12:34 with 0 errors on Sun Jul  1 03:12:34 2026
config:

	NAME        STATE     READ WRITE CKSUM
	tank        ONLINE       0     0     0
	  mirror-0  ONLINE       0     0     0
	    sda     ONLINE       0     0     0
	    sdb     ONLINE       0     0     0

errors: No known data errors
`;

const ZPOOL_SCRUBBING = `  pool: tank
 state: ONLINE
  scan: scrub in progress since Sun Jul  1 03:00:00 2026
	1.23T scanned at 500M/s, 800G issued at 200M/s, 2.00T total
	0B repaired, 40.00% done, 00:30:00 to go
config:

	NAME        STATE     READ WRITE CKSUM
	tank        ONLINE       0     0     0
	  raidz1-0  ONLINE       0     0     0
	    sda     ONLINE       0     0     0
	    sdb     ONLINE       0     0     0
	    sdc     ONLINE       0     0     0

errors: No known data errors
`;

const ZPOOL_DEGRADED = `  pool: tank
 state: DEGRADED
  scan: resilver in progress since Sun Jul  1 04:00:00 2026
	500G scanned, 12.50% done
config:

	NAME        STATE     READ WRITE CKSUM
	tank        DEGRADED     0     0     0
	  mirror-0  DEGRADED     0     0     0
	    sda     ONLINE       0     0     0
	    sdb     FAULTED      3     0     0  too many errors

errors: No known data errors
`;

const ZPOOL_NONE = `  pool: tank
 state: ONLINE
  scan: none requested
config:

	NAME        STATE     READ WRITE CKSUM
	tank        ONLINE       0     0     0

errors: No known data errors
`;

describe("parseZpoolStatus", () => {
  it("parses a completed scrub (date, zero errors, finished state)", () => {
    const s = parseZpoolStatus(ZPOOL_HEALTHY);
    expect(s.scrub.state).toBe("finished");
    expect(s.scrub.errors).toBe(0);
    expect(s.scrub.completedMs).toBe(Date.parse("Sun Jul 1 03:12:34 2026"));
    expect(s.errors).toBe("No known data errors");
  });

  it("parses the vdev config tree with depths and counters", () => {
    const s = parseZpoolStatus(ZPOOL_HEALTHY);
    expect(s.vdevs).toEqual([
      { name: "tank", state: "ONLINE", read: 0, write: 0, cksum: 0, depth: 0 },
      { name: "mirror-0", state: "ONLINE", read: 0, write: 0, cksum: 0, depth: 1 },
      { name: "sda", state: "ONLINE", read: 0, write: 0, cksum: 0, depth: 2 },
      { name: "sdb", state: "ONLINE", read: 0, write: 0, cksum: 0, depth: 2 },
    ]);
  });

  it("parses an in-progress scrub with percent done", () => {
    const s = parseZpoolStatus(ZPOOL_SCRUBBING);
    expect(s.scrub.state).toBe("scrubbing");
    expect(s.scrub.progressPct).toBe(40);
    expect(s.scrub.completedMs).toBeUndefined();
  });

  it("parses an in-progress resilver and a faulted leaf vdev", () => {
    const s = parseZpoolStatus(ZPOOL_DEGRADED);
    expect(s.scrub.state).toBe("resilvering");
    expect(s.scrub.progressPct).toBe(12.5);
    const faulted = s.vdevs.find((v) => v.name === "sdb");
    expect(faulted).toMatchObject({ state: "FAULTED", read: 3 });
  });

  it("reports 'none' when no scrub has ever run", () => {
    const s = parseZpoolStatus(ZPOOL_NONE);
    expect(s.scrub.state).toBe("none");
    expect(s.vdevs).toHaveLength(1);
    expect(s.vdevs[0]).toMatchObject({ name: "tank", depth: 0 });
  });

  it("is empty on garbage input", () => {
    const s = parseZpoolStatus("not zpool output");
    expect(s.scrub.state).toBe("none");
    expect(s.vdevs).toEqual([]);
    expect(s.errors).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// btrfs filesystem show --raw
// ---------------------------------------------------------------------------

const BTRFS_SHOW = `Label: 'data'  uuid: 550e8400-e29b-41d4-a716-446655440000
	Total devices 2 FS bytes used 1352914698240
	devid    1 size 4000787030016 used 1649267441664 path /dev/sdc
	devid    2 size 4000787030016 used 1649267441664 path /dev/sdd

Label: none  uuid: 11111111-2222-3333-4444-555555555555
	Total devices 1 FS bytes used 10737418240
	devid    1 size 250059350016 used 21474836480 path /dev/sde1
`;

describe("parseBtrfsShow", () => {
  it("parses a labelled multi-device filesystem (bytes summed)", () => {
    const fss = parseBtrfsShow(BTRFS_SHOW);
    expect(fss).toHaveLength(2);
    const data = fss[0]!;
    expect(data.label).toBe("data");
    expect(data.uuid).toBe("550e8400-e29b-41d4-a716-446655440000");
    expect(data.usedBytes).toBe(1352914698240);
    expect(data.sizeBytes).toBe(4000787030016 * 2);
    expect(data.devices).toEqual([
      { devid: 1, sizeBytes: 4000787030016, usedBytes: 1649267441664, path: "/dev/sdc" },
      { devid: 2, sizeBytes: 4000787030016, usedBytes: 1649267441664, path: "/dev/sdd" },
    ]);
  });

  it("omits the label for an unlabelled ('none') filesystem", () => {
    const fss = parseBtrfsShow(BTRFS_SHOW);
    const unlabelled = fss[1]!;
    expect(unlabelled.label).toBeUndefined();
    expect(unlabelled.devices).toHaveLength(1);
    expect(unlabelled.sizeBytes).toBe(250059350016);
  });

  it("is empty on garbage input", () => {
    expect(parseBtrfsShow("not btrfs output")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// btrfs scrub status
// ---------------------------------------------------------------------------

const BTRFS_SCRUB_FINISHED = `UUID:             550e8400-e29b-41d4-a716-446655440000
Scrub started:    Sun Jul  1 03:00:00 2026
Status:           finished
Duration:         0:12:34
Total to scrub:   1.23TiB
Rate:             100.00MiB/s
Error summary:    no errors found
`;

const BTRFS_SCRUB_RUNNING = `UUID:             550e8400-e29b-41d4-a716-446655440000
Scrub started:    Sun Jul  1 03:00:00 2026
Status:           running
Duration:         0:01:00
Time left:        0:10:00
Total to scrub:   1.23TiB
Bytes scrubbed:   120.00GiB  (9.51%)
Rate:             100.00MiB/s
Error summary:    no errors found
`;

const BTRFS_SCRUB_ERRORS = `UUID:             550e8400-e29b-41d4-a716-446655440000
Scrub started:    Sun Jul  1 03:00:00 2026
Status:           finished
Duration:         0:12:34
Error summary:    read: 3, csum: 12
`;

describe("parseBtrfsScrubStatus", () => {
  it("parses a finished, clean scrub", () => {
    const s = parseBtrfsScrubStatus(BTRFS_SCRUB_FINISHED);
    expect(s.state).toBe("finished");
    expect(s.hasErrors).toBe(false);
    expect(s.errorSummary).toBe("no errors found");
    expect(s.startedMs).toBe(Date.parse("Sun Jul 1 03:00:00 2026"));
  });

  it("parses a running scrub", () => {
    const s = parseBtrfsScrubStatus(BTRFS_SCRUB_RUNNING);
    expect(s.state).toBe("running");
  });

  it("flags a scrub that found errors", () => {
    const s = parseBtrfsScrubStatus(BTRFS_SCRUB_ERRORS);
    expect(s.state).toBe("finished");
    expect(s.hasErrors).toBe(true);
    expect(s.errorSummary).toBe("read: 3, csum: 12");
  });

  it("parses the older prose format ('with N errors')", () => {
    const legacy = `scrub status for 550e8400-e29b-41d4-a716-446655440000
	scrub started at Sun Jul  1 03:00:00 2026 and finished after 00:12:34
	total bytes scrubbed: 1.23TiB with 0 errors`;
    const s = parseBtrfsScrubStatus(legacy);
    expect(s.state).toBe("finished");
    expect(s.hasErrors).toBe(false);
    expect(s.startedMs).toBe(Date.parse("Sun Jul 1 03:00:00 2026"));
  });
});
