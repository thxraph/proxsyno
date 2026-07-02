/**
 * Append-only audit log of mutating admin actions. Every non-GET request that
 * passes auth is recorded as one JSON line: who, from where, what, and the
 * resulting status. Request bodies are deliberately NOT logged — they can carry
 * secrets (e.g. a new user's password) — only the method + path + outcome.
 */
import { promises as fs } from "node:fs";
import { config } from "../config.js";

export interface AuditEntry {
  ts: number;
  user: string;
  ip: string;
  method: string;
  path: string;
  status: number;
}

// Serialise appends so concurrent requests can't interleave partial lines.
let writeChain: Promise<void> = Promise.resolve();

export function appendAudit(entry: AuditEntry): void {
  const line = JSON.stringify(entry) + "\n";
  writeChain = writeChain.then(() =>
    fs.appendFile(config.auditLogPath, line, "utf8").catch((err) => {
      // Never let audit failure break a request — just report it.
      // eslint-disable-next-line no-console
      console.error("[proxsyno] audit append failed:", err);
    }),
  );
}

/** Read the most recent `limit` entries, newest first. Missing file → []. */
export async function readAudit(limit = 200): Promise<AuditEntry[]> {
  let raw: string;
  try {
    raw = await fs.readFile(config.auditLogPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const lines = raw.split("\n").filter((l) => l.length > 0);
  const out: AuditEntry[] = [];
  for (const line of lines.slice(-limit).reverse()) {
    try {
      out.push(JSON.parse(line) as AuditEntry);
    } catch {
      // Skip a corrupt/partial line rather than failing the whole read.
    }
  }
  return out;
}
