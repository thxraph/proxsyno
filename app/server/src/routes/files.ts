/**
 * Jailed file-browser routes. The jail logic lives in services/fsbrowse.ts;
 * these handlers stay thin and rely on that module to enforce realpath checks.
 */
import path from "node:path";
import { createReadStream } from "node:fs";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import {
  deletePath,
  listDir,
  makeDir,
  renamePath,
  resolveFileForDownload,
  resolveUploadDir,
  searchDir,
} from "../services/fsbrowse.js";
import { ApiError, asyncHandler } from "../util/errors.js";
import { pathSchema, sanitizeUploadFilename } from "../util/validate.js";

export const filesRouter = Router();

const pathQuerySchema = z.object({ path: pathSchema });

/**
 * Multer disk storage that streams the upload straight into the (validated)
 * jailed directory. The destination callback resolves+jails the query path; the
 * filename callback strips any path components so a client can't traverse via
 * the multipart filename.
 */
const upload = multer({
  limits: { fileSize: config.maxUploadBytes },
  storage: multer.diskStorage({
    destination(req, _file, cb) {
      const parsed = pathQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        cb(ApiError.badRequest("query parameter 'path' is required"), "");
        return;
      }
      resolveUploadDir(parsed.data.path)
        .then((dir) => cb(null, dir))
        .catch((err) => cb(err as Error, ""));
    },
    filename(_req, file, cb) {
      // Only ever the basename; reject empty/relative escapes.
      const base = sanitizeUploadFilename(file.originalname);
      if (!base || base === "." || base === "..") {
        cb(ApiError.badRequest("Invalid upload filename"), "");
        return;
      }
      cb(null, base);
    },
  }),
});

// GET /api/files/list?path=...
filesRouter.get(
  "/list",
  asyncHandler(async (req, res) => {
    const { path: p } = pathQuerySchema.parse(req.query);
    res.json(await listDir(p));
  }),
);

// GET /api/files/search?path=...&q=...
const searchQuerySchema = z.object({
  path: pathSchema,
  q: z.string().min(1).max(255).regex(/^[^\0\n\r]+$/, "invalid query"),
});
filesRouter.get(
  "/search",
  asyncHandler(async (req, res) => {
    const { path: p, q } = searchQuerySchema.parse(req.query);
    res.json(await searchDir(p, q));
  }),
);

// GET /api/files/download?path=...
filesRouter.get(
  "/download",
  asyncHandler(async (req, res) => {
    const { path: p } = pathQuerySchema.parse(req.query);
    const { absPath, filename } = await resolveFileForDownload(p);

    res.setHeader("Content-Type", "application/octet-stream");
    // RFC 5987 encoding so non-ASCII filenames survive the header.
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename.replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );

    const stream = createReadStream(absPath);
    stream.on("error", (err) => {
      if (!res.headersSent) res.status(500);
      res.end();
      void err;
    });
    stream.pipe(res);
  }),
);

// POST /api/files/upload?path=...  (multipart/form-data, field "files", 1+ files)
filesRouter.post(
  "/upload",
  upload.array("files"),
  asyncHandler(async (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      throw ApiError.badRequest("No files provided (expected multipart field 'files')");
    }
    res.status(201).json({
      uploaded: files.map((f) => ({
        name: f.filename,
        sizeBytes: f.size,
        path: path.join(f.destination, f.filename),
      })),
    });
  }),
);

// POST /api/files/mkdir  {path}
filesRouter.post(
  "/mkdir",
  asyncHandler(async (req, res) => {
    const { path: p } = z.object({ path: pathSchema }).parse(req.body);
    const created = await makeDir(p);
    res.status(201).json({ path: created });
  }),
);

// POST /api/files/delete  {path}  -> 204
filesRouter.post(
  "/delete",
  asyncHandler(async (req, res) => {
    const { path: p } = z.object({ path: pathSchema }).parse(req.body);
    await deletePath(p);
    res.status(204).end();
  }),
);

// POST /api/files/rename  {from,to}
filesRouter.post(
  "/rename",
  asyncHandler(async (req, res) => {
    const { from, to } = z.object({ from: pathSchema, to: pathSchema }).parse(req.body);
    const result = await renamePath(from, to);
    res.status(200).json(result);
  }),
);
