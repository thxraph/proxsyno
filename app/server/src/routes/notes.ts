/**
 * Note Station routes. Mounted at /api/notes (auth-guarded with every other
 * domain in index.ts). Notebook/title/tag values are stored only inside the
 * JSON db — never in a shell or a filesystem path — so they take a permissive
 * "no control characters" schema rather than the strict NAME_REGEX.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config.js";
import {
  addAttachment,
  createNote,
  deleteAttachment,
  deleteNote,
  getNote,
  listNotebooks,
  listNotes,
  resolveAttachmentForDownload,
  resolveAttachmentUploadDir,
  updateNote,
} from "../services/notes.js";
import { ApiError, asyncHandler } from "../util/errors.js";
import { sanitizeUploadFilename } from "../util/validate.js";

export const notesRouter = Router();

const NO_CTRL = /^[^\0\n\r]*$/;

const titleSchema = z.string().trim().min(1).max(200).regex(NO_CTRL, "no control characters");
const notebookSchema = z.string().trim().min(1).max(100).regex(NO_CTRL, "no control characters");
const bodySchema = z.string().max(200_000);
const tagsSchema = z
  .array(z.string().trim().min(1).max(50).regex(NO_CTRL, "no control characters"))
  .max(64);
const idSchema = z.string().uuid();

export const createSchema = z.object({
  title: titleSchema,
  notebook: notebookSchema.optional(),
  body: bodySchema.optional(),
  tags: tagsSchema.optional(),
});

export const updateSchema = z
  .object({
    title: titleSchema.optional(),
    notebook: notebookSchema.optional(),
    body: bodySchema.optional(),
    tags: tagsSchema.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "no fields to update" });

const listQuerySchema = z.object({
  q: z.string().max(200).optional(),
  tag: z.string().trim().min(1).max(50).regex(NO_CTRL, "no control characters").optional(),
});

/**
 * Multer disk storage for note attachments. The destination resolves the note's
 * jailed attachment dir (404s if the note is absent); the on-disk filename is a
 * fresh server UUID — the client-supplied name is never used to build a path.
 */
const attachmentUpload = multer({
  defParamCharset: "utf8",
  limits: { fileSize: config.maxUploadBytes },
  storage: multer.diskStorage({
    destination(req, _file, cb) {
      const parsed = idSchema.safeParse(req.params.id);
      if (!parsed.success) {
        cb(ApiError.badRequest("invalid note id"), "");
        return;
      }
      resolveAttachmentUploadDir(parsed.data)
        .then((dir) => cb(null, dir))
        .catch((err) => cb(err as Error, ""));
    },
    filename(_req, _file, cb) {
      cb(null, randomUUID());
    },
  }),
});

// GET /api/notes?q=&tag=  → { notebooks, notes } (notes are body-less summaries)
notesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { q, tag } = listQuerySchema.parse(req.query);
    const [notebooks, notes] = await Promise.all([listNotebooks(), listNotes(q, tag)]);
    res.json({ notebooks, notes });
  }),
);

// GET /api/notes/:id  → full note (with body)
notesRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    res.json(await getNote(id));
  }),
);

// POST /api/notes
notesRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    res.status(201).json(await createNote(body));
  }),
);

// PUT /api/notes/:id
notesRouter.put(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const body = updateSchema.parse(req.body);
    res.json(await updateNote(id, body));
  }),
);

// DELETE /api/notes/:id
notesRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    await deleteNote(id);
    res.status(204).end();
  }),
);

// POST /api/notes/:id/attachments  (multipart field "files", 1+ files)
notesRouter.post(
  "/:id/attachments",
  attachmentUpload.array("files"),
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      throw ApiError.badRequest("No files provided (expected multipart field 'files')");
    }
    const attachments = [];
    let recorded = 0;
    try {
      for (const f of files) {
        const filename = sanitizeUploadFilename(f.originalname) || "attachment";
        attachments.push(
          await addAttachment(id, { storedName: f.filename, filename, sizeBytes: f.size }),
        );
        recorded++;
      }
    } catch (err) {
      // Don't leave written-but-unrecorded uploads behind (UUID names we just
      // created ourselves, so removing them is safe).
      await Promise.all(files.slice(recorded).map((f) => fs.rm(f.path, { force: true })));
      throw err;
    }
    res.status(201).json({ attachments });
  }),
);

// GET /api/notes/:id/attachments/:attId  → streams the file
notesRouter.get(
  "/:id/attachments/:attId",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const attId = idSchema.parse(req.params.attId);
    const { handle, filename } = await resolveAttachmentForDownload(id, attId);

    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename.replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    const stream = handle.createReadStream();
    stream.on("error", (err) => {
      if (!res.headersSent) res.status(500);
      res.end();
      void err;
    });
    res.on("close", () => stream.destroy()); // don't leak the fd if the client aborts
    stream.pipe(res);
  }),
);

// DELETE /api/notes/:id/attachments/:attId  → 204
notesRouter.delete(
  "/:id/attachments/:attId",
  asyncHandler(async (req, res) => {
    const id = idSchema.parse(req.params.id);
    const attId = idSchema.parse(req.params.attId);
    await deleteAttachment(id, attId);
    res.status(204).end();
  }),
);
