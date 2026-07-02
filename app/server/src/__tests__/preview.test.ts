import { describe, it, expect } from "vitest";
import {
  TEXT_PREVIEW_BYTES,
  decodeTextPreview,
  looksBinary,
  previewKindForName,
} from "../services/preview.js";

describe("previewKindForName", () => {
  it("classifies pdf", () => {
    expect(previewKindForName("report.pdf")).toBe("pdf");
    expect(previewKindForName("REPORT.PDF")).toBe("pdf");
  });

  it("classifies markdown", () => {
    expect(previewKindForName("README.md")).toBe("markdown");
    expect(previewKindForName("notes.markdown")).toBe("markdown");
  });

  it("classifies common text/source extensions", () => {
    for (const n of ["a.txt", "app.log", "data.json", "conf.yaml", "main.ts", "x.py"]) {
      expect(previewKindForName(n)).toBe("text");
    }
  });

  it("treats leading-dot dotfiles by their whole name", () => {
    expect(previewKindForName(".env")).toBe("text");
    expect(previewKindForName(".gitignore")).toBe("text");
  });

  it("returns null for unknown/binary types and extensionless files", () => {
    expect(previewKindForName("photo.png")).toBeNull();
    expect(previewKindForName("archive.zip")).toBeNull();
    expect(previewKindForName("binary")).toBeNull();
    expect(previewKindForName("Makefile")).toBeNull();
  });

  it("uses only the basename, ignoring parent dirs", () => {
    expect(previewKindForName("/mnt/a.pdf/notes.txt")).toBe("text");
  });
});

describe("looksBinary", () => {
  it("flags buffers containing a NUL byte", () => {
    expect(looksBinary(Buffer.from([0x68, 0x00, 0x69]))).toBe(true);
  });

  it("passes plain UTF-8 text", () => {
    expect(looksBinary(Buffer.from("hello wörld\nline2", "utf8"))).toBe(false);
  });
});

describe("decodeTextPreview", () => {
  it("decodes utf-8 and reports not truncated when sample covers the file", () => {
    const buf = Buffer.from("hello", "utf8");
    const { content, truncated } = decodeTextPreview(buf, buf.length);
    expect(content).toBe("hello");
    expect(truncated).toBe(false);
  });

  it("reports truncated when the file is larger than the sample", () => {
    const buf = Buffer.alloc(TEXT_PREVIEW_BYTES, 0x61); // 'a'
    const { truncated } = decodeTextPreview(buf, TEXT_PREVIEW_BYTES + 1);
    expect(truncated).toBe(true);
  });
});
