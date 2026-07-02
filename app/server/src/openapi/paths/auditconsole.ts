import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { schema as vncSchema } from "../../routes/console.js";

// audit (mounted /audit)
registry.registerPath({
  method: "get",
  path: "/audit",
  tags: ["audit"],
  summary: "Read the audit log (newest first)",
  security: secured,
  request: { query: z.object({ limit: z.coerce.number().int().min(1).max(1000).optional() }) },
  responses: { 200: { description: "Recent audit entries" } },
});

// console (mounted /console)
registry.registerPath({
  method: "post",
  path: "/console/vnc",
  tags: ["console"],
  summary: "Mint a Proxmox VNC proxy; returns a VNC ticket and single-use token",
  security: secured,
  request: { body: json(vncSchema) },
  responses: {
    200: jsonRes(
      z.object({ ticket: z.string(), token: z.string() }),
      "VNC password (ticket) and single-use WebSocket token",
    ),
  },
});
// NOTE: the RFB WebSocket upgrade at /ws/pve/console (in index.ts) is a WebSocket
// upgrade, not an express HTTP route — skipped (OpenAPI covers HTTP only).
