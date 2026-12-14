/**
 * Jailed file-browser routes. The jail logic lives in services/fsbrowse.ts;
 * these handlers stay thin and rely on that module to enforce realpath checks.
 */
import path from "node:path";
import { createReadStream } from "node:fs";
import { open, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import {
  copyPath,
  deletePath,
  listDir,
  makeDir,
  renamePath,
  resolveFileForDownload,
  resolveFileForPreview,
  resolveUploadDir,
  resolveZipSelection,
  searchDir,
} from "../services/fsbrowse.js";
import { spawnStream } from "../util/exec.js";
import {
  PDF_PREVIEW_MAX_BYTES,
  TEXT_PREVIEW_BYTES,
  decodeTextPreview,
  looksBinary,
  previewKindForName,
} from "../services/preview.js";
import { ApiError, asyncHandler } from "../util/errors.js";
import { pathSchema, sanitizeUploadFilename } from "../util/validate.js";

export const filesRouter = Router();

const pathQuerySchema = z.object({ path: pathSchema });

/**
 * Multer disk storage that streams each upload into the (validated) jailed
 * directory under a random temporary name; the route handler then renames it to
 * the sanitised client filename. The destination callback resolves+jails the
 * query path; the filename callback strips any path components so a client can't
 * traverse via the multipart filename.
 *
 * Why a temp name + rename rather than writing straight to the final path: a
 * pre-planted symlink at the target (e.g. via an SMB share) would otherwise be
 * followed by createWriteStream and redirect the write OUTSIDE the jail as root.
 * `rename` replaces the symlink itself instead of writing through it.
 */
const upload = multer({
  defParamCharset: "utf8",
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
      // Validate early (reject empty/relative escapes) so a bad name never writes
      // a temp file. The final name is re-derived from originalname in the handler.
      const base = sanitizeUploadFilename(file.originalname);
      if (!base || base === "." || base === "..") {
        cb(ApiError.badRequest("Invalid upload filename"), "");
        return;
      }
      cb(null, `.proxsyno-upload-${randomUUID()}`);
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
    res.on("close", () => stream.destroy()); // don't leak the fd if the client aborts
    stream.pipe(res);
  }),
);

// GET /api/files/preview?path=...
// text/markdown → JSON { kind, content, truncated } (bounded to TEXT_PREVIEW_BYTES);
// pdf → streamed inline with application/pdf. Reuses the download jail resolution.
filesRouter.get(
  "/preview",
  asyncHandler(async (req, res) => {
    const { path: p } = pathQuerySchema.parse(req.query);
    const { absPath, filename, sizeBytes } = await resolveFileForPreview(p);

    const kind = previewKindForName(filename);
    if (!kind) {
      throw ApiError.badRequest("This file type can't be previewed");
    }

    if (kind === "pdf") {
      if (sizeBytes > PDF_PREVIEW_MAX_BYTES) {
        throw ApiError.badRequest("PDF is too large to preview");
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `inline; filename="${filename.replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      );
      const stream = createReadStream(absPath);
      stream.on("error", (err) => {
        if (!res.headersSent) res.status(500);
        res.end();
        void err;
      });
      res.on("close", () => stream.destroy()); // don't leak the fd if the client aborts
      stream.pipe(res);
      return;
    }

    // text/markdown: read only the first TEXT_PREVIEW_BYTES so a huge file can't
    // blow up memory; `truncated` tells the client the rest was cut.
    const fh = await open(absPath, "r");
    try {
      const buf = Buffer.alloc(Math.min(sizeBytes, TEXT_PREVIEW_BYTES));
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      const sample = buf.subarray(0, bytesRead);
      if (looksBinary(sample)) {
        throw ApiError.badRequest("This file looks binary and can't be previewed as text");
      }
      const { content, truncated } = decodeTextPreview(sample, sizeBytes);
      res.json({ kind, content, truncated });
    } finally {
      await fh.close();
    }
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
    // Rename each temp file to its sanitised name (re-derived from originalname,
    // already validated by the storage filename callback). `rename` replaces a
    // symlink at the target rather than writing through it, keeping the write
    // inside the jail.
    const uploaded = [];
    for (const f of files) {
      const name = sanitizeUploadFilename(f.originalname);
      const dest = path.join(f.destination, name);
      await rename(path.join(f.destination, f.filename), dest);
      uploaded.push({ name, sizeBytes: f.size, path: dest });
    }
    res.status(201).json({ uploaded });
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

// POST /api/files/copy  {from,to}
export const copyBodySchema = z.object({ from: pathSchema, to: pathSchema });
filesRouter.post(
  "/copy",
  asyncHandler(async (req, res) => {
    const { from, to } = copyBodySchema.parse(req.body);
    const result = await copyPath(from, to);
    res.status(200).json(result);
  }),
);

// GET /api/files/zip?path=<dir>&names=a&names=b...  → streams a .zip of the
// selection (each name a direct child of <dir>). A GET so the browser can fetch
// it via a plain download link; read-only, so viewers may use it too.
export const zipQuerySchema = z.object({
  path: pathSchema,
  names: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : [v])),
});
filesRouter.get(
  "/zip",
  asyncHandler(async (req, res) => {
    const { path: p, names } = zipQuerySchema.parse(req.query);
    const { baseDir, names: safe } = await resolveZipSelection(p, names);

    const filename = `${path.basename(baseDir) || "files"}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename.replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );

    // `-r` recurse dirs, `-y` store symlinks as links (never follow them out of
    // the jail), `-q` quiet, `-` write the archive to stdout. The `--` terminator
    // ensures a filename can never be parsed as a zip option (argv injection).
    // cwd=baseDir so the vetted names are relative. No shell — args via spawnStream.
    const child = spawnStream("zip", ["-r", "-y", "-q", "-", "--", ...safe], { cwd: baseDir });

    child.on("error", (err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      res.removeHeader("Content-Disposition");
      const notFound = (err as NodeJS.ErrnoException).code === "ENOENT";
      res.status(500).json({
        error: {
          code: notFound ? "zip_unavailable" : "zip_failed",
          message: notFound
            ? "The 'zip' tool is not installed on the host."
            : "Failed to create the archive.",
        },
      });
    });
    child.stderr?.resume(); // drain stderr so the child never blocks on it
    child.stdout?.pipe(res);

    // If the client aborts the download, don't leave zip running.
    res.on("close", () => {
      if (!child.killed) child.kill();
    });
  }),
);
