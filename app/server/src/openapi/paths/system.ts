import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { jobStatus, scheduled, started } from "./common.js";
import { upsPolicySchema, apcupsdConfigSchema, coolingConfigSchema } from "../../routes/system.js";

const okStatus = z.object({ status: z.string(), version: z.string() });

const versionInfo = z
  .object({
    version: z.string(),
    commit: z.string().nullable(),
    branch: z.string().nullable(),
    dirty: z.boolean(),
    checked: z.boolean(),
    behind: z.number().nullable(),
    updateAvailable: z.boolean(),
    changelog: z.array(z.string()),
  })
  .openapi("VersionInfo");

const upsStatus = z
  .object({
    available: z.boolean(),
    provider: z.enum(["nut", "apcupsd"]).optional(),
    name: z.string().optional(),
    model: z.string().optional(),
    batteryPct: z.number().optional(),
    loadPct: z.number().optional(),
    runtimeSec: z.number().optional(),
    status: z.string().optional(),
    online: z.boolean().optional(),
    onBattery: z.boolean().optional(),
    lowBattery: z.boolean().optional(),
  })
  .openapi("UpsStatus");

const upsPolicy = upsPolicySchema.openapi("UpsPolicy");
const apcupsdConfig = apcupsdConfigSchema.openapi("ApcupsdConfig");

const coolingStatus = z
  .object({
    available: z.boolean(),
    chips: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        temps: z.array(
          z.object({
            id: z.string(),
            label: z.string(),
            tempC: z.number(),
            critC: z.number().optional(),
            reliable: z.boolean(),
            curveSource: z.boolean(),
          }),
        ),
        fans: z.array(z.object({ id: z.string(), label: z.string(), rpm: z.number() })),
        pwms: z.array(
          z.object({
            id: z.string(),
            label: z.string(),
            percent: z.number(),
            mode: z.enum(["manual", "firmware", "full"]),
            controlled: z.boolean(),
            rpm: z.number().optional(),
          }),
        ),
      }),
    ),
  })
  .openapi("CoolingStatus");

const coolingConfig = coolingConfigSchema.openapi("CoolingConfig");

registry.registerPath({
  method: "get",
  path: "/health",
  tags: ["system"],
  summary: "Liveness probe (no auth)",
  responses: { 200: jsonRes(okStatus) },
});
registry.registerPath({
  method: "get",
  path: "/system/version",
  tags: ["system"],
  summary: "Deployed version; with ?check=true, compare against upstream",
  security: secured,
  request: { query: z.object({ check: z.enum(["true", "false", "1", "0"]).optional() }) },
  responses: { 200: jsonRes(versionInfo) },
});
registry.registerPath({
  method: "get",
  path: "/system/ups",
  tags: ["system"],
  summary: "Live UPS status (available:false when no UPS/NUT)",
  security: secured,
  responses: { 200: jsonRes(upsStatus) },
});
registry.registerPath({
  method: "get",
  path: "/system/ups/policy",
  tags: ["system"],
  summary: "Persisted UPS shutdown policy",
  security: secured,
  responses: { 200: jsonRes(upsPolicy) },
});
registry.registerPath({
  method: "put",
  path: "/system/ups/policy",
  tags: ["system"],
  summary: "Update the UPS shutdown policy",
  security: secured,
  request: { body: json(upsPolicySchema) },
  responses: { 200: jsonRes(upsPolicy), 403: { description: "Read-only (viewer)" } },
});
registry.registerPath({
  method: "get",
  path: "/system/ups/apcupsd",
  tags: ["system"],
  summary: "apcupsd shutdown thresholds (from apcupsd.conf)",
  security: secured,
  responses: { 200: jsonRes(apcupsdConfig), 404: { description: "apcupsd is not installed" } },
});
registry.registerPath({
  method: "put",
  path: "/system/ups/apcupsd",
  tags: ["system"],
  summary: "Update apcupsd thresholds (rewrites apcupsd.conf, restarts apcupsd)",
  security: secured,
  request: { body: json(apcupsdConfigSchema) },
  responses: { 200: jsonRes(apcupsdConfig), 403: { description: "Read-only (viewer)" } },
});
registry.registerPath({
  method: "get",
  path: "/system/cooling",
  tags: ["system"],
  summary: "Live hwmon temperatures, fan RPMs and PWM channels",
  security: secured,
  responses: { 200: jsonRes(coolingStatus) },
});
registry.registerPath({
  method: "post",
  path: "/system/cooling/detect",
  tags: ["system"],
  summary: "Probe for the board's fan-control driver, load it, persist it",
  security: secured,
  responses: {
    200: jsonRes(
      z.object({
        status: z.enum(["already", "detected", "none"]),
        module: z.string().nullable(),
        chip: z.string().nullable(),
        persisted: z.boolean(),
        tried: z.array(z.string()),
      }),
    ),
    403: { description: "Read-only (viewer)" },
  },
});
registry.registerPath({
  method: "get",
  path: "/system/cooling/config",
  tags: ["system"],
  summary: "Persisted fan modes / curves (applied by the background controller)",
  security: secured,
  responses: { 200: jsonRes(coolingConfig) },
});
registry.registerPath({
  method: "put",
  path: "/system/cooling/config",
  tags: ["system"],
  summary: "Update the fan modes / curves (validated against the host's hwmon channels)",
  security: secured,
  request: { body: json(coolingConfigSchema) },
  responses: {
    200: jsonRes(coolingConfig),
    400: { description: "Unknown fan channel/sensor, or a curve with <2 points" },
    403: { description: "Read-only (viewer)" },
  },
});
registry.registerPath({
  method: "post",
  path: "/system/power/reboot",
  tags: ["system"],
  summary: "Reboot the host (scheduled ~3s out)",
  security: secured,
  responses: { 202: jsonRes(scheduled), 403: { description: "Read-only (viewer)" } },
});
registry.registerPath({
  method: "post",
  path: "/system/power/shutdown",
  tags: ["system"],
  summary: "Power the host off",
  security: secured,
  responses: { 202: jsonRes(scheduled), 403: { description: "Read-only (viewer)" } },
});
registry.registerPath({
  method: "post",
  path: "/system/apt-upgrade",
  tags: ["system"],
  summary: "Start a host apt dist-upgrade (detached)",
  security: secured,
  responses: { 202: jsonRes(started), 409: { description: "An upgrade is already running" } },
});
registry.registerPath({
  method: "get",
  path: "/system/apt-upgrade/status",
  tags: ["system"],
  summary: "Running flag + log tail for the apt upgrade",
  security: secured,
  responses: { 200: jsonRes(jobStatus) },
});
registry.registerPath({
  method: "get",
  path: "/system",
  tags: ["system"],
  summary: "Host system info (hostname, uptime, CPU/mem/disk, kernel)",
  security: secured,
  responses: { 200: { description: "System info" } },
});
registry.registerPath({
  method: "get",
  path: "/system/metrics",
  tags: ["system"],
  summary: "Persisted CPU/mem/net history",
  security: secured,
  request: { query: z.object({ range: z.enum(["1h", "24h", "7d"]).default("1h") }) },
  responses: { 200: { description: "Downsampled metric series" } },
});
registry.registerPath({
  method: "get",
  path: "/system/services/watchdog",
  tags: ["system"],
  summary: "List watchdog-enabled systemd units",
  security: secured,
  responses: { 200: jsonRes(z.object({ units: z.array(z.string()) })) },
});
registry.registerPath({
  method: "put",
  path: "/system/services/{unit}/watchdog",
  tags: ["system"],
  summary: "Enable/disable auto-restart (watchdog) for a unit",
  security: secured,
  request: {
    params: z.object({ unit: z.string() }),
    body: json(z.object({ enabled: z.boolean(), restartSec: z.number().int().min(1).max(300).optional() })),
  },
  responses: { 200: jsonRes(z.object({ unit: z.string(), enabled: z.boolean() })) },
});
registry.registerPath({
  method: "post",
  path: "/system/self-update",
  tags: ["system"],
  summary: "Start an in-app self-update (git pull + build + restart, detached)",
  security: secured,
  responses: { 202: jsonRes(started), 409: { description: "An update is already running" } },
});
registry.registerPath({
  method: "get",
  path: "/system/self-update/status",
  tags: ["system"],
  summary: "Running flag + log tail for the self-update",
  security: secured,
  responses: { 200: jsonRes(jobStatus) },
});
registry.registerPath({
  method: "get",
  path: "/system/config-export",
  tags: ["system"],
  summary: "Download a tar.gz of the proxsyno config + smb.conf + exports",
  description: "Streams `application/gzip`; the body is the archive, not JSON.",
  security: secured,
  responses: {
    200: { description: "The config archive", content: { "application/gzip": { schema: z.any() } } },
  },
});
registry.registerPath({
  method: "post",
  path: "/system/config-import",
  tags: ["system"],
  summary: "Restore config from an uploaded tar.gz (destructive; requires ?confirm=true)",
  security: secured,
  request: {
    query: z.object({ confirm: z.literal("true") }),
    body: { content: { "multipart/form-data": { schema: z.object({ file: z.any() }) } } },
  },
  responses: {
    200: { description: "Import result (a restart is needed to apply)" },
    400: { description: "Missing confirm=true or no archive" },
  },
});
