import { z } from "zod";
import { registry, secured, json, jsonRes } from "./registry.js";
import { nameSchema } from "../util/validate.js";
// Reuse the real request-validation schemas so the documented contract can't
// drift from what the routes actually accept.
import { loginSchema, totpLoginSchema } from "../routes/auth.js";
import { upsPolicySchema } from "../routes/system.js";
import { smbBodySchema, smbUpdateSchema } from "../routes/shares.js";

// ---- Response shapes (documented here; kept next to the routes they mirror) ----
const okStatus = z.object({ status: z.string(), version: z.string() });
const messageOnly = z.object({ ok: z.boolean() }).partial();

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
const jobStatus = z.object({ running: z.boolean(), log: z.string() });
const scheduled = z.object({ scheduled: z.boolean() });
const started = z.object({ started: z.boolean() });

const meResponse = z
  .object({
    name: z.string(),
    isAdmin: z.boolean(),
    role: z.enum(["admin", "viewer"]),
  })
  .openapi("Me");

const nameParam = z.object({ name: nameSchema });

// ---- Auth ----
registry.registerPath({
  method: "post",
  path: "/auth/login",
  tags: ["auth"],
  summary: "Log in with PAM credentials (may require a second 2FA step)",
  request: { body: json(loginSchema) },
  responses: {
    200: { description: "Session issued, or a 2FA challenge (`twoFactorRequired`)" },
    401: { description: "Invalid credentials or not an admin" },
    429: { description: "Rate limited" },
  },
});
registry.registerPath({
  method: "post",
  path: "/auth/login/totp",
  tags: ["auth"],
  summary: "Complete a 2FA login with a TOTP or recovery code",
  request: { body: json(totpLoginSchema) },
  responses: { 200: { description: "Session issued" }, 401: { description: "Invalid code" } },
});
registry.registerPath({
  method: "post",
  path: "/auth/logout",
  tags: ["auth"],
  summary: "Clear the session cookie and revoke the session",
  responses: { 200: jsonRes(messageOnly) },
});
registry.registerPath({
  method: "get",
  path: "/auth/me",
  tags: ["auth"],
  summary: "The current session's user",
  security: secured,
  responses: { 200: jsonRes(meResponse), 401: { description: "Not authenticated" } },
});

// ---- System ----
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

// ---- Shares (SMB) ----
registry.registerPath({
  method: "get",
  path: "/shares",
  tags: ["shares"],
  summary: "List SMB shares and NFS exports",
  security: secured,
  responses: { 200: { description: "Shares and exports" } },
});
registry.registerPath({
  method: "post",
  path: "/shares/smb",
  tags: ["shares"],
  summary: "Create or replace an SMB share",
  security: secured,
  request: { body: json(smbBodySchema) },
  responses: { 200: { description: "The upserted share" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "put",
  path: "/shares/smb/{name}",
  tags: ["shares"],
  summary: "Update an SMB share",
  security: secured,
  request: { params: nameParam, body: json(smbUpdateSchema) },
  responses: { 200: { description: "The updated share" } },
});
registry.registerPath({
  method: "delete",
  path: "/shares/smb/{name}",
  tags: ["shares"],
  summary: "Delete an SMB share",
  security: secured,
  request: { params: nameParam },
  responses: { 200: jsonRes(messageOnly) },
});
