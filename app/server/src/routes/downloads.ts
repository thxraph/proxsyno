/**
 * Download Station routes. Handlers stay thin; the engine + jail logic lives in
 * services/downloads.ts. URLs are restricted to http/https/magnet and the
 * destination is validated as an absolute path (then jailed in the service).
 */
import { Router } from "express";
import { z } from "zod";
import {
  actionDownload,
  addDownload,
  getCapabilities,
  listDownloads,
  removeDownload,
} from "../services/downloads.js";
import {
  actionQbTorrent,
  addQbTorrent,
  getQbStatus,
} from "../services/qbittorrent.js";
import { asyncHandler } from "../util/errors.js";
import { pathSchema } from "../util/validate.js";

export const downloadsRouter = Router();

const urlSchema = z
  .string()
  .min(1)
  .max(8192)
  .refine((v) => /^(https?|magnet):/i.test(v), "URL must be http(s) or magnet");

export const addSchema = z.object({ url: urlSchema, dest: pathSchema });
const actionSchema = z.enum(["pause", "resume", "cancel"]);
const idSchema = z.string().uuid();

// qBittorrent v1 info-hashes are 40 hex chars; v2 are 64. Accept either.
const hashSchema = z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i, "invalid torrent hash");
const qbActionSchema = z.enum(["pause", "resume", "remove"]);
export const qbAddSchema = z.object({ url: urlSchema });

// GET /api/downloads  -> list jobs (frontend polls this)
downloadsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await listDownloads());
  }),
);

// GET /api/downloads/capabilities -> { engine, magnet }
downloadsRouter.get(
  "/capabilities",
  asyncHandler(async (_req, res) => {
    res.json(await getCapabilities());
  }),
);

// POST /api/downloads  {url, dest}
downloadsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { url, dest } = addSchema.parse(req.body);
    res.status(201).json(await addDownload(url, dest));
  }),
);

// POST /api/downloads/:id/:action  (pause|resume|cancel)
downloadsRouter.post(
  "/:id/:action",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const action = actionSchema.parse(req.params.action);
    res.json(await actionDownload(id, action));
  }),
);

// DELETE /api/downloads/:id  -> remove the job (finished files are left in place)
downloadsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    await removeDownload(id);
    res.status(204).end();
  }),
);

// --- qBittorrent backend (second Download Station engine) -------------------

// GET /api/downloads/qbittorrent -> { available, configured, ui, torrents[] }
// Never throws when qBittorrent is down/unset — degrades to available:false.
downloadsRouter.get(
  "/qbittorrent",
  asyncHandler(async (_req, res) => {
    res.json(await getQbStatus());
  }),
);

// POST /api/downloads/qbittorrent  {url}  (magnet or http(s) .torrent)
downloadsRouter.post(
  "/qbittorrent",
  asyncHandler(async (req, res) => {
    const { url } = qbAddSchema.parse(req.body);
    await addQbTorrent(url);
    res.status(201).json({ ok: true });
  }),
);

// POST /api/downloads/qbittorrent/:hash/:action  (pause|resume|remove)
downloadsRouter.post(
  "/qbittorrent/:hash/:action",
  asyncHandler(async (req, res) => {
    const hash = hashSchema.parse(req.params.hash);
    const action = qbActionSchema.parse(req.params.action);
    await actionQbTorrent(hash, action);
    res.json({ ok: true });
  }),
);

// GET /api/downloads/qbittorrent/rss -> RSS auto-download watch rules.
// Deferred: reading/managing qBittorrent's RSS rules is a larger surface than
// this MVP needs. Stubbed so the endpoint exists and the UI can note it.
downloadsRouter.get(
  "/qbittorrent/rss",
  asyncHandler(async (_req, res) => {
    res.json({ deferred: true, rules: [] });
  }),
);
