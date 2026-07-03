/**
 * Virtualization (Proxmox) routes: availability, guest inventory + lifecycle,
 * create-form options, manual VM/LXC creation, and the community-scripts
 * catalog. All bodies/params are zod-validated; every shell-out lives in
 * services/proxmox.ts behind the args-array exec wrapper.
 *
 * The interactive console WebSocket (/ws/proxmox/console) is wired up in
 * index.ts since it attaches to the HTTP server, not this router.
 */
import { Router } from "express";
import { z } from "zod";
import {
  createLxc,
  createVm,
  getAvailable,
  getGuestRrd,
  getOptions,
  getScripts,
  guestAction,
  listBackups,
  listGuests,
  OS_TYPES,
  restoreBackup,
} from "../services/proxmox.js";
import { asyncHandler } from "../util/errors.js";

export const proxmoxRouter = Router();

// --- shared validators ----------------------------------------------------

const typeParam = z.enum(["qemu", "lxc"]);
const actionParam = z.enum(["start", "stop", "shutdown", "reboot"]);
const vmidParam = z.coerce.number().int().positive();
// PVE node id (the host's short hostname). Constrained so it can only be a bare
// hostname token before it reaches the pvesh path.
const nodeParam = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,63}$/, "invalid node name");
const timeframeParam = z.enum(["hour", "day", "week"]);

// Storage names, bridges, and volids are interpolated into single argv tokens
// (e.g. "<storage>:<diskGB>"); they never reach a shell, but we still constrain
// them so they can't smuggle extra commas/options into the qm/pct option parser.
const storageName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, "invalid storage name");
const bridgeName = z.string().regex(/^vmbr\d+$/, "invalid bridge name");
const volid = z.string().min(1).max(256).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,254}$/, "invalid volume id");
// VM names must be DNS-style for qm; LXC hostnames likewise.
const hostName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/, "must be a valid hostname");

const cores = z.number().int().min(1).max(512);
const memoryMB = z.number().int().min(16).max(4 * 1024 * 1024);
const diskGB = z.number().int().min(1).max(65536);

// Optional cloud-init (QEMU only). All bounded; values become single argv
// tokens for `qm` (no shell). sshkeys is URL-encoded downstream, so the raw key
// text is validated loosely but length-capped.
const ciuser = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, "invalid cloud-init user");
const sshkeys = z.string().max(4096).regex(/^[A-Za-z0-9+/=@:. _\r\n-]+$/, "invalid SSH public key");
const ipconfig0 = z.string().max(128).regex(/^[A-Za-z0-9=,.:/_-]+$/, "invalid ipconfig");

export const vmBodySchema = z.object({
  name: hostName,
  cores,
  memoryMB,
  diskGB,
  storage: storageName,
  isoVolid: volid.optional(),
  bridge: bridgeName,
  ostype: z.enum(OS_TYPES).optional(),
  ciuser: ciuser.optional(),
  sshkeys: sshkeys.optional(),
  ipconfig0: ipconfig0.optional(),
});

export const restoreBodySchema = z.object({
  volid,
  storage: storageName,
  vmid: z.number().int().positive(),
  type: typeParam,
  force: z.boolean().optional(),
});

export const lxcBodySchema = z.object({
  hostname: hostName,
  templateVolid: volid,
  cores,
  memoryMB,
  diskGB,
  storage: storageName,
  bridge: bridgeName,
  // No newlines: the password is handed to `pct` over stdin as two lines
  // (value + confirmation), so an embedded newline would corrupt that exchange.
  password: z
    .string()
    .min(1)
    .max(128)
    .refine((p) => !/[\r\n]/.test(p), "Password cannot contain newlines"),
  unprivileged: z.boolean().optional().default(true),
  startOnCreate: z.boolean().optional().default(false),
});

// --- routes ----------------------------------------------------------------

// GET /api/proxmox/available
proxmoxRouter.get(
  "/available",
  asyncHandler(async (_req, res) => {
    res.json(await getAvailable());
  }),
);

// GET /api/proxmox/guests
proxmoxRouter.get(
  "/guests",
  asyncHandler(async (_req, res) => {
    res.json(await listGuests());
  }),
);

// POST /api/proxmox/guests/:type/:vmid/:action
proxmoxRouter.post(
  "/guests/:type/:vmid/:action",
  asyncHandler(async (req, res) => {
    const type = typeParam.parse(req.params.type);
    const vmid = vmidParam.parse(req.params.vmid);
    const action = actionParam.parse(req.params.action);
    await guestAction(type, vmid, action);
    res.status(202).json({ ok: true });
  }),
);

// GET /api/proxmox/:node/:type/:vmid/rrddata?timeframe=hour|day|week
proxmoxRouter.get(
  "/:node/:type/:vmid/rrddata",
  asyncHandler(async (req, res) => {
    const node = nodeParam.parse(req.params.node);
    const type = typeParam.parse(req.params.type);
    const vmid = vmidParam.parse(req.params.vmid);
    const timeframe = timeframeParam.parse(req.query.timeframe ?? "hour");
    res.json(await getGuestRrd(node, type, vmid, timeframe));
  }),
);

// GET /api/proxmox/options
proxmoxRouter.get(
  "/options",
  asyncHandler(async (_req, res) => {
    res.json(await getOptions());
  }),
);

// POST /api/proxmox/vm
proxmoxRouter.post(
  "/vm",
  asyncHandler(async (req, res) => {
    const body = vmBodySchema.parse(req.body);
    const vmid = await createVm(body);
    res.status(201).json({ vmid });
  }),
);

// POST /api/proxmox/lxc
proxmoxRouter.post(
  "/lxc",
  asyncHandler(async (req, res) => {
    const body = lxcBodySchema.parse(req.body);
    const vmid = await createLxc(body);
    res.status(201).json({ vmid });
  }),
);

// GET /api/proxmox/backups?storage=<storage>
proxmoxRouter.get(
  "/backups",
  asyncHandler(async (req, res) => {
    const storage = storageName.parse(req.query.storage);
    res.json(await listBackups(storage));
  }),
);

// POST /api/proxmox/restore
proxmoxRouter.post(
  "/restore",
  asyncHandler(async (req, res) => {
    const body = restoreBodySchema.parse(req.body);
    await restoreBackup(body);
    res.status(202).json({ vmid: body.vmid });
  }),
);

// GET /api/proxmox/scripts
proxmoxRouter.get(
  "/scripts",
  asyncHandler(async (_req, res) => {
    res.json(await getScripts());
  }),
);
