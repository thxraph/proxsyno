/**
 * System info route. The live WebSocket sampler is wired up in index.ts since
 * it attaches to the HTTP server, not the Express router.
 */
import os from "node:os";
import { promises as fs } from "node:fs";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import { getSystemInfo } from "../services/system.js";
import { getHistory } from "../services/metrics.js";
import { listWatchdogUnits, setWatchdog } from "../services/watchdog.js";
import { getVersion, getStatus, startUpdate } from "../services/selfupdate.js";
import { getAptUpgradeStatus, startAptUpgrade } from "../services/hostupdate.js";
import {
  getUpsStatus,
  getUpsPolicy,
  saveUpsPolicy,
  getApcupsdConfig,
  saveApcupsdConfig,
  type UpsPolicy,
  type ApcupsdConfig,
} from "../services/ups.js";
import {
  readCooling,
  listCoolingIds,
  getCoolingConfig,
  saveCoolingConfig,
  applyCooling,
  type CoolingConfig,
} from "../services/cooling.js";
import { detectFanController } from "../services/hwmondetect.js";
import { rebootHost, shutdownHost } from "../services/hostpower.js";
import {
  streamConfigExport,
  importConfigArchive,
  IMPORT_MAX_BYTES,
} from "../services/configbackup.js";
import { ApiError, asyncHandler } from "../util/errors.js";

export const systemRouter = Router();

// Multer sink for the config-import upload: stream to a private temp file so the
// service can validate it with `tar -tzf` before extracting.
const configImportUpload = multer({
  limits: { fileSize: IMPORT_MAX_BYTES },
  storage: multer.diskStorage({
    destination(_req, _file, cb) {
      cb(null, os.tmpdir());
    },
    filename(_req, _file, cb) {
      cb(null, `proxsyno-import-${process.pid}-${Date.now()}.tar.gz`);
    },
  }),
});

// GET /api/system
systemRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    // filesRoot: the file-browser jail root, so the web UI never hardcodes /mnt.
    res.json({ ...(await getSystemInfo()), filesRoot: config.filesRoot });
  }),
);

// GET /api/system/metrics?range=1h|24h|7d → persisted CPU/mem/net history
systemRouter.get(
  "/metrics",
  asyncHandler(async (req, res) => {
    const { range } = z
      .object({ range: z.enum(["1h", "24h", "7d"]).default("1h") })
      .parse(req.query);
    res.json(getHistory(range));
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

// GET /api/system/version?check=bool → running commit + optional update check
systemRouter.get(
  "/version",
  asyncHandler(async (req, res) => {
    const { check } = z
      .object({ check: z.enum(["true", "false", "1", "0"]).optional() })
      .parse(req.query);
    res.json(await getVersion(check === "true" || check === "1"));
  }),
);

// POST /api/system/self-update → start git pull + build + restart (detached)
systemRouter.post(
  "/self-update",
  asyncHandler(async (_req, res) => {
    await startUpdate();
    res.status(202).json({ started: true });
  }),
);

// GET /api/system/self-update/status → { running, log } for the UI to poll
systemRouter.get(
  "/self-update/status",
  asyncHandler(async (_req, res) => {
    res.json(await getStatus());
  }),
);

// POST /api/system/apt-upgrade → start apt-get update + dist-upgrade on the host
systemRouter.post(
  "/apt-upgrade",
  asyncHandler(async (_req, res) => {
    await startAptUpgrade();
    res.status(202).json({ started: true });
  }),
);

// GET /api/system/apt-upgrade/status → { running, log } for the UI to poll
systemRouter.get(
  "/apt-upgrade/status",
  asyncHandler(async (_req, res) => {
    res.json(await getAptUpgradeStatus());
  }),
);

// POST /api/system/power/reboot → reboot the host (scheduled ~3s out so the
// response flushes first). Writers only (viewers are blocked by requireWriter).
systemRouter.post(
  "/power/reboot",
  asyncHandler(async (_req, res) => {
    await rebootHost();
    res.status(202).json({ scheduled: true });
  }),
);

// POST /api/system/power/shutdown → power the host off.
systemRouter.post(
  "/power/shutdown",
  asyncHandler(async (_req, res) => {
    await shutdownHost();
    res.status(202).json({ scheduled: true });
  }),
);

// GET /api/system/ups → live UPS status ({available:false} when no UPS/NUT).
systemRouter.get(
  "/ups",
  asyncHandler(async (_req, res) => {
    res.json(await getUpsStatus());
  }),
);

// GET /api/system/ups/policy → persisted shutdown policy.
systemRouter.get(
  "/ups/policy",
  asyncHandler(async (_req, res) => {
    res.json(await getUpsPolicy());
  }),
);

// PUT /api/system/ups/policy { enabled, onBatterySeconds, minBatteryPct }
export const upsPolicySchema = z.object({
  enabled: z.boolean(),
  onBatterySeconds: z.number().int().min(0).max(86400),
  minBatteryPct: z.number().int().min(0).max(100),
});
systemRouter.put(
  "/ups/policy",
  asyncHandler(async (req, res) => {
    const body: UpsPolicy = upsPolicySchema.parse(req.body);
    res.json(await saveUpsPolicy(body));
  }),
);

// GET /api/system/ups/apcupsd → apcupsd's shutdown thresholds from apcupsd.conf.
// 404 when apcupsd is not installed (no config file).
systemRouter.get(
  "/ups/apcupsd",
  asyncHandler(async (_req, res) => {
    try {
      res.json(await getApcupsdConfig());
    } catch {
      throw ApiError.notFound("apcupsd is not installed");
    }
  }),
);

// PUT /api/system/ups/apcupsd — full connection + shutdown config.
// Rewrites apcupsd.conf and restarts apcupsd so the changes take effect. Every
// string field is charset-restricted because it is written verbatim into the
// config file the daemon parses (no newlines/spaces → no directive injection).
export const apcupsdConfigSchema = z.object({
  upsName: z.string().regex(/^[A-Za-z0-9_.-]{0,32}$/),
  connectionType: z.enum(["usb", "net", "snmp"]),
  cable: z.string().regex(/^[A-Za-z0-9-]{1,32}$/),
  device: z.string().regex(/^[A-Za-z0-9_.:/-]{0,128}$/),
  netServer: z.boolean(),
  nisIp: z.string().regex(/^[A-Za-z0-9.-]{1,64}$/),
  nisPort: z.number().int().min(1).max(65535),
  timeoutSeconds: z.number().int().min(0).max(86400),
  batteryLevelPct: z.number().int().min(0).max(100),
  minutes: z.number().int().min(0).max(1440),
});
systemRouter.put(
  "/ups/apcupsd",
  asyncHandler(async (req, res) => {
    const body: ApcupsdConfig = apcupsdConfigSchema.parse(req.body);
    // Network/SNMP need a target address; USB leaves DEVICE empty.
    if ((body.connectionType === "net" || body.connectionType === "snmp") && !body.device) {
      throw ApiError.badRequest("A device address is required for network/SNMP connections");
    }
    res.json(await saveApcupsdConfig(body));
  }),
);

// GET /api/system/cooling → live hwmon temperatures, fan RPMs and PWM channels.
systemRouter.get(
  "/cooling",
  asyncHandler(async (_req, res) => {
    res.json(await readCooling());
  }),
);

// POST /api/system/cooling/detect → find + load the board's fan-control driver.
// No body: the candidate modules are a fixed list in the service.
systemRouter.post(
  "/cooling/detect",
  asyncHandler(async (_req, res) => {
    res.json(await detectFanController());
  }),
);

// GET /api/system/cooling/config → persisted fan modes / curves.
systemRouter.get(
  "/cooling/config",
  asyncHandler(async (_req, res) => {
    res.json(await getCoolingConfig());
  }),
);

// PUT /api/system/cooling/config { controls: [...] }
// Every id is checked against the host's actual hwmon channels, so a client
// string can never reach the filesystem as a path.
const idSchema = z.string().regex(/^[a-z0-9_-]{1,32}\/(pwm|temp)\d{1,3}$/, "Invalid sensor id");
export const coolingConfigSchema = z.object({
  controls: z
    .array(
      z.object({
        pwmId: idSchema,
        mode: z.enum(["auto", "manual", "curve"]),
        percent: z.number().int().min(0).max(100),
        sensorId: z.union([idSchema, z.literal("")]),
        points: z
          .array(
            z.object({
              tempC: z.number().int().min(0).max(120),
              percent: z.number().int().min(0).max(100),
            }),
          )
          .max(8),
      }),
    )
    .max(16),
});
systemRouter.put(
  "/cooling/config",
  asyncHandler(async (req, res) => {
    const body: CoolingConfig = coolingConfigSchema.parse(req.body);
    const { pwmIds, sensorIds } = await listCoolingIds();
    for (const c of body.controls) {
      if (!pwmIds.includes(c.pwmId)) {
        throw ApiError.badRequest(`Unknown fan channel: ${c.pwmId}`);
      }
      if (c.mode === "curve") {
        // Unknown, or known but not reporting a usable temperature (see
        // isReliableTemp) — either way it must not end up driving a fan.
        if (!sensorIds.includes(c.sensorId)) {
          throw ApiError.badRequest(`Unusable temperature sensor: ${c.sensorId}`);
        }
        if (c.points.length < 2) {
          throw ApiError.badRequest("A fan curve needs at least two points");
        }
      }
    }
    const saved = await saveCoolingConfig(body);
    // Apply immediately rather than waiting for the next controller tick.
    await applyCooling();
    res.json(saved);
  }),
);

// GET /api/system/config-export → stream a tar.gz of /etc/proxsyno + smb.conf + exports
systemRouter.get(
  "/config-export",
  asyncHandler(async (_req, res) => {
    await streamConfigExport(res);
  }),
);

// POST /api/system/config-import?confirm=true  (multipart field "file", a .tar.gz)
// Restores the config in place. Destructive — requires explicit confirm=true.
// A service restart is needed to apply; this route never restarts on its own.
systemRouter.post(
  "/config-import",
  configImportUpload.single("file"),
  asyncHandler(async (req, res) => {
    const file = req.file;
    try {
      z.object({ confirm: z.literal("true") }).parse(req.query);
      if (!file) {
        throw ApiError.badRequest("No archive provided (expected multipart field 'file')");
      }
      res.json(await importConfigArchive(file.path));
    } finally {
      if (file) await fs.rm(file.path, { force: true }).catch(() => {});
    }
  }),
);
