import { z } from "zod";
import { registry, secured, json } from "../registry.js";
import { createSchema, updateSchema } from "../../routes/notes.js";
import { settingsSchema, reportConfigSchema } from "../../routes/notifications.js";
import { iconPositionsSchema, localeSchema } from "../../routes/prefs.js";

const noteIdParam = z.object({ id: z.string().uuid() });
const attachmentParams = z.object({ id: z.string().uuid(), attId: z.string().uuid() });
const notesListQuery = z.object({
  q: z.string().max(200).optional(),
  tag: z.string().trim().min(1).max(50).optional(),
});

// notes (mounted /notes)
registry.registerPath({
  method: "get",
  path: "/notes",
  tags: ["notes"],
  summary: "List notebooks and body-less note summaries (optional q/tag filter)",
  security: secured,
  request: { query: notesListQuery },
  responses: { 200: { description: "`{ notebooks, notes }`" } },
});
registry.registerPath({
  method: "get",
  path: "/notes/{id}",
  tags: ["notes"],
  summary: "Get a full note (including body)",
  security: secured,
  request: { params: noteIdParam },
  responses: { 200: { description: "The note" }, 404: { description: "No such note" } },
});
registry.registerPath({
  method: "post",
  path: "/notes",
  tags: ["notes"],
  summary: "Create a note",
  security: secured,
  request: { body: json(createSchema) },
  responses: { 201: { description: "The created note" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "put",
  path: "/notes/{id}",
  tags: ["notes"],
  summary: "Update a note (partial)",
  security: secured,
  request: { params: noteIdParam, body: json(updateSchema) },
  responses: {
    200: { description: "The updated note" },
    400: { description: "Validation error" },
    404: { description: "No such note" },
  },
});
registry.registerPath({
  method: "delete",
  path: "/notes/{id}",
  tags: ["notes"],
  summary: "Delete a note",
  security: secured,
  request: { params: noteIdParam },
  responses: { 204: { description: "Deleted" }, 404: { description: "No such note" } },
});
registry.registerPath({
  method: "post",
  path: "/notes/{id}/attachments",
  tags: ["notes"],
  summary: "Upload one or more attachments to a note (multipart field `files`)",
  security: secured,
  request: {
    params: noteIdParam,
    body: { content: { "multipart/form-data": { schema: z.object({ files: z.array(z.string()) }) } } },
  },
  responses: {
    201: { description: "`{ attachments }`" },
    400: { description: "No files provided" },
    404: { description: "No such note" },
  },
});
registry.registerPath({
  method: "get",
  path: "/notes/{id}/attachments/{attId}",
  tags: ["notes"],
  summary: "Download an attachment (streams the file)",
  security: secured,
  request: { params: attachmentParams },
  responses: {
    200: { description: "The attachment stream (application/octet-stream)" },
    404: { description: "No such note or attachment" },
  },
});
registry.registerPath({
  method: "delete",
  path: "/notes/{id}/attachments/{attId}",
  tags: ["notes"],
  summary: "Delete an attachment",
  security: secured,
  request: { params: attachmentParams },
  responses: { 204: { description: "Deleted" }, 404: { description: "No such note or attachment" } },
});

// notifications (mounted /notifications)
registry.registerPath({
  method: "get",
  path: "/notifications",
  tags: ["notifications"],
  summary: "List notification events",
  security: secured,
  responses: { 200: { description: "The event log" } },
});
registry.registerPath({
  method: "post",
  path: "/notifications/read",
  tags: ["notifications"],
  summary: "Mark all notifications read",
  security: secured,
  responses: { 204: { description: "Marked read" } },
});
registry.registerPath({
  method: "get",
  path: "/notifications/settings",
  tags: ["notifications"],
  summary: "Get notification settings (severity, thresholds, sinks)",
  security: secured,
  responses: { 200: { description: "The settings" } },
});
registry.registerPath({
  method: "put",
  path: "/notifications/settings",
  tags: ["notifications"],
  summary: "Save notification settings",
  security: secured,
  request: { body: json(settingsSchema) },
  responses: { 200: { description: "The saved settings" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/notifications/test",
  tags: ["notifications"],
  summary: "Send a test notification to every enabled sink",
  security: secured,
  responses: { 200: { description: "`{ results }` per-sink outcome" } },
});
registry.registerPath({
  method: "get",
  path: "/notifications/report",
  tags: ["notifications"],
  summary: "Get the scheduled report config",
  security: secured,
  responses: { 200: { description: "The report config" } },
});
registry.registerPath({
  method: "put",
  path: "/notifications/report",
  tags: ["notifications"],
  summary: "Save the scheduled report config",
  security: secured,
  request: { body: json(reportConfigSchema) },
  responses: { 200: { description: "The saved report config" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/notifications/report/test",
  tags: ["notifications"],
  summary: "Compose and dispatch a report now",
  security: secured,
  responses: { 200: { description: "`{ results }` dispatch outcome" } },
});

// prefs (mounted /prefs)
registry.registerPath({
  method: "get",
  path: "/prefs",
  tags: ["prefs"],
  summary: "Get all UI preferences for the current user",
  security: secured,
  responses: { 200: { description: "The preferences object" } },
});
registry.registerPath({
  method: "put",
  path: "/prefs/desktop-icons",
  tags: ["prefs"],
  summary: "Replace the desktop icon-layout section",
  security: secured,
  request: { body: json(iconPositionsSchema) },
  responses: { 200: { description: "The saved icon positions" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "put",
  path: "/prefs/locale",
  tags: ["prefs"],
  summary: "Set the UI language for the current user",
  security: secured,
  request: { body: json(localeSchema) },
  responses: { 200: { description: "The saved locale" }, 400: { description: "Validation error" } },
});
