/**
 * NVIDIA GPU temperatures via `nvidia-smi`.
 *
 * The proprietary driver exposes no hwmon node, so a card running on it is
 * invisible to the rest of cooling.ts (nouveau does appear in hwmon, but only
 * on the open driver). `nvidia-smi` is the only interface, and it is read-only
 * here: fan control needs `nvidia-settings` against a running X server, which a
 * headless host doesn't have.
 *
 * Only `temperature.gpu` is queried. The tempting `temperature.gpu.tlimit` is
 * *not* an absolute threshold on current drivers — it reports the margin left
 * before throttling — so there is no `critC` for a GPU rather than a number
 * that means something else.
 *
 * The query has no caller-controlled arguments, and the result is cached
 * briefly because the cooling scan runs every few seconds while spawning
 * nvidia-smi costs ~100-300 ms.
 */
import { run, CommandError, CommandNotFoundError } from "../util/exec.js";

/** Long enough that the controller's 5s tick doesn't spawn one every pass. */
const CACHE_MS = 4_000;

export interface NvidiaGpu {
  /** `nvidia-smi` index, 0-based. */
  index: number;
  /** Marketing name, e.g. "NVIDIA GeForce GTX 1050 Ti". */
  name: string;
  tempC: number;
}

let cache: { at: number; gpus: NvidiaGpu[] } | undefined;

/**
 * Parse `--format=csv,noheader,nounits` rows of `index,name,temperature.gpu`.
 * A field the card doesn't report comes back as `[N/A]` or `[Not Supported]`,
 * which parses to NaN and drops that GPU rather than inventing a reading.
 */
export function parseNvidiaCsv(stdout: string): NvidiaGpu[] {
  const gpus: NvidiaGpu[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const [index, name, temp] = line.split(",").map((f) => f.trim());
    const i = Number.parseInt(index ?? "", 10);
    const tempC = Number.parseInt(temp ?? "", 10);
    if (!Number.isFinite(i) || !Number.isFinite(tempC)) continue;
    gpus.push({ index: i, name: name || `GPU ${i}`, tempC });
  }
  return gpus;
}

/** GPUs the proprietary driver can see; empty when nvidia-smi isn't installed. */
export async function readNvidiaGpus(): Promise<NvidiaGpu[]> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.gpus;

  let gpus: NvidiaGpu[] = [];
  try {
    const { stdout } = await run(
      "nvidia-smi",
      ["--query-gpu=index,name,temperature.gpu", "--format=csv,noheader,nounits"],
      { timeoutMs: 5_000 },
    );
    gpus = parseNvidiaCsv(stdout);
  } catch (err) {
    // No driver, no card, or a card that can't be queried — all just mean
    // "no NVIDIA temperatures to report".
    if (!(err instanceof CommandError || err instanceof CommandNotFoundError)) throw err;
  }

  cache = { at: now, gpus };
  return gpus;
}
