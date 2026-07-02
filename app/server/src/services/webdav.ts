/**
 * Pure helpers for the WebDAV service (routes/webdav.ts). Everything here is
 * side-effect-free and unit-tested; the router owns the fs/streaming/HTTP work.
 *
 * The WebDAV tree is mounted at MOUNT and rooted at config.filesRoot — the same
 * jail the in-app file browser uses. Path resolution goes through fsbrowse's
 * `resolve*InsideJail` in the router, so this module only maps URL <-> relative
 * paths and formats the XML PROPFIND / LOCK bodies.
 */
import path from "node:path";

/** URL prefix the router is mounted at (kept in sync with index.ts). */
export const MOUNT = "/webdav";

/** XML-escape text for inclusion in an element body or attribute. */
export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );
}

/**
 * Map a request path (the part AFTER the mount, e.g. `/raid/a%20b.txt`) to a
 * jail-relative path (`raid/a b.txt`). Leading/trailing slashes stripped; the
 * mount root maps to "" . A percent-decoding failure falls back to the raw text.
 */
export function davRelative(reqPath: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(reqPath);
  } catch {
    decoded = reqPath;
  }
  return decoded.replace(/^\/+/, "").replace(/\/+$/, "");
}

/**
 * Parse a WebDAV `Destination` header (an absolute URL or an absolute path) into
 * a jail-relative path, same shape as davRelative. Returns null if the header is
 * missing or doesn't point under the mount.
 */
export function parseDestination(dest: string | undefined): string | null {
  if (!dest) return null;
  let pathname = dest;
  // Absolute URL → take just the pathname. A bare path is used as-is.
  if (/^https?:\/\//i.test(dest)) {
    try {
      pathname = new URL(dest).pathname;
    } catch {
      return null;
    }
  }
  if (!pathname.startsWith(MOUNT)) return null;
  const rest = pathname.slice(MOUNT.length);
  // Must be the mount root or a child (guard against a `/webdavXXX` prefix match).
  if (rest !== "" && !rest.startsWith("/")) return null;
  return davRelative(rest);
}

/** Build the `href` for a resource: the mount + per-segment-encoded rel path. */
export function davHref(relPath: string, isDir: boolean): string {
  const segs = relPath.split("/").filter(Boolean).map(encodeURIComponent);
  let href = segs.length ? `${MOUNT}/${segs.join("/")}` : `${MOUNT}/`;
  if (isDir && !href.endsWith("/")) href += "/";
  return href;
}

// A small extension→MIME map for the getcontenttype property. Anything unlisted
// is served as application/octet-stream, which every client handles.
const MIME: Record<string, string> = {
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  log: "text/plain",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  mkv: "video/x-matroska",
  webm: "video/webm",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  wav: "audio/wav",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  iso: "application/x-iso9660-image",
};

export function contentType(name: string): string {
  const ext = path.extname(name).slice(1).toLowerCase();
  return MIME[ext] ?? "application/octet-stream";
}

export interface DavProp {
  relPath: string;
  name: string;
  isDir: boolean;
  sizeBytes: number;
  mtimeMs: number;
}

/** One `<D:response>` block for a resource in a PROPFIND multistatus. */
function propfindEntry(p: DavProp): string {
  const href = davHref(p.relPath, p.isDir);
  const modified = new Date(p.mtimeMs).toUTCString();
  const created = new Date(p.mtimeMs).toISOString();
  const typeAndSize = p.isDir
    ? "<D:resourcetype><D:collection/></D:resourcetype>"
    : `<D:resourcetype/>` +
      `<D:getcontentlength>${p.sizeBytes}</D:getcontentlength>` +
      `<D:getcontenttype>${escapeXml(contentType(p.name))}</D:getcontenttype>`;
  return (
    `<D:response><D:href>${escapeXml(href)}</D:href>` +
    `<D:propstat><D:prop>` +
    `<D:displayname>${escapeXml(p.name)}</D:displayname>` +
    typeAndSize +
    `<D:getlastmodified>${modified}</D:getlastmodified>` +
    `<D:creationdate>${created}</D:creationdate>` +
    `</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>` +
    `</D:response>`
  );
}

/** Assemble a full `<D:multistatus>` PROPFIND body from resource props. */
export function buildPropfind(props: DavProp[]): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<D:multistatus xmlns:D="DAV:">` +
    props.map(propfindEntry).join("") +
    `</D:multistatus>`
  );
}

/** The `<D:prop><D:lockdiscovery>…` body returned by a successful LOCK. */
export function buildLockResponse(token: string, relPath: string, timeoutSec: number): string {
  const href = davHref(relPath, false);
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock>` +
    `<D:locktype><D:write/></D:locktype>` +
    `<D:lockscope><D:exclusive/></D:lockscope>` +
    `<D:depth>infinity</D:depth>` +
    `<D:timeout>Second-${timeoutSec}</D:timeout>` +
    `<D:locktoken><D:href>${escapeXml(token)}</D:href></D:locktoken>` +
    `<D:lockroot><D:href>${escapeXml(href)}</D:href></D:lockroot>` +
    `</D:activelock></D:lockdiscovery></D:prop>`
  );
}
