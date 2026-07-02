import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { messageOnly } from "./common.js";
import { loginSchema, totpLoginSchema, codeSchema } from "../../routes/auth.js";

const meResponse = z
  .object({ name: z.string(), isAdmin: z.boolean(), role: z.enum(["admin", "viewer"]) })
  .openapi("Me");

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
registry.registerPath({
  method: "get",
  path: "/auth/sessions",
  tags: ["auth"],
  summary: "List the current user's active sessions",
  security: secured,
  responses: { 200: { description: "`{ sessions }` with the current one flagged" } },
});
registry.registerPath({
  method: "delete",
  path: "/auth/sessions/{jti}",
  tags: ["auth"],
  summary: "Revoke a session by id",
  security: secured,
  request: { params: z.object({ jti: z.string().uuid() }) },
  responses: { 204: { description: "Revoked" }, 404: { description: "Session not found" } },
});
registry.registerPath({
  method: "get",
  path: "/auth/2fa",
  tags: ["auth"],
  summary: "Whether 2FA is enabled for the current user",
  security: secured,
  responses: { 200: jsonRes(z.object({ enabled: z.boolean() })) },
});
registry.registerPath({
  method: "post",
  path: "/auth/2fa/setup",
  tags: ["auth"],
  summary: "Begin 2FA enrollment (returns an unconfirmed secret + QR)",
  security: secured,
  responses: {
    200: jsonRes(
      z.object({ secret: z.string(), otpauthUrl: z.string(), qrDataUrl: z.string() }),
      "Enrollment material",
    ),
  },
});
registry.registerPath({
  method: "post",
  path: "/auth/2fa/enable",
  tags: ["auth"],
  summary: "Confirm a code to enable 2FA (returns one-time recovery codes)",
  security: secured,
  request: { body: json(codeSchema) },
  responses: {
    200: jsonRes(z.object({ recoveryCodes: z.array(z.string()) }), "Recovery codes (shown once)"),
    400: { description: "Invalid code" },
  },
});
registry.registerPath({
  method: "post",
  path: "/auth/2fa/disable",
  tags: ["auth"],
  summary: "Disable 2FA (requires a current code)",
  security: secured,
  request: { body: json(codeSchema) },
  responses: { 204: { description: "Disabled" }, 400: { description: "Invalid code" } },
});
