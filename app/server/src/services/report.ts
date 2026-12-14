/**
 * Scheduled health-summary report. On a systemd timer (weekly or monthly) the
 * report-run.js CLI gathers the same storage/SMART/backup health that feeds the
 * notification center, renders a plain-text + HTML summary, and dispatches it
 * through the already-configured notification sinks (ntfy / webhook / Telegram)
 * — there is no separate SMTP transport, the report reuses the sink transport.
 *
 * Config lives in one managed JSON (this process is the only writer); writing it
 * installs or removes the single systemd timer, mirroring backup.ts.
 */
import os from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { withLock } from "../util/asyncLock.js";
import { run } from "../util/exec.js";
import { listBlockDevices, listRaidArrays, getSmart } from "./storage.js";
import { listBackupJobs } from "./backup.js";
import {
  getSettings,
  gatherAlerts,
  readDiskUsage,
  dispatchReport,
  type Severity,
} from "./notifications.js";

export type ReportFrequency = "weekly" | "monthly";

export interface ReportConfig {
  enabled: boolean;
  frequency: ReportFrequency;
  /** 0=Sunday … 6=Saturday (weekly). */
  weekday: number;
  /** 1..28 day-of-month (monthly). */
  day: number;
  hour: number;
  minute: number;
  /** Optional recipient label, surfaced to sinks that carry it. */
  recipient?: string;
}

export const DEFAULT_REPORT_CONFIG: ReportConfig = {
  enabled: false,
  frequency: "weekly",
  weekday: 1,
  day: 1,
  hour: 8,
  minute: 0,
};

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const UNIT_BASE = "proxsyno-report";

// report.js lives in dist/services/; the CLI runner compiles to dist/report-run.js.
const distDir = path.dirname(fileURLToPath(import.meta.url));
const runnerPath = path.join(distDir, "..", "report-run.js");

// ---------------------------------------------------------------------------
// Data gathering (reuses the notification evaluator's health helpers)
// ---------------------------------------------------------------------------

export interface ReportData {
  generatedMs: number;
  hostname: string;
  raid: Array<{ device: string; level: string; state: string; active: number; total: number }>;
  disks: Array<{ name: string; healthy: boolean | null; temperatureC?: number; unreadable?: boolean }>;
  filesystems: Array<{ mount: string; source: string; pct: number }>;
  backups: Array<{ name: string; ok?: boolean; whenMs?: number; message?: string }>;
  issues: Array<{ severity: Severity; source: string; title: string }>;
}

export async function gatherReportData(): Promise<ReportData> {
  const settings = await getSettings();

  const raid = (await listRaidArrays().catch(() => [])).map((a) => ({
    device: a.device,
    level: a.level,
    state: a.state,
    active: a.active,
    total: a.total,
  }));

  const disks: ReportData["disks"] = [];
  try {
    const names = (await listBlockDevices())
      .filter((d) => d.type === "disk")
      .map((d) => d.name);
    for (const name of names) {
      let s;
      try {
        s = await getSmart(name); // 45s-cached
      } catch {
        // One unreadable disk must not drop the others from the report.
        disks.push({ name, healthy: null, unreadable: true });
        continue;
      }
      disks.push({
        name,
        healthy: s.healthy,
        ...(typeof s.temperatureC === "number" ? { temperatureC: s.temperatureC } : {}),
      });
    }
  } catch {
    /* smart/lsblk unavailable */
  }

  const filesystems = (await readDiskUsage().catch(() => [])).map((f) => ({
    mount: f.mount,
    source: f.source,
    pct: f.pct,
  }));

  const backups = (await listBackupJobs().catch(() => [])).map((j) => ({
    name: j.name,
    ...(j.lastRun ? { ok: j.lastRun.ok, whenMs: j.lastRun.endMs, message: j.lastRun.message } : {}),
  }));

  const issues = (await gatherAlerts(settings).catch(() => [])).map((a) => ({
    severity: a.severity,
    source: a.source,
    title: a.title,
  }));

  return { generatedMs: Date.now(), hostname: os.hostname(), raid, disks, filesystems, backups, issues };
}

// ---------------------------------------------------------------------------
// Rendering (pure — unit-tested)
// ---------------------------------------------------------------------------

export interface RenderedReport {
  subject: string;
  text: string;
  html: string;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function backupLine(b: ReportData["backups"][number]): string {
  if (b.ok === undefined) return `${b.name}: never run`;
  return `${b.name}: ${b.ok ? "OK" : "FAILED"}${b.message ? ` — ${b.message}` : ""}`;
}

/** Compose the plain-text + HTML health summary. Pure and deterministic. */
export function renderReport(d: ReportData): RenderedReport {
  const when = new Date(d.generatedMs).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const subject =
    d.issues.length > 0
      ? `proxsyno health report — ${d.hostname} — ${d.issues.length} issue${d.issues.length === 1 ? "" : "s"}`
      : `proxsyno health report — ${d.hostname} — all healthy`;

  // --- text ---
  const t: string[] = [subject, `Generated: ${when}`, ""];

  t.push("Issues:");
  if (d.issues.length === 0) t.push("  none");
  else for (const i of d.issues) t.push(`  [${i.severity}] ${i.source}: ${i.title}`);
  t.push("");

  t.push("RAID arrays:");
  if (d.raid.length === 0) t.push("  none");
  else for (const r of d.raid) t.push(`  ${r.device} (${r.level}) ${r.state} — ${r.active}/${r.total} members`);
  t.push("");

  t.push("Disks (SMART):");
  if (d.disks.length === 0) t.push("  none");
  else
    for (const s of d.disks)
      t.push(`  ${s.name}: ${s.unreadable ? "UNREADABLE" : s.healthy === null ? "unknown" : s.healthy ? "healthy" : "FAILING"}${typeof s.temperatureC === "number" ? ` ${s.temperatureC}°C` : ""}`);
  t.push("");

  t.push("Disk usage:");
  if (d.filesystems.length === 0) t.push("  none");
  else for (const f of d.filesystems) t.push(`  ${f.mount} (${f.source}): ${f.pct}%`);
  t.push("");

  t.push("Recent backups:");
  if (d.backups.length === 0) t.push("  none");
  else for (const b of d.backups) t.push(`  ${backupLine(b)}`);

  const text = t.join("\n");

  // --- html ---
  const section = (title: string, rows: string[]): string =>
    `<h3 style="margin:16px 0 4px">${esc(title)}</h3>` +
    (rows.length === 0
      ? "<p style=\"margin:0;color:#71717a\">none</p>"
      : `<ul style="margin:0;padding-left:18px">${rows.map((r) => `<li>${r}</li>`).join("")}</ul>`);

  const html =
    `<div style="font-family:system-ui,sans-serif;color:#18181b">` +
    `<h2 style="margin:0 0 4px">${esc(subject)}</h2>` +
    `<p style="margin:0;color:#71717a">Generated: ${esc(when)}</p>` +
    section(
      "Issues",
      d.issues.map((i) => `<strong>[${esc(i.severity)}]</strong> ${esc(i.source)}: ${esc(i.title)}`),
    ) +
    section(
      "RAID arrays",
      d.raid.map((r) => `${esc(r.device)} (${esc(r.level)}) ${esc(r.state)} — ${r.active}/${r.total} members`),
    ) +
    section(
      "Disks (SMART)",
      d.disks.map(
        (s) =>
          `${esc(s.name)}: ${s.unreadable ? "<strong>UNREADABLE</strong>" : s.healthy === null ? "unknown" : s.healthy ? "healthy" : "<strong>FAILING</strong>"}${typeof s.temperatureC === "number" ? ` ${s.temperatureC}&deg;C` : ""}`,
      ),
    ) +
    section(
      "Disk usage",
      d.filesystems.map((f) => `${esc(f.mount)} (${esc(f.source)}): ${f.pct}%`),
    ) +
    section(
      "Recent backups",
      d.backups.map((b) => esc(backupLine(b))),
    ) +
    `</div>`;

  return { subject, text, html };
}

// ---------------------------------------------------------------------------
// Config store (single managed JSON — this process is the only writer)
// ---------------------------------------------------------------------------

export async function getReportConfig(): Promise<ReportConfig> {
  try {
    const raw = JSON.parse(await fs.readFile(config.reportConfigPath, "utf8"));
    return { ...DEFAULT_REPORT_CONFIG, ...raw };
  } catch {
    return DEFAULT_REPORT_CONFIG;
  }
}

async function writeReportConfig(cfg: ReportConfig): Promise<void> {
  await fs.mkdir(path.dirname(config.reportConfigPath), { recursive: true });
  const tmp = `${config.reportConfigPath}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  await fs.rename(tmp, config.reportConfigPath);
}

// ---------------------------------------------------------------------------
// systemd unit install / removal (mirrors backup.ts)
// ---------------------------------------------------------------------------

/** systemd OnCalendar for a report config, or null when disabled. */
export function renderReportOnCalendar(cfg: ReportConfig): string | null {
  if (!cfg.enabled) return null;
  const time = `${String(cfg.hour).padStart(2, "0")}:${String(cfg.minute).padStart(2, "0")}:00`;
  if (cfg.frequency === "weekly") return `${WEEKDAY_NAMES[cfg.weekday]} *-*-* ${time}`;
  return `*-*-${String(cfg.day).padStart(2, "0")} ${time}`;
}

function servicePath(): string {
  return `${config.systemdDir}/${UNIT_BASE}.service`;
}
function timerPath(): string {
  return `${config.systemdDir}/${UNIT_BASE}.timer`;
}

async function installUnits(onCalendar: string): Promise<void> {
  const service =
    "[Unit]\n" +
    "Description=proxsyno scheduled health report\n\n" +
    "[Service]\n" +
    "Type=oneshot\n" +
    "Nice=15\n" +
    "EnvironmentFile=-/etc/proxsyno/proxsyno.env\n" +
    `ExecStart=${process.execPath} ${runnerPath}\n`;
  const timer =
    "[Unit]\n" +
    "Description=proxsyno health report schedule\n\n" +
    "[Timer]\n" +
    `OnCalendar=${onCalendar}\n` +
    "Persistent=true\n\n" +
    "[Install]\n" +
    "WantedBy=timers.target\n";
  await fs.writeFile(servicePath(), service, { mode: 0o644 });
  await fs.writeFile(timerPath(), timer, { mode: 0o644 });
  await run("systemctl", ["daemon-reload"]);
  await run("systemctl", ["enable", "--now", `${UNIT_BASE}.timer`]);
}

async function removeUnits(): Promise<void> {
  await run("systemctl", ["disable", "--now", `${UNIT_BASE}.timer`], { allowNonZeroExit: true });
  await fs.rm(timerPath(), { force: true });
  await fs.rm(servicePath(), { force: true });
  await run("systemctl", ["daemon-reload"]);
}

export async function saveReportConfig(cfg: ReportConfig): Promise<ReportConfig> {
  await withLock(config.reportConfigPath, async () => {
    await writeReportConfig(cfg);
  });
  const onCalendar = renderReportOnCalendar(cfg);
  if (onCalendar) await installUnits(onCalendar);
  else await removeUnits();
  return cfg;
}

// ---------------------------------------------------------------------------
// Send (shared by the timer-invoked CLI and the "send test report" route)
// ---------------------------------------------------------------------------

export async function sendReport(): Promise<{
  report: RenderedReport;
  results: Array<{ sink: string; ok: boolean; error?: string }>;
}> {
  const data = await gatherReportData();
  const report = renderReport(data);
  const results = await dispatchReport(report.subject, report.text);
  return { report, results };
}
