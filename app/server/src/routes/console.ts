/**
 * Guest VNC console — the REST half of the handshake. The browser POSTs here to
 * mint a Proxmox vncproxy; it gets back the VNC password (`ticket`) and a
 * single-use `token`. It then opens the RFB WebSocket at
 * /ws/pve/console?token=... which swaps the token for the pre-created proxy and
 * bridges raw bytes (see index.ts). Splitting it this way lets noVNC own the
 * socket from `open`, which it requires to start the RFB handshake.
 */
import { Router } from "express";
import { z } from "zod";
import { createVncProxy, createSpiceProxy, registerProxy } from "../services/pveconsole.js";
import { asyncHandler } from "../util/errors.js";

export const consoleRouter = Router();

const nodeSchema = z
  .string()
  .regex(/^[a-zA-Z0-9._-]+$/)
  .refine((v) => !v.includes(".."), "Invalid node");

export const schema = z.object({
  node: nodeSchema,
  type: z.enum(["qemu", "lxc"]),
  vmid: z.number().int().positive(),
});

// SPICE is qemu-only (LXC has no SPICE display).
export const spiceSchema = z.object({
  node: nodeSchema,
  vmid: z.number().int().positive(),
});

// POST /api/console/vnc → { ticket, token }
consoleRouter.post(
  "/vnc",
  asyncHandler(async (req, res) => {
    const params = schema.parse(req.body);
    const proxy = await createVncProxy(params);
    const token = registerProxy(proxy);
    res.json({ ticket: proxy.ticket, token });
  }),
);

// POST /api/console/spice → { vv, filename } — a virt-viewer connection file the
// browser downloads to launch the user's native SPICE client. `proxy` is the
// host the user reached us on, so the client dials the right node address.
consoleRouter.post(
  "/spice",
  asyncHandler(async (req, res) => {
    const params = spiceSchema.parse(req.body);
    const host = req.hostname;
    const proxy = host && /^[a-zA-Z0-9.:-]+$/.test(host) ? host : undefined;
    const result = await createSpiceProxy({ ...params, proxy });
    res.json(result);
  }),
);
