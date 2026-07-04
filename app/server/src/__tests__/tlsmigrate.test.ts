import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs, existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { migrateTlsIfNeeded } from "../services/tlsmigrate.js";

// migrateTlsIfNeeded() reads process.env + <configDir>/proxsyno.env and, when it
// migrates, generates a self-signed cert via the system openssl. We point it at a
// throwaway config dir and drive process.env directly.
let dir: string;
const saved = { ...process.env };

async function writeEnv(...lines: string[]): Promise<void> {
  await fs.writeFile(path.join(dir, "proxsyno.env"), lines.join("\n") + "\n");
}
const envVal = (key: string): string | undefined => {
  const raw = readFileSync(path.join(dir, "proxsyno.env"), "utf8");
  return raw.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1];
};
const marker = () => existsSync(path.join(dir, ".tls-migrated"));
const cert = () => existsSync(path.join(dir, "tls", "cert.pem")) && existsSync(path.join(dir, "tls", "key.pem"));

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-tlsmig-"));
  // Baseline: behave like a production install pointed at the temp config dir.
  process.env.NODE_ENV = "production";
  process.env.PROXSYNO_CONFIG_DIR = dir;
  delete process.env.TLS_ENABLED;
  delete process.env.COOKIE_SECURE;
  delete process.env.TLS_CERT;
  delete process.env.TLS_KEY;
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
  process.env = { ...saved };
});

describe("migrateTlsIfNeeded", () => {
  it("migrates a plain-HTTP install to HTTPS (cert + env + marker + process.env)", async () => {
    await writeEnv("PORT=8800", "TLS_ENABLED=false");
    migrateTlsIfNeeded();
    expect(cert()).toBe(true);
    expect(envVal("TLS_ENABLED")).toBe("true");
    expect(process.env.TLS_ENABLED).toBe("true");
    expect(marker()).toBe(true);
  });

  it("is idempotent: a second call is a no-op once the marker exists", async () => {
    await writeEnv("PORT=8800", "TLS_ENABLED=false");
    migrateTlsIfNeeded();
    const mtime = (await fs.stat(path.join(dir, "tls", "cert.pem"))).mtimeMs;
    migrateTlsIfNeeded(); // marker present -> should not regenerate anything
    expect((await fs.stat(path.join(dir, "tls", "cert.pem"))).mtimeMs).toBe(mtime);
  });

  it("leaves a reverse-proxy install (COOKIE_SECURE=true) on HTTP, but marks it done", async () => {
    await writeEnv("PORT=8800", "TLS_ENABLED=false", "COOKIE_SECURE=true");
    process.env.COOKIE_SECURE = "true";
    migrateTlsIfNeeded();
    expect(cert()).toBe(false);
    expect(envVal("TLS_ENABLED")).toBe("false");
    expect(marker()).toBe(true);
  });

  it("appends TLS_ENABLED=true when the key is absent entirely", async () => {
    await writeEnv("PORT=8800");
    migrateTlsIfNeeded();
    expect(envVal("TLS_ENABLED")).toBe("true");
    expect(cert()).toBe(true);
  });

  it("ensures a cert but does not change TLS state when already HTTPS", async () => {
    await writeEnv("PORT=8800", "TLS_ENABLED=true");
    process.env.TLS_ENABLED = "true";
    migrateTlsIfNeeded();
    expect(cert()).toBe(true);
    expect(envVal("TLS_ENABLED")).toBe("true");
    expect(marker()).toBe(true);
  });

  it("does nothing when there is no env file (not installed / dev)", async () => {
    migrateTlsIfNeeded();
    expect(marker()).toBe(false);
    expect(cert()).toBe(false);
  });

  it("does nothing outside production", async () => {
    process.env.NODE_ENV = "development";
    await writeEnv("PORT=8800", "TLS_ENABLED=false");
    migrateTlsIfNeeded();
    expect(marker()).toBe(false);
    expect(envVal("TLS_ENABLED")).toBe("false");
  });
});
