import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

// notes.ts reads NOTES_DIR at import and resolves attachment paths against
// config.filesRoot (FILES_ROOT). Set both BEFORE the dynamic import so they
// point at fresh temp dirs.
let notesDir: string;
let filesRoot: string;
let notes: typeof import("../services/notes.js");

beforeAll(async () => {
  notesDir = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-notes-"));
  filesRoot = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-notes-jail-"));
  process.env.NOTES_DIR = notesDir;
  process.env.FILES_ROOT = filesRoot;
  vi.resetModules();
  notes = await import("../services/notes.js");
});

afterAll(async () => {
  await fs.rm(notesDir, { recursive: true, force: true });
  await fs.rm(filesRoot, { recursive: true, force: true });
  delete process.env.NOTES_DIR;
  delete process.env.FILES_ROOT;
  vi.resetModules();
});

// Reset the db between tests so counts are deterministic.
beforeEach(async () => {
  await fs.rm(path.join(notesDir, "notes.json"), { force: true });
});

describe("filterNotesByTag (pure)", () => {
  const sample = [
    { id: "a", tags: ["work", "urgent"] },
    { id: "b", tags: ["Home"] },
    { id: "c", tags: [] },
    { id: "d", tags: ["work"] },
  ];

  it("keeps only notes carrying the tag", () => {
    expect(notes.filterNotesByTag(sample, "work").map((n) => n.id)).toEqual(["a", "d"]);
  });

  it("matches case-insensitively on a whole tag", () => {
    expect(notes.filterNotesByTag(sample, "HOME").map((n) => n.id)).toEqual(["b"]);
  });

  it("does not match a partial tag", () => {
    expect(notes.filterNotesByTag(sample, "urg")).toEqual([]);
  });

  it("trims the query and returns all on empty", () => {
    expect(notes.filterNotesByTag(sample, "  work ").map((n) => n.id)).toEqual(["a", "d"]);
    expect(notes.filterNotesByTag(sample, "   ")).toHaveLength(4);
  });
});

describe("listNotes tag filter", () => {
  it("returns only notes with the tag", async () => {
    await notes.createNote({ title: "one", tags: ["alpha", "beta"] });
    await notes.createNote({ title: "two", tags: ["beta"] });
    await notes.createNote({ title: "three", tags: [] });

    const beta = await notes.listNotes(undefined, "beta");
    expect(beta.map((n) => n.title).sort()).toEqual(["one", "two"]);

    const alpha = await notes.listNotes(undefined, "alpha");
    expect(alpha.map((n) => n.title)).toEqual(["one"]);

    // Summaries never leak the (removed) attachments/body fields.
    expect(alpha[0]).not.toHaveProperty("attachments");
    expect(alpha[0]).not.toHaveProperty("body");
  });
});

describe("attachments (jailed under FILES_ROOT)", () => {
  it("adds, downloads and deletes an attachment stored inside the jail", async () => {
    const note = await notes.createNote({ title: "with files" });

    // Simulate what the multer route does: write a file to the resolved upload
    // dir under a server-generated name, then record its metadata.
    const dir = await notes.resolveAttachmentUploadDir(note.id);
    expect(dir.startsWith(filesRoot)).toBe(true);
    const storedName = "11111111-1111-1111-1111-111111111111";
    await fs.writeFile(path.join(dir, storedName), "hello");
    const att = await notes.addAttachment(note.id, {
      storedName,
      filename: "hello.txt",
      sizeBytes: 5,
    });
    expect(att.id).toBe(storedName);

    const full = await notes.getNote(note.id);
    expect(full.attachments).toHaveLength(1);
    expect(full.attachments[0].filename).toBe("hello.txt");

    const dl = await notes.resolveAttachmentForDownload(note.id, att.id);
    expect(dl.filename).toBe("hello.txt");
    expect(await dl.handle.readFile("utf8")).toBe("hello");
    await dl.handle.close();

    await notes.deleteAttachment(note.id, att.id);
    expect((await notes.getNote(note.id)).attachments).toHaveLength(0);
    await expect(fs.stat(path.join(dir, storedName))).rejects.toThrow();
  });

  it("deleting a note removes its attachment directory", async () => {
    const note = await notes.createNote({ title: "doomed" });
    const dir = await notes.resolveAttachmentUploadDir(note.id);
    await fs.writeFile(path.join(dir, "x"), "y");
    await notes.deleteNote(note.id);
    await expect(fs.stat(dir)).rejects.toThrow();
  });

  it("refuses an attachment file replaced by a symlink out of the jail", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-notes-out-"));
    try {
      await fs.writeFile(path.join(outside, "secret"), "TOP-SECRET");
      const note = await notes.createNote({ title: "planted" });
      const dir = await notes.resolveAttachmentUploadDir(note.id);
      const storedName = "22222222-2222-2222-2222-222222222222";
      await fs.writeFile(path.join(dir, storedName), "x");
      await notes.addAttachment(note.id, { storedName, filename: "x", sizeBytes: 1 });
      await fs.rm(path.join(dir, storedName));
      await fs.symlink(path.join(outside, "secret"), path.join(dir, storedName));
      await expect(notes.resolveAttachmentForDownload(note.id, storedName)).rejects.toMatchObject({
        status: 403,
      });
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses to record an upload that is not a regular file in the vetted dir", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-notes-out-"));
    try {
      await fs.writeFile(path.join(outside, "secret"), "TOP-SECRET");
      const note = await notes.createNote({ title: "swapped" });
      const dir = await notes.resolveAttachmentUploadDir(note.id);
      const storedName = "33333333-3333-3333-3333-333333333333";
      await fs.symlink(path.join(outside, "secret"), path.join(dir, storedName));
      await expect(
        notes.addAttachment(note.id, { storedName, filename: "x", sizeBytes: 1 }),
      ).rejects.toMatchObject({ status: 403 });
      expect((await notes.getNote(note.id)).attachments).toHaveLength(0);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses to create an upload dir through a symlinked attachments root", async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "proxsyno-notes-out-"));
    const attRoot = path.join(filesRoot, ".proxsyno", "note-attachments");
    try {
      await fs.rm(attRoot, { recursive: true, force: true });
      await fs.mkdir(path.dirname(attRoot), { recursive: true });
      await fs.symlink(outside, attRoot);
      const note = await notes.createNote({ title: "redirected" });
      await expect(notes.resolveAttachmentUploadDir(note.id)).rejects.toMatchObject({ status: 403 });
      expect(await fs.readdir(outside)).toEqual([]);
    } finally {
      await fs.rm(attRoot, { force: true });
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});
