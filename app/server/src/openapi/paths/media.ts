import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { pathSchema } from "../../util/validate.js";
import { addSchema, qbAddSchema } from "../../routes/downloads.js";

// --- downloads (mounted /downloads) -----------------------------------------
registry.registerPath({
  method: "get",
  path: "/downloads",
  tags: ["downloads"],
  summary: "List download jobs",
  security: secured,
  responses: { 200: { description: "Download jobs" } },
});
registry.registerPath({
  method: "get",
  path: "/downloads/capabilities",
  tags: ["downloads"],
  summary: "Download engine capabilities",
  security: secured,
  responses: { 200: { description: "{ engine, magnet }" } },
});
registry.registerPath({
  method: "post",
  path: "/downloads",
  tags: ["downloads"],
  summary: "Add a download",
  security: secured,
  request: { body: json(addSchema) },
  responses: { 201: { description: "The created job" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/downloads/{id}/{action}",
  tags: ["downloads"],
  summary: "Pause, resume, or cancel a download",
  security: secured,
  request: { params: z.object({ id: z.string().uuid(), action: z.enum(["pause", "resume", "cancel"]) }) },
  responses: { 200: { description: "The updated job" } },
});
registry.registerPath({
  method: "delete",
  path: "/downloads/{id}",
  tags: ["downloads"],
  summary: "Remove a download job",
  security: secured,
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: { 204: { description: "Removed" } },
});
registry.registerPath({
  method: "get",
  path: "/downloads/qbittorrent",
  tags: ["downloads"],
  summary: "qBittorrent status and torrents",
  security: secured,
  responses: { 200: { description: "{ available, configured, ui, torrents }" } },
});
registry.registerPath({
  method: "post",
  path: "/downloads/qbittorrent",
  tags: ["downloads"],
  summary: "Add a torrent to qBittorrent",
  security: secured,
  request: { body: json(qbAddSchema) },
  responses: { 201: jsonRes(z.object({ ok: z.boolean() })) },
});
registry.registerPath({
  method: "post",
  path: "/downloads/qbittorrent/{hash}/{action}",
  tags: ["downloads"],
  summary: "Pause, resume, or remove a qBittorrent torrent",
  security: secured,
  request: {
    params: z.object({
      hash: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i, "invalid torrent hash"),
      action: z.enum(["pause", "resume", "remove"]),
    }),
  },
  responses: { 200: jsonRes(z.object({ ok: z.boolean() })) },
});
registry.registerPath({
  method: "get",
  path: "/downloads/qbittorrent/rss",
  tags: ["downloads"],
  summary: "qBittorrent RSS auto-download rules (deferred stub)",
  security: secured,
  responses: { 200: { description: "{ deferred, rules }" } },
});

// --- photos (mounted /photos) -----------------------------------------------
registry.registerPath({
  method: "get",
  path: "/photos",
  tags: ["photos"],
  summary: "List folders and media in a directory",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: { 200: { description: "Folders and media items" } },
});
registry.registerPath({
  method: "get",
  path: "/photos/raw",
  tags: ["photos"],
  summary: "Stream the original media file (HTTP Range supported)",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: {
    200: { description: "Binary media stream (inline)" },
    206: { description: "Partial content (range request)" },
  },
});
registry.registerPath({
  method: "get",
  path: "/photos/thumb",
  tags: ["photos"],
  summary: "Stream a thumbnail (or scaled original)",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: {
    200: { description: "Binary image stream" },
    415: { description: "No thumbnail available for this file" },
  },
});
registry.registerPath({
  method: "delete",
  path: "/photos",
  tags: ["photos"],
  summary: "Delete a media file",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: { 204: { description: "Deleted" } },
});

// --- surveillance (mounted /surveillance) -----------------------------------
const cameraName = z.string().regex(/^[a-zA-Z0-9_-]+$/, "invalid camera name");
const eventId = z
  .string()
  .regex(/^[a-zA-Z0-9_.-]+$/, "invalid event id")
  .refine((v) => !v.includes(".."), "invalid event id");
const objectLabel = z.string().regex(/^[a-zA-Z0-9_-]+$/, "invalid label");

registry.registerPath({
  method: "get",
  path: "/surveillance/status",
  tags: ["surveillance"],
  summary: "Surveillance (Frigate) status",
  security: secured,
  responses: { 200: { description: "Status; { available: false } if the LXC is down" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/config",
  tags: ["surveillance"],
  summary: "Proxy Frigate /api/config",
  security: secured,
  responses: { 200: { description: "Frigate config" }, 502: { description: "Frigate is not reachable" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/events",
  tags: ["surveillance"],
  summary: "List Frigate events (filterable)",
  security: secured,
  request: {
    query: z.object({
      camera: cameraName.optional(),
      label: objectLabel.optional(),
      after: z.coerce.number().nonnegative().optional(),
      before: z.coerce.number().nonnegative().optional(),
      limit: z.coerce.number().int().min(1).max(500).default(50),
    }),
  },
  responses: { 200: { description: "Normalised events" }, 502: { description: "Frigate is not reachable" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/labels",
  tags: ["surveillance"],
  summary: "Distinct object types (labels)",
  security: secured,
  responses: { 200: { description: "Labels" }, 502: { description: "Frigate is not reachable" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/camera/{name}/latest.jpg",
  tags: ["surveillance"],
  summary: "Live camera snapshot",
  security: secured,
  request: {
    params: z.object({ name: cameraName }),
    query: z.object({ h: z.coerce.number().int().min(16).max(2160).optional() }),
  },
  responses: { 200: { description: "Binary image stream" }, 502: { description: "Frigate is not reachable" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/event/{id}/thumbnail.jpg",
  tags: ["surveillance"],
  summary: "Event thumbnail",
  security: secured,
  request: { params: z.object({ id: eventId }) },
  responses: { 200: { description: "Binary image stream" }, 502: { description: "Frigate is not reachable" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/event/{id}/snapshot.jpg",
  tags: ["surveillance"],
  summary: "Event snapshot (full frame)",
  security: secured,
  request: { params: z.object({ id: eventId }) },
  responses: { 200: { description: "Binary image stream" }, 502: { description: "Frigate is not reachable" } },
});
registry.registerPath({
  method: "get",
  path: "/surveillance/event/{id}/clip.mp4",
  tags: ["surveillance"],
  summary: "Event clip (streamed video)",
  security: secured,
  request: { params: z.object({ id: eventId }) },
  responses: { 200: { description: "Binary video stream" }, 502: { description: "Frigate is not reachable" } },
});
