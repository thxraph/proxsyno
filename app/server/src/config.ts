/**
 * Centralised, validated runtime configuration.
 *
 * Reads from process.env (populated by dotenv in index.ts before this module is
 * first imported). All other modules import the frozen `config` object so there
 * is a single source of truth for paths, secrets, and tunables.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrateTlsIfNeeded } from "./services/tlsmigrate.js";

// Directory of THIS module at runtime (dist/ in prod, src/ under tsx in dev).
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

// One-time HTTPS migration for existing plain-HTTP installs. Must run before the
// TLS settings below are read so an upgraded box comes up HTTPS on this very
// boot (it may set process.env.TLS_ENABLED). No-op in dev/tests and once done.
migrateTlsIfNeeded();

function envStr(key: string, fallback?: string): string {
  const v = process.env[key];
  if (v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return v;
}

function envInt(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === "") return fallback;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) {
    throw new Error(`Environment variable ${key} must be an integer, got: ${v}`);
  }
  return n;
}

function envBool(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === "") return fallback;
  return /^(1|true|yes|on)$/i.test(v.trim());
}

const nodeEnv = envStr("NODE_ENV", "development");
const isProd = nodeEnv === "production";

// JWT secret: required and must be strong in production. HS256's security rests
// entirely on this secret, so we insist on >=32 chars (the installer generates
// `openssl rand -hex 32` = 64 hex chars).
const jwtSecret = envStr("PROXSYNO_JWT_SECRET", isProd ? undefined : "dev-insecure-secret");
if (isProd && jwtSecret.length < 32) {
  throw new Error("PROXSYNO_JWT_SECRET must be at least 32 characters in production.");
}

// Built-in TLS. When enabled the server listens HTTPS on `port` using the
// configured cert/key (the installer can generate a self-signed pair). Off by
// default so an existing plain-HTTP deployment is never silently changed.
const tlsEnabled = envBool("TLS_ENABLED", false);
const tlsCertPath = envStr("TLS_CERT", "/etc/proxsyno/tls/cert.pem");
const tlsKeyPath = envStr("TLS_KEY", "/etc/proxsyno/tls/key.pem");
// Optional plain-HTTP listener that 301-redirects to HTTPS (0 = disabled).
const httpRedirectPort = envInt("HTTP_REDIRECT_PORT", 0);

// HTTPS-only session cookie. Auto-on when TLS is enabled — a Secure cookie is
// silently dropped by browsers over http:// so login would appear to fail.
// Overridable: set COOKIE_SECURE=true explicitly when behind a TLS reverse proxy
// (TLS terminated upstream, so this process still speaks HTTP).
const cookieSecure = envBool("COOKIE_SECURE", tlsEnabled);
// Over TLS, use the `__Host-` prefix: browsers only accept it when it's Secure,
// Path=/, and has no Domain — pinning the cookie to this exact host and blocking
// subdomain/cross-host injection. Over plain HTTP the prefix isn't allowed, so
// fall back to the bare name.
const cookieName = cookieSecure ? "__Host-proxsyno_session" : "proxsyno_session";
// Honour one reverse-proxy hop's X-Forwarded-For for req.ip. Only safe behind a
// proxy (else any client could forge its IP), so it defaults on solely for the
// documented proxy setup (COOKIE_SECURE=true without built-in TLS).
const trustProxy = envBool("TRUST_PROXY", cookieSecure && !tlsEnabled);

// The jailed file-browser root, resolved to an absolute canonical-ish path.
const filesRoot = path.resolve(envStr("FILES_ROOT", "/mnt"));

export const config = {
  nodeEnv,
  isProd,

  host: envStr("HOST", "0.0.0.0"),
  port: envInt("PORT", 8800),

  tlsEnabled,
  tlsCertPath,
  tlsKeyPath,
  httpRedirectPort,

  jwtSecret,
  sessionTtlSec: envInt("SESSION_TTL_SEC", 12 * 60 * 60),
  cookieName,
  cookieSecure,
  trustProxy,

  adminGroup: envStr("ADMIN_GROUP", "sudo"),
  // Members of this group (who are NOT admins) may log in with read-only
  // "viewer" access: they can see everything but every mutating request is
  // rejected. Empty (default) disables the viewer role entirely.
  viewerGroup: envStr("VIEWER_GROUP", ""),
  // Allow root (uid 0) to log in even though it is not in adminGroup. Root is
  // the natural NAS admin; set ALLOW_ROOT_LOGIN=false to forbid it.
  allowRoot: envBool("ALLOW_ROOT_LOGIN", true),
  // Defaults to the "proxsyno" PAM service (installed by install-app.sh to
  // /etc/pam.d/proxsyno) — local-only auth, no winbind. For a dev run without
  // the installer, either create that file or set PAM_SERVICE=login.
  pamService: envStr("PAM_SERVICE", "proxsyno"),

  filesRoot,
  maxUploadBytes: envInt("MAX_UPLOAD_BYTES", 5 * 1024 * 1024 * 1024),

  smbConfPath: envStr("SMB_CONF", "/etc/samba/smb.conf"),
  nfsExportsPath: envStr("NFS_EXPORTS", "/etc/exports"),
  // Root directory holding ALL proxsyno-managed state (the JSON stores below,
  // the secrets env, TLS certs). Backed up wholesale by config export/import.
  configDir: path.resolve(envStr("PROXSYNO_CONFIG_DIR", "/etc/proxsyno")),
  scrubStatePath: envStr("SCRUB_STATE", "/etc/proxsyno/scrub.json"),
  // UPS (NUT) shutdown policy (persisted + enforced by the UPS monitor) and an
  // optional override for the NUT UPS name (else auto-detected via `upsc -l`).
  upsPolicyPath: envStr("UPS_POLICY", "/etc/proxsyno/ups.json"),
  nutUps: envStr("NUT_UPS", ""),
  // apcupsd config file — read/edited to surface its shutdown thresholds when
  // apcupsd (rather than NUT) is the active UPS daemon.
  apcupsdConf: envStr("APCUPSD_CONF", "/etc/apcupsd/apcupsd.conf"),
  // How often the NUT auto-shutdown monitor samples UPS status (seconds).
  upsMonitorIntervalSec: envInt("UPS_MONITOR_INTERVAL_SEC", 20),
  // A "shut down now" condition (low-battery flag or charge ≤ threshold) must
  // hold continuously for at least this long before the monitor powers the host
  // off. Debounces a transient bad reading (a UPS self-test briefly asserting
  // LB/OB, or a single garbled poll) that would otherwise trigger a spurious
  // shutdown. Must span ≥1 poll interval so it needs ≥2 consecutive readings.
  upsShutdownConfirmSec: envInt("UPS_SHUTDOWN_CONFIRM_SEC", 30),
  // Fan curves / manual fan speeds (hwmon PWM channels). Applied by a background
  // controller that re-evaluates every COOLING_INTERVAL_SEC seconds.
  coolingConfigPath: envStr("COOLING_CONFIG", "/etc/proxsyno/cooling.json"),
  coolingIntervalSec: envInt("COOLING_INTERVAL_SEC", 5),
  selftestStatePath: envStr("SELFTEST_STATE", "/etc/proxsyno/selftests.json"),
  notificationsSettingsPath: envStr("NOTIFY_SETTINGS", "/etc/proxsyno/notifications.json"),
  notificationsStatePath: envStr("NOTIFY_STATE", "/etc/proxsyno/notifications-state.json"),
  // Append-only audit log of mutating admin actions (JSON lines).
  auditLogPath: envStr("AUDIT_LOG", "/etc/proxsyno/audit.jsonl"),
  // Server-side registry of issued sessions (enables listing + revocation).
  sessionsStatePath: envStr("SESSIONS_STATE", "/etc/proxsyno/sessions.json"),
  // Where systemd drop-ins are written (service watchdog toggles).
  systemdDir: envStr("SYSTEMD_DIR", "/etc/systemd/system"),
  // How often the health evaluator runs (seconds). Kept modest so SMART reads
  // don't wake spun-down drives too often.
  notifyIntervalSec: envInt("NOTIFY_INTERVAL_SEC", 300),
  // Background system-metrics recorder: persisted ring of CPU/mem/net samples
  // so Dashboard graphs survive reloads and cover 24h/7d (not just the live WS).
  metricsStatePath: envStr("METRICS_STATE", "/etc/proxsyno/metrics.json"),
  metricsIntervalSec: envInt("METRICS_INTERVAL_SEC", 60),
  // Scheduled backup jobs: rsync source→dest on a systemd timer. Job configs
  // live in one JSON (server-only writer); each job's run history is an
  // append-only JSONL under backupRunsDir (written by "run now" and the timer).
  backupsStatePath: envStr("BACKUPS_STATE", "/etc/proxsyno/backups.json"),
  backupRunsDir: envStr("BACKUP_RUNS_DIR", "/etc/proxsyno/backup-runs"),
  // Scheduled guest backups: per-guest vzdump on a systemd timer. Same layout as
  // the rsync backup jobs above — configs in one server-only JSON, per-job run
  // history in append-only JSONL under guestBackupRunsDir.
  guestBackupsStatePath: envStr("GUEST_BACKUPS_STATE", "/etc/proxsyno/guest-backups.json"),
  guestBackupRunsDir: envStr("GUEST_BACKUP_RUNS_DIR", "/etc/proxsyno/guest-backup-runs"),
  // Scheduled health-summary report: config in one server-only JSON. A systemd
  // timer (proxsyno-report.{service,timer}) runs report-run.js on OnCalendar and
  // dispatches the composed summary through the configured notification sinks.
  reportConfigPath: envStr("REPORT_CONFIG", "/etc/proxsyno/report.json"),
  // Per-disk SMART temperature / reallocated-sector history (persisted ring).
  // Sampled infrequently — smartctl wakes drives — and kept for 30 days.
  smartHistoryStatePath: envStr("SMART_HISTORY_STATE", "/etc/proxsyno/smart-history.json"),
  smartHistoryIntervalSec: envInt("SMART_HISTORY_INTERVAL_SEC", 1800),
  // Per-user TOTP 2FA state (secret + hashed recovery codes). Server-only writer.
  twoFactorStatePath: envStr("TWOFACTOR_STATE", "/etc/proxsyno/twofactor.json"),
  // Lifetime of the short-lived token bridging the password step and the TOTP
  // step of login (seconds). Kept small — it's only held for one code entry.
  twoFactorPendingTtlSec: envInt("TWOFACTOR_PENDING_TTL_SEC", 300),

  // Self-update: the deployed git checkout (the systemd WorkingDirectory), the
  // unit to restart, and the log file the detached updater streams to (tailed by
  // GET /api/system/self-update/status).
  repoDir: path.resolve(envStr("REPO_DIR", "/opt/proxsyno")),
  serviceName: envStr("SERVICE_NAME", "proxsyno.service"),
  selfUpdateLogPath: envStr("SELF_UPDATE_LOG", "/etc/proxsyno/self-update.log"),
  aptUpgradeLogPath: envStr("APT_UPGRADE_LOG", "/etc/proxsyno/apt-upgrade.log"),

  // qBittorrent WebUI (API v2) — a second Download Station backend driven over
  // HTTP. Empty QBITTORRENT_URL disables the integration (UI shows a setup note).
  // Per the secrets rule, credentials come from the env, never hardcoded.
  qbittorrentUrl: envStr("QBITTORRENT_URL", ""),
  qbittorrentUser: envStr("QBITTORRENT_USER", ""),
  qbittorrentPass: envStr("QBITTORRENT_PASS", ""),

  // Base URL of the Frigate NVR (LXC 100). Proxied by /api/surveillance/*; the
  // browser never talks to Frigate directly. Defaults to loopback — override
  // with FRIGATE_URL once the Frigate LXC has a reachable IP.
  frigateUrl: envStr("FRIGATE_URL", "http://127.0.0.1:5000"),

  /**
   * Path to the built frontend served in production. Derived from this module's
   * location so it is correct regardless of cwd:
   *   .../app/server/dist/config.js  ->  .../app/web/dist
   * Override with WEB_DIST if the layout differs.
   */
  webDistDir: path.resolve(envStr("WEB_DIST", path.join(moduleDir, "..", "..", "web", "dist"))),

  version: "0.1.0",
} as const;
