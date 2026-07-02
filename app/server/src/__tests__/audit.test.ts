import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// audit.ts reads config.auditLogPath, frozen when config.js is first evaluated.
// Point it at a temp file BEFORE importing (mirrors the fsbrowse test).
let logPath: string;
let audit: typeof import("../services/audit.js");

/** appendAudit is fire-and-forget; wait for its serialised write to land. */
async function flush(): Promise<void> {
  // Two macrotask ticks is enough for the appendFile promise chain to settle.
  await new Promise((r) => setTimeout(r, 20));
}

beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-audit-"));
  logPath = path.join(dir, "audit.jsonl");
  process.env.AUDIT_LOG = logPath;
  vi.resetModules();
  audit = await import("../services/audit.js");
});

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 60)); // let pending async writes settle
  await fs.rm(path.dirname(logPath), { recursive: true, force: true });
  delete process.env.AUDIT_LOG;
  vi.resetModules();
});

beforeEach(async () => {
  await fs.rm(logPath, { force: true });
});

const entry = (over: Partial<import("../services/audit.js").AuditEntry> = {}) => ({
  ts: 1_700_000_000_000,
  user: "root",
  ip: "10.0.0.1",
  method: "POST",
  path: "/api/users",
  status: 201,
  ...over,
});

describe("audit log", () => {
  it("returns [] when the log file does not exist", async () => {
    expect(await audit.readAudit()).toEqual([]);
  });

  it("appends an entry and reads it back", async () => {
    audit.appendAudit(entry());
    await flush();
    const rows = await audit.readAudit();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user: "root", method: "POST", path: "/api/users", status: 201 });
  });

  it("returns newest first and honours the limit", async () => {
    audit.appendAudit(entry({ ts: 1, path: "/api/a" }));
    audit.appendAudit(entry({ ts: 2, path: "/api/b" }));
    audit.appendAudit(entry({ ts: 3, path: "/api/c" }));
    await flush();
    const rows = await audit.readAudit(2);
    expect(rows.map((r) => r.path)).toEqual(["/api/c", "/api/b"]);
  });

  it("skips a corrupt line instead of throwing", async () => {
    await fs.writeFile(logPath, "not json\n" + JSON.stringify(entry()) + "\n");
    const rows = await audit.readAudit();
    expect(rows).toHaveLength(1);
    expect(rows[0].user).toBe("root");
  });
});
