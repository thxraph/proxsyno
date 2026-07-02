/**
 * System info route. The live WebSocket sampler is wired up in index.ts since
 * it attaches to the HTTP server, not the Express router.
 */
import { Router } from "express";
import { z } from "zod";
import { getSystemInfo } from "../services/system.js";
import { listWatchdogUnits, setWatchdog } from "../services/watchdog.js";
import { asyncHandler } from "../util/errors.js";

export const systemRouter = Router();

// GET /api/system
systemRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await getSystemInfo());
  }),
);

// Base systemd unit name (no `.service` suffix); strict charset, no path escapes.
const unitSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}$/, "Invalid service name");

// GET /api/system/services/watchdog → { units: [...] } (watchdog-enabled units)
systemRouter.get(
  "/services/watchdog",
  asyncHandler(async (_req, res) => {
    res.json({ units: await listWatchdogUnits() });
  }),
);

// PUT /api/system/services/:unit/watchdog  { enabled, restartSec? } → { unit, enabled }
systemRouter.put(
  "/services/:unit/watchdog",
  asyncHandler(async (req, res) => {
    const unit = unitSchema.parse(req.params.unit);
    const { enabled, restartSec } = z
      .object({ enabled: z.boolean(), restartSec: z.number().int().min(1).max(300).optional() })
      .parse(req.body);
    res.json(await setWatchdog(unit, enabled, restartSec));
  }),
);
