/**
 * Read-only storage routes: disks, md RAID, ZFS pools, and SMART per disk.
 */
import { Router } from "express";
import { z } from "zod";
import {
  addReplacement,
  addSpare,
  failMember,
  getSmart,
  listBlockDevices,
  listBtrfsFilesystems,
  listRaidArrays,
  listZfsPools,
  removeMember,
  removeSpare,
} from "../services/storage.js";
import { getSmartHistory } from "../services/smarthistory.js";
import {
  cancelScrub,
  disableDistroChecks,
  getScrubStatus,
  setScrubSchedule,
  startScrub,
  type ScrubSchedule,
} from "../services/scrub.js";
import {
  cancelSelfTest,
  getSelfTestStatus,
  setSelfTestSchedule,
  startSelfTest,
  type SmartTestSchedule,
} from "../services/smarttest.js";
import { asyncHandler } from "../util/errors.js";

export const storageRouter = Router();

// Device names are restricted to a safe charset before they reach smartctl.
const diskParam = z.string().regex(/^[a-zA-Z0-9]([a-zA-Z0-9_-]*[a-zA-Z0-9])?$/, "invalid disk name");

// md array names are restricted before they reach sysfs paths / unit names.
const arrayParam = z.string().regex(/^md\d+$/, "invalid array name");

export const scrubScheduleSchema = z.object({
  frequency: z.enum(["disabled", "weekly", "monthly"]),
  weekday: z.number().int().min(0).max(6),
  day: z.number().int().min(1).max(28),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});

export const selfTestScheduleSchema = z.object({
  frequency: z.enum(["disabled", "weekly", "monthly"]),
  type: z.enum(["short", "long"]),
  weekday: z.number().int().min(0).max(6),
  day: z.number().int().min(1).max(28),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
});

export const selfTestStartSchema = z.object({ type: z.enum(["short", "long"]) });

export const distroChecksDisableSchema = z.object({}).strict();

// GET /api/storage/disks
storageRouter.get(
  "/disks",
  asyncHandler(async (_req, res) => {
    res.json(await listBlockDevices());
  }),
);

// GET /api/storage/raid
storageRouter.get(
  "/raid",
  asyncHandler(async (_req, res) => {
    res.json(await listRaidArrays());
  }),
);

export const spareBodySchema = z.object({ device: diskParam });

// POST /api/storage/raid/:array/spare
storageRouter.post(
  "/raid/:array/spare",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    const { device } = spareBodySchema.parse(req.body);
    res.json(await addSpare(array, device));
  }),
);

// DELETE /api/storage/raid/:array/spare/:device
storageRouter.delete(
  "/raid/:array/spare/:device",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    const device = diskParam.parse(req.params.device);
    await removeSpare(array, device);
    res.status(204).end();
  }),
);

// --- Disk replacement wizard (fail → remove → add) ------------------------

// POST /api/storage/raid/:array/fail — mark an active member faulty.
storageRouter.post(
  "/raid/:array/fail",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    const { device } = spareBodySchema.parse(req.body);
    res.json(await failMember(array, device));
  }),
);

// POST /api/storage/raid/:array/remove — remove a faulty/detached member.
storageRouter.post(
  "/raid/:array/remove",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    const { device } = spareBodySchema.parse(req.body);
    res.json(await removeMember(array, device));
  }),
);

// POST /api/storage/raid/:array/replace — add a replacement disk (erases it).
export const replaceBodySchema = z.object({ device: diskParam, confirm: z.literal(true) });
storageRouter.post(
  "/raid/:array/replace",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    const { device } = replaceBodySchema.parse(req.body);
    res.json(await addReplacement(array, device));
  }),
);

// GET /api/storage/zfs
storageRouter.get(
  "/zfs",
  asyncHandler(async (_req, res) => {
    res.json(await listZfsPools());
  }),
);

// GET /api/storage/btrfs
storageRouter.get(
  "/btrfs",
  asyncHandler(async (_req, res) => {
    res.json(await listBtrfsFilesystems());
  }),
);

// GET /api/storage/smart/history?range=7d|30d — must precede /smart/:disk so
// "history" isn't captured as a disk name.
storageRouter.get(
  "/smart/history",
  asyncHandler(async (req, res) => {
    const { range } = z
      .object({ range: z.enum(["7d", "30d"]).default("7d") })
      .parse(req.query);
    res.json(await getSmartHistory(range));
  }),
);

// GET /api/storage/smart/:disk
storageRouter.get(
  "/smart/:disk",
  asyncHandler(async (req, res) => {
    const disk = diskParam.parse(req.params.disk);
    res.json(await getSmart(disk));
  }),
);

// GET /api/storage/scrub
storageRouter.get(
  "/scrub",
  asyncHandler(async (_req, res) => {
    res.json(await getScrubStatus());
  }),
);

// POST /api/storage/scrub/distro-checks/disable — disable mdadm's own mdcheck
// timers (fixed unit names) that duplicate a proxsyno scrub schedule.
storageRouter.post(
  "/scrub/distro-checks/disable",
  asyncHandler(async (req, res) => {
    distroChecksDisableSchema.parse(req.body ?? {});
    res.json(await disableDistroChecks());
  }),
);

// PUT /api/storage/scrub/:array
storageRouter.put(
  "/scrub/:array",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    const body: ScrubSchedule = scrubScheduleSchema.parse(req.body);
    res.json(await setScrubSchedule(array, body));
  }),
);

// POST /api/storage/scrub/:array/start
storageRouter.post(
  "/scrub/:array/start",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    await startScrub(array);
    res.status(204).end();
  }),
);

// POST /api/storage/scrub/:array/cancel
storageRouter.post(
  "/scrub/:array/cancel",
  asyncHandler(async (req, res) => {
    const array = arrayParam.parse(req.params.array);
    await cancelScrub(array);
    res.status(204).end();
  }),
);

// GET /api/storage/selftest
storageRouter.get(
  "/selftest",
  asyncHandler(async (_req, res) => {
    res.json(await getSelfTestStatus());
  }),
);

// PUT /api/storage/selftest/:disk
storageRouter.put(
  "/selftest/:disk",
  asyncHandler(async (req, res) => {
    const disk = diskParam.parse(req.params.disk);
    const body: SmartTestSchedule = selfTestScheduleSchema.parse(req.body);
    res.json(await setSelfTestSchedule(disk, body));
  }),
);

// POST /api/storage/selftest/:disk/start
storageRouter.post(
  "/selftest/:disk/start",
  asyncHandler(async (req, res) => {
    const disk = diskParam.parse(req.params.disk);
    const body = selfTestStartSchema.parse(req.body);
    await startSelfTest(disk, body.type);
    res.status(204).end();
  }),
);

// POST /api/storage/selftest/:disk/cancel
storageRouter.post(
  "/selftest/:disk/cancel",
  asyncHandler(async (req, res) => {
    const disk = diskParam.parse(req.params.disk);
    await cancelSelfTest(disk);
    res.status(204).end();
  }),
);
