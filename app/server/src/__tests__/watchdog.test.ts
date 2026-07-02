import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// setWatchdog runs `systemctl daemon-reload` — mock the exec layer so tests
// never touch the real host. SYSTEMD_DIR points the drop-ins at a temp dir.
let dir: string;
let wd: typeof import("../services/watchdog.js");
const runMock = vi.fn(async () => ({ stdout: "", stderr: "", code: 0 }));

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-wd-"));
  process.env.SYSTEMD_DIR = dir;
  vi.resetModules();
  vi.doMock("../util/exec.js", () => ({ run: runMock }));
  wd = await import("../services/watchdog.js");
});

afterAll(async () => {
  vi.doUnmock("../util/exec.js");
  vi.resetModules();
  await fs.rm(dir, { recursive: true, force: true });
  delete process.env.SYSTEMD_DIR;
});

beforeEach(async () => {
  runMock.mockClear();
  // Wipe any drop-in dirs between tests.
  for (const e of await fs.readdir(dir)) await fs.rm(path.join(dir, e), { recursive: true, force: true });
});

describe("isValidUnit", () => {
  it("accepts real systemd unit names", () => {
    for (const u of ["sshd", "pveproxy", "getty@tty1", "foo-bar_baz.mount"]) {
      expect(wd.isValidUnit(u)).toBe(true);
    }
  });
  it("rejects path-escaping / malformed names", () => {
    for (const u of ["../etc", "a/b", "a b", "", "-leading", "x".repeat(200)]) {
      expect(wd.isValidUnit(u)).toBe(false);
    }
  });
});

describe("renderDropin", () => {
  it("renders a restart-on-failure block with the given RestartSec", () => {
    const out = wd.renderDropin(7);
    expect(out).toContain("[Service]");
    expect(out).toContain("Restart=on-failure");
    expect(out).toContain("RestartSec=7");
  });
});

describe("setWatchdog / listWatchdogUnits", () => {
  it("enabling writes the drop-in and daemon-reloads", async () => {
    const st = await wd.setWatchdog("sshd", true);
    expect(st).toEqual({ unit: "sshd", enabled: true });
    const file = path.join(dir, "sshd.service.d", "proxsyno-restart.conf");
    expect((await fs.readFile(file, "utf8")).length).toBeGreaterThan(0);
    expect(runMock).toHaveBeenCalledWith("systemctl", ["daemon-reload"]);
    expect(await wd.listWatchdogUnits()).toEqual(["sshd"]);
  });

  it("disabling removes the drop-in", async () => {
    await wd.setWatchdog("sshd", true);
    await wd.setWatchdog("sshd", false);
    expect(await wd.listWatchdogUnits()).toEqual([]);
  });

  it("only lists units with a proxsyno drop-in", async () => {
    // A foreign .d dir without our marker must not be reported.
    await fs.mkdir(path.join(dir, "cron.service.d"), { recursive: true });
    await fs.writeFile(path.join(dir, "cron.service.d", "override.conf"), "[Service]\n");
    await wd.setWatchdog("pveproxy", true);
    expect(await wd.listWatchdogUnits()).toEqual(["pveproxy"]);
  });

  it("rejects an invalid unit name before any filesystem write", async () => {
    await expect(wd.setWatchdog("../evil", true)).rejects.toThrow();
    expect(runMock).not.toHaveBeenCalled();
  });
});
