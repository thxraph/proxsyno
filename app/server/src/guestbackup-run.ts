/**
 * CLI entry the per-job systemd timer invokes: `node dist/guestbackup-run.js <name>`.
 * Runs one guest backup job through the same code path as the in-app "Run now",
 * so scheduled and manual runs record history identically. Never starts the server.
 */
import { runGuestBackupJob } from "./services/guestbackup.js";

const name = process.argv[2];
if (!name) {
  console.error("usage: guestbackup-run <job-name>");
  process.exit(2);
}

try {
  const result = await runGuestBackupJob(name);
  // eslint-disable-next-line no-console
  console.log(
    `[proxsyno] guest backup ${name}: ${result.ok ? "ok" : "FAILED"} (exit ${result.exitCode})`,
  );
  process.exit(result.ok ? 0 : 1);
} catch (err) {
  console.error(`[proxsyno] guest backup ${name} error:`, (err as Error).message);
  process.exit(1);
}
