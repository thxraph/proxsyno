/**
 * Surveillance Station — an authenticated reverse proxy in front of Frigate
 * (services/surveillance.ts). The browser only ever talks to these routes, so
 * Frigate itself stays unreachable from the client.
 *
 * Mounted (by index.ts) at /api/surveillance, behind requireAuth.
 */
import { Router } from "express";
import { z } from "zod";
import { getStatus, listEvents, listLabels, pipeFrigate } from "../services/surveillance.js";
import { ApiError, asyncHandler } from "../util/errors.js";

export const surveillanceRouter = Router();

// Camera names and event ids are interpolated into the Frigate path; constrain
// them so they can't escape the intended endpoint (no slashes, no dots/traversal
// for camera names). Frigate event ids look like "<epoch>-<rand>".
const cameraName = z.string().regex(/^[a-zA-Z0-9_-]+$/, "invalid camera name");
// Event ids carry a '.' (e.g. "1719765432.123456-abcde"), so dots are allowed,
// but reject ".." so the id can't normalise the proxied Frigate path upward.
const eventId = z
  .string()
  .regex(/^[a-zA-Z0-9_.-]+$/, "invalid event id")
  .refine((v) => !v.includes(".."), "invalid event id");

// Object type / label (e.g. "person", "car"): same charset as camera names.
const objectLabel = z.string().regex(/^[a-zA-Z0-9_-]+$/, "invalid label");

// Filters for GET /events, all optional. Times are epoch seconds; limit is
// clamped so a caller can't ask Frigate for an unbounded scan.
const eventsQuery = z.object({
  camera: cameraName.optional(),
  label: objectLabel.optional(),
  after: z.coerce.number().nonnegative().optional(),
  before: z.coerce.number().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

/** Build Frigate's /api/events path from validated, whitelisted filter params. */
function buildEventsPath(q: z.infer<typeof eventsQuery>): string {
  const sp = new URLSearchParams();
  if (q.camera) sp.set("camera", q.camera);
  if (q.label) sp.set("label", q.label);
  if (q.after !== undefined) sp.set("after", String(q.after));
  if (q.before !== undefined) sp.set("before", String(q.before));
  sp.set("limit", String(q.limit));
  return `/api/events?${sp.toString()}`;
}

async function proxy(path: string, res: import("express").Response): Promise<void> {
  const result = await pipeFrigate(path, res);
  if (!result.ok) {
    throw new ApiError(502, "frigate_unreachable", "Frigate is not reachable");
  }
}

// GET /api/surveillance/status — never errors; {available:false} if LXC is down.
surveillanceRouter.get(
  "/status",
  asyncHandler(async (_req, res) => {
    res.json(await getStatus());
  }),
);

// GET /api/surveillance/config — proxy Frigate /api/config.
surveillanceRouter.get(
  "/config",
  asyncHandler(async (_req, res) => {
    await proxy("/api/config", res);
  }),
);

// GET /api/surveillance/events — normalised Frigate events, filterable by
// camera, label (object type), and after/before time range.
surveillanceRouter.get(
  "/events",
  asyncHandler(async (req, res) => {
    const q = eventsQuery.parse(req.query);
    try {
      res.json(await listEvents(buildEventsPath(q)));
    } catch {
      throw new ApiError(502, "frigate_unreachable", "Frigate is not reachable");
    }
  }),
);

// GET /api/surveillance/labels — distinct object types, for the events filter.
surveillanceRouter.get(
  "/labels",
  asyncHandler(async (_req, res) => {
    try {
      res.json(await listLabels());
    } catch {
      throw new ApiError(502, "frigate_unreachable", "Frigate is not reachable");
    }
  }),
);

// Optional downscale height forwarded to Frigate (?h=<px>), so camera tiles
// don't have to poll full-resolution snapshots.
const snapshotQuery = z.object({ h: z.coerce.number().int().min(16).max(2160).optional() });

// GET /api/surveillance/camera/:name/latest.jpg — live snapshot.
surveillanceRouter.get(
  "/camera/:name/latest.jpg",
  asyncHandler(async (req, res) => {
    const name = cameraName.parse(req.params.name);
    const { h } = snapshotQuery.parse(req.query);
    await proxy(`/api/${name}/latest.jpg${h ? `?h=${h}` : ""}`, res);
  }),
);

// GET /api/surveillance/event/:id/thumbnail.jpg — event thumbnail.
surveillanceRouter.get(
  "/event/:id/thumbnail.jpg",
  asyncHandler(async (req, res) => {
    const id = eventId.parse(req.params.id);
    await proxy(`/api/events/${id}/thumbnail.jpg`, res);
  }),
);

// GET /api/surveillance/event/:id/snapshot.jpg — event snapshot (full frame).
surveillanceRouter.get(
  "/event/:id/snapshot.jpg",
  asyncHandler(async (req, res) => {
    const id = eventId.parse(req.params.id);
    await proxy(`/api/events/${id}/snapshot.jpg`, res);
  }),
);

// GET /api/surveillance/event/:id/clip.mp4 — the recorded clip (streamed).
surveillanceRouter.get(
  "/event/:id/clip.mp4",
  asyncHandler(async (req, res) => {
    const id = eventId.parse(req.params.id);
    await proxy(`/api/events/${id}/clip.mp4`, res);
  }),
);
