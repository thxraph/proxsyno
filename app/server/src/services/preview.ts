/**
 * Pure helpers for the file-preview endpoint: decide previewability by extension,
 * cap sizes, and detect binary content. No filesystem or jail logic lives here —
 * the route resolves the jailed path (via fsbrowse) and calls these on the bytes.
 */

export type PreviewKind = "text" | "markdown" | "pdf";

/** Text/markdown previews return at most this many bytes; the rest is `truncated`. */
export const TEXT_PREVIEW_BYTES = 512 * 1024;

/** PDFs larger than this are refused rather than streamed to the browser viewer. */
export const PDF_PREVIEW_MAX_BYTES = 25 * 1024 * 1024;

const MARKDOWN_EXT = new Set([".md", ".markdown", ".mdown", ".mkd"]);

// Plain-text-ish extensions we render in the mono text pane. Kept conservative:
// common notes, configs, logs, and source files. Anything not listed is "not
// previewable" (the client shows a graceful fallback with a download link).
const TEXT_EXT = new Set([
  ".txt", ".text", ".log", ".csv", ".tsv",
  ".json", ".ndjson", ".yaml", ".yml", ".toml", ".ini", ".conf", ".cfg", ".env",
  ".xml", ".html", ".htm", ".css", ".svg",
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
  ".py", ".rb", ".go", ".rs", ".java", ".c", ".h", ".cpp", ".hpp", ".cc",
  ".sh", ".bash", ".zsh", ".fish", ".ps1",
  ".sql", ".php", ".pl", ".lua", ".r",
  ".gitignore", ".dockerignore", ".editorconfig",
]);

/** Lowercased extension including the leading dot, or "" if none. */
function extOf(name: string): string {
  const base = name.slice(name.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  // A leading-dot dotfile (".env") has its whole name treated as the extension.
  if (dot <= 0) return dot === 0 ? base.toLowerCase() : "";
  return base.slice(dot).toLowerCase();
}

/** Classify a filename into a preview kind, or null if it isn't previewable. */
export function previewKindForName(name: string): PreviewKind | null {
  const ext = extOf(name);
  if (ext === ".pdf") return "pdf";
  if (MARKDOWN_EXT.has(ext)) return "markdown";
  if (TEXT_EXT.has(ext)) return "text";
  return null;
}

/**
 * Heuristic binary sniff: a NUL byte in the sampled bytes means "not text".
 * Real UTF-8/ASCII text never contains U+0000, while binaries almost always do.
 */
export function looksBinary(buf: Buffer): boolean {
  return buf.includes(0);
}

/**
 * Decode a bounded byte sample as UTF-8 text. `fileSize` is the full on-disk
 * size so we can flag `truncated` when the sample doesn't cover the whole file.
 */
export function decodeTextPreview(
  buf: Buffer,
  fileSize: number,
): { content: string; truncated: boolean } {
  return {
    content: buf.toString("utf8"),
    truncated: fileSize > buf.length,
  };
}
