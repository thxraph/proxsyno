import { run } from "../util/exec.js";

// Host power control. The action is scheduled a few seconds out via a transient
// systemd timer (`systemd-run --on-active`), which returns as soon as the timer
// is registered — so the HTTP response flushes before the machine actually goes
// down. The command is a fixed args array (no user input), per the exec rules.
async function schedule(action: "reboot" | "poweroff"): Promise<void> {
  await run("systemd-run", ["--on-active=3", "systemctl", action]);
}

export function rebootHost(): Promise<void> {
  return schedule("reboot");
}

export function shutdownHost(): Promise<void> {
  return schedule("poweroff");
}
