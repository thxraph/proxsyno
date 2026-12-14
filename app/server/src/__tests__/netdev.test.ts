import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseNetDev } from "../services/system.js";

// A typical Proxmox host: nic0 + bond (eno1/eno2) under vmbr0, a VLAN on the
// bridge, and guest veth/tap ports — only nic0 and bond0 should be counted.
const PROC = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 500 5 0 0 0 0 0 0 500 5 0 0 0 0 0 0
  nic0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
  eno1: 300 3 0 0 0 0 0 0 400 4 0 0 0 0 0 0
  eno2: 300 3 0 0 0 0 0 0 400 4 0 0 0 0 0 0
 bond0: 600 6 0 0 0 0 0 0 800 8 0 0 0 0 0 0
 vmbr0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
vmbr0.20: 900 9 0 0 0 0 0 0 1900 19 0 0 0 0 0 0
veth200i0: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0
tap100i0: 100 1 0 0 0 0 0 0 100 1 0 0 0 0 0 0
`;

let sys: string;
beforeAll(async () => {
  sys = await fs.mkdtemp(path.join(os.tmpdir(), "netdev-"));
  const mk = (p: string) => fs.mkdir(path.join(sys, p), { recursive: true });
  for (const i of ["lo", "vmbr0/bridge", "vmbr0.20", "veth200i0", "tap100i0"]) await mk(i);
  await mk("nic0/device");
  await mk("eno1/device");
  await mk("eno1/bonding_slave");
  await mk("eno2/device");
  await mk("eno2/bonding_slave");
  await mk("bond0/bonding");
});
afterAll(() => fs.rm(sys, { recursive: true, force: true }));

describe("parseNetDev", () => {
  it("counts physical NICs and bonds once, skipping bridges/VLANs/veth/tap/slaves", async () => {
    const net = await parseNetDev(PROC, sys);
    expect([...net.keys()].sort()).toEqual(["bond0", "nic0"]);
    expect(net.get("nic0")).toEqual({ rx: 1000, tx: 2000 });
    expect(net.get("bond0")).toEqual({ rx: 600, tx: 800 });
  });
});
