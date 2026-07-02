/**
 * CLI entry the per-job systemd timer invokes: `node dist/backup-run.js <name>`.
 * Runs one backup job through the same code path as the in-app "Run now", so
 * scheduled and manual runs record history identically. Never starts the server.
 */
import { runBackupJob } from "./services/backup.js";

const name = process.argv[2];
if (!name) {
  console.error("usage: backup-run <job-name>");
  process.exit(2);
}

try {
  const result = await runBackupJob(name);
  // eslint-disable-next-line no-console
  console.log(`[proxsyno] backup ${name}: ${result.ok ? "ok" : "FAILED"} (exit ${result.exitCode})`);
  process.exit(result.ok ? 0 : 1);
} catch (err) {
  console.error(`[proxsyno] backup ${name} error:`, (err as Error).message);
  process.exit(1);
}
