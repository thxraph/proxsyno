/**
 * Scheduled guest backups (per-guest vzdump on a systemd timer). All routes
 * require auth (mounted behind requireAuth). The job name is the stable id and is
 * reused in the systemd unit name, so it is charset-validated by nameSchema
 * (^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,31}$).
 */
import { Router } from "express";
import { z } from "zod";
import { nameSchema } from "../util/validate.js";
import {
  deleteGuestBackupJob,
  listGuestBackupJobs,
  runGuestBackupJob,
  upsertGuestBackupJob,
  type GuestBackupJobConfig,
} from "../services/guestbackup.js";
import { asyncHandler } from "../util/errors.js";

export const guestBackupsRouter = Router();

// Proxmox storage id: passed to vzdump as an arg (execFile, no shell) but still
// charset-restricted as defence in depth.
const storageSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, "Invalid storage id");

const scheduleSchema = z.object({
  frequency: z.enum(["disabled", "daily", "weekly", "monthly"]),
  weekday: z.number().int().min(0).max(6),
  day: z.number().int().min(1).max(28),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});

// Body for create (name included) and update (name comes from the URL).
export const bodySchema = z.object({
  vmid: z.number().int().positive(),
  storage: storageSchema,
  keep: z.number().int().min(0).max(1000),
  schedule: scheduleSchema,
});

// GET /api/guest-backups
guestBackupsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await listGuestBackupJobs());
  }),
);

// POST /api/guest-backups
guestBackupsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { name, ...rest } = z.object({ name: nameSchema }).merge(bodySchema).parse(req.body);
    const cfg: GuestBackupJobConfig = { name, ...rest };
    res.status(201).json(await upsertGuestBackupJob(cfg, false));
  }),
);

// PUT /api/guest-backups/:name
guestBackupsRouter.put(
  "/:name",
  asyncHandler(async (req, res) => {
    const name = nameSchema.parse(req.params.name);
    const cfg: GuestBackupJobConfig = { name, ...bodySchema.parse(req.body) };
    res.json(await upsertGuestBackupJob(cfg, true));
  }),
);

// DELETE /api/guest-backups/:name
guestBackupsRouter.delete(
  "/:name",
  asyncHandler(async (req, res) => {
    await deleteGuestBackupJob(nameSchema.parse(req.params.name));
    res.status(204).end();
  }),
);

// POST /api/guest-backups/:name/run — run now (in-process)
guestBackupsRouter.post(
  "/:name/run",
  asyncHandler(async (req, res) => {
    res.json(await runGuestBackupJob(nameSchema.parse(req.params.name)));
  }),
);
