/**
 * CLI entry the report systemd timer invokes: `node dist/report-run.js`. Gathers
 * the current health summary and dispatches it through the configured
 * notification sinks, the same code path as the in-app "Send test report".
 * Never starts the server.
 */
import { sendReport } from "./services/report.js";

try {
  const { results } = await sendReport();
  const failed = results.filter((r) => !r.ok);
  // eslint-disable-next-line no-console
  console.log(
    `[proxsyno] health report: dispatched to ${results.length} sink(s), ${failed.length} failed`,
  );
  process.exit(failed.length > 0 && failed.length === results.length && results.length > 0 ? 1 : 0);
} catch (err) {
  console.error("[proxsyno] health report error:", (err as Error).message);
  process.exit(1);
}
