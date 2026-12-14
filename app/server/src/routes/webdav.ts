/**
 * WebDAV service. Exposes the same jailed tree as the in-app file browser
 * (config.filesRoot) so the NAS can be mounted as a network drive in Finder,
 * Windows Explorer, rclone, or davfs2 — behind HTTP Basic auth against PAM.
 *
 * Mounted at /webdav (see index.ts) BEFORE the JSON body parser so PROPFIND/PUT
 * bodies reach us untouched. Path resolution reuses fsbrowse's jail helpers, so
 * the realpath/symlink-escape guarantees are identical to the file browser.
 *
 * Scope: OPTIONS, PROPFIND (Depth 0/1), GET/HEAD, PUT, DELETE, MKCOL, MOVE,
 * COPY, PROPPATCH, and minimal LOCK/UNLOCK (advertises class 2 so Finder mounts
 * read-write). Locks are opaque tokens, not strictly enforced — adequate for a
 * single-user mount. Depth: infinity PROPFIND is capped to 1 to avoid deep walks.
 */
import { Router, type Request, type Response } from "express";
import { promises as fs, createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { config } from "../config.js";
import {
  isInside,
  resolveEntryInsideJail,
  resolveExistingInsideJail,
  resolveParentInsideJail,
} from "../services/fsbrowse.js";
import {
  MOUNT,
  davRelative,
  davHref,
  parseDestination,
  contentType,
  buildPropfind,
  buildLockResponse,
  escapeXml,
  type DavProp,
} from "../services/webdav.js";
import { requireWebdavAuth } from "../auth/webdavAuth.js";
import { ApiError } from "../util/errors.js";

const ROOT = config.filesRoot;
const ALLOW = "OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, MOVE, COPY, LOCK, UNLOCK";
const WRITE_METHODS = new Set(["PUT", "DELETE", "MKCOL", "MOVE", "COPY", "PROPPATCH", "LOCK", "UNLOCK"]);

export const webdavRouter = Router();

// 1) Basic auth (async → forward rejections to the error handler).
webdavRouter.use((req, res, next) => {
  requireWebdavAuth(req, res, next).catch(next);
});

// 2) Viewers get a read-only mount.
webdavRouter.use((req, res, next) => {
  if (req.davRole === "viewer" && WRITE_METHODS.has(req.method.toUpperCase())) {
    res.status(403).type("text/plain").send("This account has read-only (viewer) access.");
    return;
  }
  next();
});

// 3) Dispatch by method.
webdavRouter.use((req, res, next) => {
  handle(req, res).catch(next);
});

async function handle(req: Request, res: Response): Promise<void> {
  const rel = davRelative(req.path);
  switch (req.method.toUpperCase()) {
    case "OPTIONS":
      return options(res);
    case "PROPFIND":
      return propfind(req, res, rel);
    case "GET":
    case "HEAD":
      return get(req, res, rel);
    case "PUT":
      return put(req, res, rel);
    case "DELETE":
      return del(res, rel);
    case "MKCOL":
      return mkcol(res, rel);
    case "MOVE":
    case "COPY":
      return moveCopy(req, res, rel);
    case "PROPPATCH":
      return proppatch(res, rel);
    case "LOCK":
      return lock(res, rel);
    case "UNLOCK":
      res.status(204).end();
      return;
    default:
      res.setHeader("Allow", ALLOW);
      res.status(405).type("text/plain").send("Method not allowed");
  }
}

function options(res: Response): void {
  res.setHeader("DAV", "1, 2");
  res.setHeader("MS-Author-Via", "DAV");
  res.setHeader("Allow", ALLOW);
  res.setHeader("Content-Length", "0");
  res.status(200).end();
}

/** Absolute jailed path for an existing target, mapping "" → the jail root. */
async function resolveExisting(rel: string): Promise<string> {
  return resolveExistingInsideJail(rel === "" ? "." : rel);
}

/**
 * Jailed path for a write target whose parent must exist. A missing parent is
 * 409 Conflict per RFC 4918 (PUT §9.7.1, MKCOL §9.3.1, COPY/MOVE §9.8.5).
 */
async function resolveTarget(rel: string): Promise<string> {
  try {
    return await resolveParentInsideJail(rel);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      throw ApiError.conflict("Parent collection does not exist");
    }
    throw err;
  }
}

/** rel path (relative to ROOT) for an absolute jailed path; "" for the root. */
function relOf(abs: string): string {
  return path.relative(ROOT, abs);
}

async function propInfo(abs: string, rel: string): Promise<DavProp> {
  const st = await fs.stat(abs);
  return {
    relPath: rel,
    name: rel === "" ? "" : path.basename(abs),
    isDir: st.isDirectory(),
    sizeBytes: st.size,
    mtimeMs: st.mtimeMs,
  };
}

async function propfind(req: Request, res: Response, rel: string): Promise<void> {
  let target: string;
  try {
    target = await resolveExisting(rel);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      res.status(404).type("text/plain").send("Not Found");
      return;
    }
    throw err;
  }

  const self = await propInfo(target, relOf(target));
  const props: DavProp[] = [self];

  // Depth: 0 = just the resource; anything else capped to 1 (immediate children).
  const depth = req.headers.depth === "0" ? 0 : 1;
  if (depth === 1 && self.isDir) {
    const dirents = await fs.readdir(target, { withFileTypes: true });
    for (const d of dirents) {
      // Skip symlinks entirely — keeps the mount from following a link out of
      // the jail and avoids clients trying to GET a dangling link.
      if (d.isSymbolicLink()) continue;
      const childAbs = path.join(target, d.name);
      try {
        props.push(await propInfo(childAbs, relOf(childAbs)));
      } catch {
        // Unreadable entry (permission/race) — omit it.
      }
    }
  }

  res.status(207);
  res.setHeader("Content-Type", 'application/xml; charset="utf-8"');
  res.send(buildPropfind(props));
}

async function get(req: Request, res: Response, rel: string): Promise<void> {
  let target: string;
  try {
    target = await resolveExisting(rel);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      res.status(404).type("text/plain").send("Not Found");
      return;
    }
    throw err;
  }
  const st = await fs.stat(target);

  if (st.isDirectory()) {
    // WebDAV clients use PROPFIND for dirs; a browser hitting the URL gets a
    // simple listing so the mount is at least navigable in a browser.
    const dirents = await fs.readdir(target, { withFileTypes: true });
    const relDir = relOf(target);
    const rows = dirents
      .filter((d) => !d.isSymbolicLink())
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      .map((d) => {
        const childRel = relDir ? `${relDir}/${d.name}` : d.name;
        const href = davHref(childRel, d.isDirectory());
        return `<li><a href="${escapeXml(href)}">${escapeXml(d.name)}${d.isDirectory() ? "/" : ""}</a></li>`;
      })
      .join("");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res
      .status(200)
      .send(
        `<!doctype html><meta charset="utf-8"><title>${escapeXml(MOUNT)}/${escapeXml(relDir)}</title>` +
          `<h1>${escapeXml(relDir || "/")}</h1><ul>${rows}</ul>`,
      );
    return;
  }

  res.setHeader("Content-Type", contentType(path.basename(target)));
  res.setHeader("Content-Length", String(st.size));
  res.setHeader("Last-Modified", new Date(st.mtimeMs).toUTCString());
  if (req.method.toUpperCase() === "HEAD") {
    res.status(200).end();
    return;
  }
  const stream = createReadStream(target);
  stream.on("error", () => {
    if (!res.headersSent) res.status(500);
    res.end();
  });
  // Destroy the read stream if the client aborts, so the fd isn't leaked.
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

async function put(req: Request, res: Response, rel: string): Promise<void> {
  if (rel === "") {
    res.status(405).type("text/plain").send("Cannot PUT the collection root");
    return;
  }
  const target = await resolveTarget(rel);

  let existed = false;
  try {
    const st = await fs.lstat(target);
    if (st.isDirectory()) {
      res.status(405).type("text/plain").send("A collection already exists at this path");
      return;
    }
    existed = true;
  } catch {
    // ENOENT → new file
  }

  // Stream to a temp file in the same (jailed) directory, then atomically rename
  // over the target. Two problems solved at once:
  //  - a client aborting mid-PUT can't leave a truncated/corrupt file at `target`
  //    (the partial temp is unlinked instead), and pipeline() tears down both
  //    streams so no fd leaks;
  //  - `rename` REPLACES a symlink at `target` rather than writing THROUGH it, so
  //    a planted symlink can't redirect the write outside the jail (createWriteStream
  //    would have followed it). resolveParentInsideJail only vets the parent.
  const tmp = path.join(path.dirname(target), `.proxsyno-put-${randomUUID()}`);
  try {
    await pipeline(req, createWriteStream(tmp));
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    // Client aborted → the socket is gone; nothing to respond to.
    if (req.destroyed || res.writableEnded) return;
    throw err;
  }
  await fs.rename(tmp, target);
  res.status(existed ? 204 : 201).end();
}

async function del(res: Response, rel: string): Promise<void> {
  // The entry itself, not its realpath: deleting a symlink removes the link.
  const target = await resolveEntryInsideJail(rel === "" ? "." : rel);
  if (target === ROOT) {
    res.status(403).type("text/plain").send("Refusing to delete the collection root");
    return;
  }
  await fs.rm(target, { recursive: true, force: true });
  res.status(204).end();
}

async function mkcol(res: Response, rel: string): Promise<void> {
  if (rel === "") {
    res.status(405).type("text/plain").send("The collection root already exists");
    return;
  }
  const target = await resolveTarget(rel);
  try {
    await fs.mkdir(target, { recursive: false, mode: 0o755 });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      res.status(405).type("text/plain").send("A resource already exists at this path");
      return;
    }
    if (code === "ENOENT") {
      res.status(409).type("text/plain").send("Parent collection does not exist");
      return;
    }
    throw err;
  }
  res.status(201).end();
}

async function moveCopy(req: Request, res: Response, rel: string): Promise<void> {
  const isMove = req.method.toUpperCase() === "MOVE";
  // MOVE acts on the entry itself (a symlink moves as a link); COPY reads the
  // content, so it follows the link with the realpath jail check.
  const source = isMove ? await resolveEntryInsideJail(rel === "" ? "." : rel) : await resolveExisting(rel);
  if (source === ROOT) {
    res.status(403).type("text/plain").send("Refusing to move/copy the collection root");
    return;
  }
  const destRel = parseDestination(req.headers.destination as string | undefined);
  if (destRel === null || destRel === "") {
    res.status(400).type("text/plain").send("Missing or invalid Destination header");
    return;
  }
  const dest = await resolveTarget(destRel);

  // Validate BEFORE anything is removed: Overwrite would otherwise rm -rf the
  // source itself (same path) or the tree containing it (dest is an ancestor).
  if (dest === source) {
    res.status(403).type("text/plain").send("Source and destination are the same");
    return;
  }
  if (isInside(source, dest) || isInside(dest, source)) {
    res.status(409).type("text/plain").send("Cannot move/copy into its own ancestor or descendant");
    return;
  }

  // Overwrite defaults to true (RFC 4918); "F" forbids clobbering.
  const overwrite = (req.headers.overwrite as string | undefined)?.toUpperCase() !== "F";
  // lstat: a (dangling) symlink at the destination still counts as existing.
  const destStat = await fs.lstat(dest).catch(() => null);
  const destExisted = destStat !== null;
  if (destExisted && !overwrite) {
    res.status(412).type("text/plain").send("Destination exists and Overwrite is F");
    return;
  }
  // A differently-spelled path can still be the source itself (case-insensitive
  // FS, bind-mount alias, hardlink): removing dest would delete the source.
  if (destStat) {
    const srcStat = await fs.lstat(source);
    if (srcStat.dev === destStat.dev && srcStat.ino === destStat.ino) {
      res.status(403).type("text/plain").send("Source and destination are the same");
      return;
    }
  }

  try {
    // Overwrite replaces the destination (RFC 4918 §9.8.4/§9.9.3); rm removes a
    // symlink at dest as a link, never following it.
    if (destExisted) await fs.rm(dest, { recursive: true, force: true });
    if (isMove) {
      await fs.rename(source, dest);
    } else {
      // Nested symlinks are copied as links (not dereferenced), so COPY stays
      // jailed. recursive handles directories.
      await fs.cp(source, dest, { recursive: true });
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // Copying/moving a directory into its own descendant (RFC 4918 → 403/409).
    if (code === "ERR_FS_CP_EINVAL" || code === "EINVAL") {
      res.status(409).type("text/plain").send("Cannot move/copy into a descendant of itself");
      return;
    }
    throw err;
  }
  res.status(destExisted ? 204 : 201).end();
}

/**
 * Minimal PROPPATCH: acknowledge the requested property changes (Finder sets
 * timestamps / mac metadata on write). We don't persist dead properties, but
 * reporting success keeps clients from failing the whole operation.
 */
async function proppatch(res: Response, rel: string): Promise<void> {
  const target = await resolveExisting(rel).catch(() => null);
  const href = davHref(target ? relOf(target) : rel, false);
  res.status(207);
  res.setHeader("Content-Type", 'application/xml; charset="utf-8"');
  res.send(
    `<?xml version="1.0" encoding="utf-8"?>` +
      `<D:multistatus xmlns:D="DAV:"><D:response><D:href>${escapeXml(href)}</D:href>` +
      `<D:propstat><D:prop/><D:status>HTTP/1.1 200 OK</D:status></D:propstat>` +
      `</D:response></D:multistatus>`,
  );
}

/**
 * Minimal LOCK: mint an opaque token and advertise it so class-2 clients (macOS
 * Finder) mount read-write. Not strictly enforced — fine for a single mount.
 */
async function lock(res: Response, rel: string): Promise<void> {
  const token = `opaquelocktoken:${randomUUID()}`;
  const timeoutSec = 3600;
  res.status(200);
  res.setHeader("Lock-Token", `<${token}>`);
  res.setHeader("Content-Type", 'application/xml; charset="utf-8"');
  res.send(buildLockResponse(token, rel, timeoutSec));
}
