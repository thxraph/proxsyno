/**
 * Note Station persistence — a markdown notes store backed by a single atomic
 * JSON file (no external DB). Notes carry a server-generated UUID, so nothing
 * the client supplies is ever used to build a filesystem path.
 *
 * The data directory defaults to /var/lib/proxsyno/notes (override with
 * NOTES_DIR). All mutations are serialised through a tiny promise-chain lock and
 * persisted with a write-tmp-then-rename so a crash never leaves a half-written
 * db.
 */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, rename, rm, writeFile, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { resolveInsideJail } from "./fsbrowse.js";
import { withLock } from "../util/asyncLock.js";
import { ApiError } from "../util/errors.js";

const NOTES_DIR = path.resolve(
  process.env.NOTES_DIR && process.env.NOTES_DIR !== ""
    ? process.env.NOTES_DIR
    : "/var/lib/proxsyno/notes",
);
const DB_PATH = path.join(NOTES_DIR, "notes.json");
const DEFAULT_NOTEBOOK = "My Notebook";

// Attachments live INSIDE the file-browser jail (FILES_ROOT) so the same
// realpath containment guarantees apply. Each note gets its own directory keyed
// by the note's server UUID; each attachment file is stored under its own
// server UUID (never a client-supplied name), so nothing the client sends is
// ever used to build a filesystem path.
const ATTACHMENTS_SUBDIR = path.join(".proxsyno", "note-attachments");

export interface NoteAttachment {
  id: string;
  /** Display filename (sanitized); the on-disk name is the attachment `id`. */
  filename: string;
  sizeBytes: number;
  addedMs: number;
}

export interface Note {
  id: string;
  title: string;
  notebook: string;
  tags: string[];
  body: string;
  attachments: NoteAttachment[];
  createdAt: number;
  updatedAt: number;
}

/** List/tree projection — everything except the body and attachment list. */
export type NoteSummary = Omit<Note, "body" | "attachments">;

interface Db {
  notes: Note[];
}

// ---------------------------------------------------------------------------
// Persistence (atomic, serialised)
// ---------------------------------------------------------------------------

async function readDb(): Promise<Db> {
  try {
    const raw = await readFile(DB_PATH, "utf8");
    const parsed = JSON.parse(raw) as Db;
    if (!parsed || !Array.isArray(parsed.notes)) return { notes: [] };
    // Backfill fields added after a note was first written so older dbs load.
    for (const n of parsed.notes) {
      if (!Array.isArray(n.tags)) n.tags = [];
      if (!Array.isArray(n.attachments)) n.attachments = [];
    }
    return parsed;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { notes: [] };
    throw err;
  }
}

async function writeDb(db: Db): Promise<void> {
  await mkdir(NOTES_DIR, { recursive: true });
  const tmp = `${DB_PATH}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  await rename(tmp, DB_PATH);
}

// Read-modify-write cycles are serialised via withLock(DB_PATH, ...) so
// concurrent requests can't clobber each other. Reads that don't mutate go
// straight to readDb (rename is atomic).

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

function toSummary(n: Note): NoteSummary {
  const { body: _body, attachments: _attachments, ...rest } = n;
  void _body;
  void _attachments;
  return rest;
}

function byUpdatedDesc(a: NoteSummary, b: NoteSummary): number {
  return b.updatedAt - a.updatedAt;
}

/**
 * Keep only notes carrying `tag` (case-insensitive exact match on a whole tag).
 * Pure — no I/O — so it is unit-tested directly.
 */
export function filterNotesByTag<T extends { tags: string[] }>(notes: T[], tag: string): T[] {
  const needle = tag.trim().toLowerCase();
  if (needle === "") return notes;
  return notes.filter((n) => n.tags.some((t) => t.toLowerCase() === needle));
}

/** All notes as summaries, newest first. Optional case-insensitive search over
 *  title + body, and optional exact-tag filter. */
export async function listNotes(query?: string, tag?: string): Promise<NoteSummary[]> {
  const { notes } = await readDb();
  const q = query?.trim().toLowerCase();
  let matched = q
    ? notes.filter(
        (n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q),
      )
    : notes;
  if (tag && tag.trim() !== "") matched = filterNotesByTag(matched, tag);
  return matched.map(toSummary).sort(byUpdatedDesc);
}

/** Distinct notebook names, alphabetical. */
export async function listNotebooks(): Promise<string[]> {
  const { notes } = await readDb();
  return [...new Set(notes.map((n) => n.notebook))].sort((a, b) =>
    a.localeCompare(b),
  );
}

export async function getNote(id: string): Promise<Note> {
  const { notes } = await readDb();
  const note = notes.find((n) => n.id === id);
  if (!note) throw ApiError.notFound(`Note not found: ${id}`);
  return note;
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

export interface CreateNoteInput {
  title: string;
  notebook?: string;
  body?: string;
  tags?: string[];
}

export async function createNote(input: CreateNoteInput): Promise<Note> {
  return withLock(DB_PATH, async () => {
    const db = await readDb();
    const now = Date.now();
    const note: Note = {
      id: randomUUID(),
      title: input.title,
      notebook: input.notebook?.trim() || DEFAULT_NOTEBOOK,
      tags: input.tags ?? [],
      body: input.body ?? "",
      attachments: [],
      createdAt: now,
      updatedAt: now,
    };
    db.notes.push(note);
    await writeDb(db);
    return note;
  });
}

export interface UpdateNoteInput {
  title?: string;
  notebook?: string;
  body?: string;
  tags?: string[];
}

export async function updateNote(id: string, input: UpdateNoteInput): Promise<Note> {
  return withLock(DB_PATH, async () => {
    const db = await readDb();
    const note = db.notes.find((n) => n.id === id);
    if (!note) throw ApiError.notFound(`Note not found: ${id}`);
    if (input.title !== undefined) note.title = input.title;
    if (input.notebook !== undefined) note.notebook = input.notebook.trim() || DEFAULT_NOTEBOOK;
    if (input.body !== undefined) note.body = input.body;
    if (input.tags !== undefined) note.tags = input.tags;
    note.updatedAt = Date.now();
    await writeDb(db);
    return note;
  });
}

export async function deleteNote(id: string): Promise<void> {
  await withLock(DB_PATH, async () => {
    const db = await readDb();
    const next = db.notes.filter((n) => n.id !== id);
    if (next.length === db.notes.length) {
      throw ApiError.notFound(`Note not found: ${id}`);
    }
    db.notes = next;
    await writeDb(db);
  });
  // Best-effort cleanup of the note's attachment directory (outside the lock —
  // it lives in the jail, not the db). A leftover dir would only waste space,
  // so a tampered (symlinked) path is simply skipped.
  const dir = await checkedAttachmentDir(id, false).catch(() => null);
  if (dir) await rm(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Attachments (files stored inside the FILES_ROOT jail)
// ---------------------------------------------------------------------------

/** Absolute path of a note's attachment directory (jailed). */
function attachmentDir(noteId: string): string {
  return resolveInsideJail(path.join(ATTACHMENTS_SUBDIR, noteId));
}

/** Absolute path of one attachment file (jailed). `storedName` is a server UUID. */
function attachmentPath(noteId: string, storedName: string): string {
  return resolveInsideJail(path.join(ATTACHMENTS_SUBDIR, noteId, storedName));
}

/**
 * Walk the note's attachment directory component by component from the jail
 * root, refusing any component that is a symlink or not a directory — the jail
 * is reachable over SMB, so a planted link could otherwise redirect mkdir/reads
 * out of it. With `create`, missing components are made one level at a time
 * (never `mkdir -p` through a link). Returns null if absent and not created.
 */
async function checkedAttachmentDir(noteId: string, create: boolean): Promise<string | null> {
  const root = resolveInsideJail(".");
  const dir = attachmentDir(noteId);
  let cur = root;
  for (const seg of path.relative(root, dir).split(path.sep)) {
    cur = path.join(cur, seg);
    let st;
    try {
      st = await lstat(cur);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      if (!create) return null;
      await mkdir(cur, { mode: 0o700 }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e;
      });
      st = await lstat(cur);
    }
    if (!st.isDirectory()) {
      throw ApiError.forbidden("Attachment directory is not a real directory (symlink refused)");
    }
  }
  return dir;
}

/**
 * Resolve (and create) the jailed directory an upload for `noteId` should land
 * in. Verifies the note exists first so we never create dirs for phantom ids.
 * Used as the multer destination callback.
 */
export async function resolveAttachmentUploadDir(noteId: string): Promise<string> {
  await getNote(noteId); // 404s if absent
  return (await checkedAttachmentDir(noteId, true))!;
}

/** Record an already-stored file (on disk as `storedName`) as an attachment. */
export async function addAttachment(
  noteId: string,
  input: { storedName: string; filename: string; sizeBytes: number },
): Promise<NoteAttachment> {
  // The upload was written after the dir chain was vetted; re-vet it now so a
  // directory swapped for a symlink mid-upload is never recorded/served.
  const dir = await checkedAttachmentDir(noteId, false);
  const st = dir ? await lstat(attachmentPath(noteId, input.storedName)).catch(() => null) : null;
  if (!st?.isFile()) {
    throw ApiError.forbidden("Attachment is not a regular file in its directory (symlink refused)");
  }
  return withLock(DB_PATH, async () => {
    const db = await readDb();
    const note = db.notes.find((n) => n.id === noteId);
    if (!note) throw ApiError.notFound(`Note not found: ${noteId}`);
    const attachment: NoteAttachment = {
      id: input.storedName,
      filename: input.filename,
      sizeBytes: input.sizeBytes,
      addedMs: Date.now(),
    };
    note.attachments.push(attachment);
    note.updatedAt = Date.now();
    await writeDb(db);
    return attachment;
  });
}

/**
 * Open an attachment for download: an fd on the jailed file + display filename.
 * The caller streams from (and thereby closes) the handle.
 */
export async function resolveAttachmentForDownload(
  noteId: string,
  attachmentId: string,
): Promise<{ handle: FileHandle; filename: string }> {
  const note = await getNote(noteId);
  const meta = note.attachments.find((a) => a.id === attachmentId);
  if (!meta) throw ApiError.notFound(`Attachment not found: ${attachmentId}`);
  const missing = ApiError.notFound(`Attachment file missing: ${attachmentId}`);
  if (!(await checkedAttachmentDir(noteId, false))) throw missing;
  const absPath = attachmentPath(noteId, meta.id);
  const notRegular = ApiError.forbidden("Attachment is not a regular file (symlink refused)");
  // O_NOFOLLOW: a symlink planted in place of the file fails the open (ELOOP)
  // instead of being followed; O_NONBLOCK keeps a planted FIFO from hanging it.
  let handle: FileHandle;
  try {
    handle = await open(absPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw missing;
    if (code === "ELOOP") throw notRegular;
    throw err;
  }
  // The parent chain may have been swapped between the check and the open:
  // the opened inode must still be the regular file at the vetted path.
  try {
    const st = await handle.stat();
    const dirOk = await checkedAttachmentDir(noteId, false);
    const cur = dirOk ? await lstat(absPath).catch(() => null) : null;
    if (!st.isFile() || !cur || cur.dev !== st.dev || cur.ino !== st.ino) throw notRegular;
  } catch (err) {
    await handle.close();
    throw err;
  }
  return { handle, filename: meta.filename };
}

/** Remove an attachment: delete the file and drop its metadata. */
export async function deleteAttachment(noteId: string, attachmentId: string): Promise<void> {
  await withLock(DB_PATH, async () => {
    const db = await readDb();
    const note = db.notes.find((n) => n.id === noteId);
    if (!note) throw ApiError.notFound(`Note not found: ${noteId}`);
    const before = note.attachments.length;
    note.attachments = note.attachments.filter((a) => a.id !== attachmentId);
    if (note.attachments.length === before) {
      throw ApiError.notFound(`Attachment not found: ${attachmentId}`);
    }
    note.updatedAt = Date.now();
    await writeDb(db);
  });
  // rm on the file itself never follows a link; only the parent chain needs vetting.
  if (await checkedAttachmentDir(noteId, false)) {
    await rm(attachmentPath(noteId, attachmentId), { force: true });
  }
}
