/**
 * One-time migration: turn an existing plain-HTTP install into built-in HTTPS.
 *
 * Called from config.ts at boot, BEFORE the TLS settings are read, so it takes
 * effect on the FIRST boot of the updated code. (An earlier attempt lived in
 * deploy/self-update.sh, but that only runs a release later: the update that
 * *delivers* the step is driven by the *old* self-update.sh, which lacks it.)
 * The server-boot hook has no such gap — every update path ends in a restart,
 * which boots this new binary.
 *
 * On this boot it mutates process.env so config picks up TLS_ENABLED=true, and
 * persists the change to the env file for subsequent restarts.
 *
 * Best-effort and idempotent:
 *   - production only, and only for an installed deployment (env file present);
 *   - guarded by a marker file so it runs at most once and never overrides a
 *     deliberate choice (install-app.sh drops the same marker, incl. --no-tls);
 *   - skips reverse-proxy setups (COOKIE_SECURE=true — TLS terminated upstream);
 *   - never throws — any failure leaves TLS untouched, and a transient failure
 *     (e.g. openssl missing) does NOT mark, so a later boot retries.
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const isTrue = (v?: string): boolean => /^(1|true|yes|on)$/i.test((v ?? "").trim());

export function migrateTlsIfNeeded(): void {
  try {
    // Only for a real installed deployment. Skips dev/tests (NODE_ENV != production)
    // so importing config never touches a host's /etc/proxsyno during a test run.
    if (process.env.NODE_ENV !== "production") return;

    const configDir = path.resolve(process.env.PROXSYNO_CONFIG_DIR || "/etc/proxsyno");
    const envFile = path.join(configDir, "proxsyno.env");
    const marker = path.join(configDir, ".tls-migrated");
    if (!existsSync(envFile)) return; // not installed here
    if (existsSync(marker)) return; // already decided — respect it

    // Reverse proxy terminates TLS upstream; the app speaks HTTP on purpose.
    if (isTrue(process.env.COOKIE_SECURE)) {
      writeFileSync(marker, "");
      return;
    }

    const tlsDir = path.join(configDir, "tls");
    const certPath = process.env.TLS_CERT || path.join(tlsDir, "cert.pem");
    const keyPath = process.env.TLS_KEY || path.join(tlsDir, "key.pem");

    const ensureCert = (): void => {
      if (existsSync(certPath) && existsSync(keyPath)) return;
      mkdirSync(path.dirname(keyPath), { recursive: true });
      mkdirSync(path.dirname(certPath), { recursive: true });
      chmodSync(tlsDir, 0o700);
      const fqdn = os.hostname() || "localhost";
      execFileSync(
        "openssl",
        [
          "req", "-x509", "-newkey", "rsa:2048", "-nodes",
          "-keyout", keyPath, "-out", certPath,
          "-days", "3650", "-subj", `/CN=${fqdn}`,
          "-addext", `subjectAltName=DNS:${fqdn},DNS:localhost,IP:127.0.0.1`,
        ],
        { stdio: "ignore" },
      );
      chmodSync(keyPath, 0o600);
    };

    // Already HTTPS: just make sure a cert exists, then mark.
    if (isTrue(process.env.TLS_ENABLED)) {
      try {
        ensureCert();
      } catch {
        /* TLS was already on; nothing more to do */
      }
      writeFileSync(marker, "");
      return;
    }

    // Migrate HTTP -> HTTPS. If cert generation fails (e.g. openssl missing),
    // leave HTTP and do NOT mark, so a later boot retries.
    try {
      ensureCert();
    } catch {
      return;
    }

    // Persist TLS_ENABLED=true (add the key if it is absent)...
    const raw = readFileSync(envFile, "utf8");
    const next = /^TLS_ENABLED=/m.test(raw)
      ? raw.replace(/^TLS_ENABLED=.*$/m, "TLS_ENABLED=true")
      : `${raw.replace(/\n?$/, "\n")}TLS_ENABLED=true\n`;
    writeFileSync(envFile, next); // 'w' preserves the existing file's 0600 mode
    // ...and reflect it in this process so config listens HTTPS on this boot.
    process.env.TLS_ENABLED = "true";
    writeFileSync(marker, "");
  } catch {
    // Never let a migration problem stop the server from booting.
  }
}
