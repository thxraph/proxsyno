/**
 * Scheduled backup jobs. All routes require auth (mounted behind requireAuth).
 * The job name is the stable id and is reused in the systemd unit name, so it is
 * charset-validated by nameSchema (^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,31}$).
 */
import { Router } from "express";
import { z } from "zod";
import { nameSchema } from "../util/validate.js";
import {
  deleteBackupJob,
  listBackupJobs,
  runBackupJob,
  upsertBackupJob,
  type BackupJobConfig,
} from "../services/backup.js";
import { asyncHandler } from "../util/errors.js";

export const backupsRouter = Router();

const absPath = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^\//, "Must be an absolute path")
  .refine((p) => !p.includes("\0") && !p.includes("\n"), "Invalid path");

const scheduleSchema = z.object({
  frequency: z.enum(["disabled", "daily", "weekly", "monthly"]),
  weekday: z.number().int().min(0).max(6),
  day: z.number().int().min(1).max(28),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});

// Body for create (name included) and update (name comes from the URL).
export const bodySchema = z.object({
  source: absPath,
  dest: absPath,
  mirror: z.boolean(),
  schedule: scheduleSchema,
});

// GET /api/backups
backupsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await listBackupJobs());
  }),
);

// POST /api/backups
backupsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { name, ...rest } = z.object({ name: nameSchema }).merge(bodySchema).parse(req.body);
    const cfg: BackupJobConfig = { name, ...rest };
    res.status(201).json(await upsertBackupJob(cfg, false));
  }),
);

// PUT /api/backups/:name
backupsRouter.put(
  "/:name",
  asyncHandler(async (req, res) => {
    const name = nameSchema.parse(req.params.name);
    const cfg: BackupJobConfig = { name, ...bodySchema.parse(req.body) };
    res.json(await upsertBackupJob(cfg, true));
  }),
);

// DELETE /api/backups/:name
backupsRouter.delete(
  "/:name",
  asyncHandler(async (req, res) => {
    await deleteBackupJob(nameSchema.parse(req.params.name));
    res.status(204).end();
  }),
);

// POST /api/backups/:name/run — run now (in-process)
backupsRouter.post(
  "/:name/run",
  asyncHandler(async (req, res) => {
    res.json(await runBackupJob(nameSchema.parse(req.params.name)));
  }),
);
