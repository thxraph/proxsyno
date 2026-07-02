import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { pathSchema } from "../../util/validate.js";
import { copyBodySchema, zipQuerySchema } from "../../routes/files.js";

registry.registerPath({
  method: "get",
  path: "/files/list",
  tags: ["files"],
  summary: "List entries in a jailed directory",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: {
    200: { description: "Directory listing" },
    400: { description: "Validation error" },
    403: { description: "Path escapes the file jail" },
  },
});
registry.registerPath({
  method: "get",
  path: "/files/search",
  tags: ["files"],
  summary: "Recursively search for files under a jailed directory",
  security: secured,
  request: {
    query: z.object({
      path: pathSchema,
      q: z.string().min(1).max(255).regex(/^[^\0\n\r]+$/, "invalid query"),
    }),
  },
  responses: {
    200: { description: "Search results" },
    400: { description: "Validation error" },
    403: { description: "Path escapes the file jail" },
  },
});
registry.registerPath({
  method: "get",
  path: "/files/download",
  tags: ["files"],
  summary: "Download a file",
  description:
    "Streams the jailed file as `application/octet-stream` with a " +
    "`Content-Disposition: attachment` header. The body is raw file bytes, not JSON.",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: {
    200: {
      description: "The file contents as an octet stream",
      content: { "application/octet-stream": { schema: z.any() } },
    },
    400: { description: "Validation error" },
    403: { description: "Path escapes the file jail" },
    404: { description: "File not found" },
  },
});
registry.registerPath({
  method: "get",
  path: "/files/preview",
  tags: ["files"],
  summary: "Preview a file",
  description:
    "Returns a bounded preview. Text/markdown → JSON `{ kind, content, truncated }`; " +
    "PDF → the file streamed inline as `application/pdf`. Other types are rejected.",
  security: secured,
  request: { query: z.object({ path: pathSchema }) },
  responses: {
    200: {
      description: "Text/markdown preview JSON, or an inline PDF stream",
      content: {
        "application/json": {
          schema: z.object({ kind: z.string(), content: z.string(), truncated: z.boolean() }),
        },
        "application/pdf": { schema: z.any() },
      },
    },
    400: { description: "Unpreviewable type, binary text, or oversized PDF" },
    403: { description: "Path escapes the file jail" },
    404: { description: "File not found" },
  },
});
registry.registerPath({
  method: "post",
  path: "/files/upload",
  tags: ["files"],
  summary: "Upload one or more files into a jailed directory",
  description:
    "Multipart upload streamed into the validated jailed directory given by the " +
    "`path` query parameter. Send files under the multipart field `files`.",
  security: secured,
  request: {
    query: z.object({ path: pathSchema }),
    body: { content: { "multipart/form-data": { schema: z.object({ files: z.any() }) } } },
  },
  responses: {
    201: {
      description: "The uploaded files",
      content: {
        "application/json": {
          schema: z.object({
            uploaded: z.array(
              z.object({ name: z.string(), sizeBytes: z.number(), path: z.string() }),
            ),
          }),
        },
      },
    },
    400: { description: "Missing path, no files, or invalid filename" },
    403: { description: "Path escapes the file jail" },
  },
});
registry.registerPath({
  method: "post",
  path: "/files/mkdir",
  tags: ["files"],
  summary: "Create a directory",
  security: secured,
  request: { body: json(z.object({ path: pathSchema })) },
  responses: {
    201: jsonRes(z.object({ path: z.string() }), "The created directory path"),
    400: { description: "Validation error" },
    403: { description: "Path escapes the file jail" },
  },
});
registry.registerPath({
  method: "post",
  path: "/files/delete",
  tags: ["files"],
  summary: "Delete a file or directory",
  security: secured,
  request: { body: json(z.object({ path: pathSchema })) },
  responses: {
    204: { description: "Deleted" },
    400: { description: "Validation error" },
    403: { description: "Path escapes the file jail" },
    404: { description: "Not found" },
  },
});
registry.registerPath({
  method: "post",
  path: "/files/rename",
  tags: ["files"],
  summary: "Rename or move a file or directory",
  security: secured,
  request: { body: json(z.object({ from: pathSchema, to: pathSchema })) },
  responses: {
    200: { description: "The renamed entry" },
    400: { description: "Validation error" },
    403: { description: "A path escapes the file jail" },
    404: { description: "Source not found" },
  },
});
registry.registerPath({
  method: "post",
  path: "/files/copy",
  tags: ["files"],
  summary: "Copy a file or directory",
  description:
    "Recursively copies `from` to `to` (both jailed). Refuses to overwrite an " +
    "existing target (409).",
  security: secured,
  request: { body: json(copyBodySchema) },
  responses: {
    200: { description: "The copied entry (from/to absolute paths)" },
    400: { description: "Validation error / copy into itself" },
    403: { description: "A path escapes the file jail" },
    404: { description: "Source not found" },
    409: { description: "Target already exists" },
  },
});
registry.registerPath({
  method: "get",
  path: "/files/zip",
  tags: ["files"],
  summary: "Download a selection as a .zip",
  description:
    "Streams a `application/zip` archive of `names` (each a direct child of the " +
    "jailed `path` directory) built with the system `zip` tool. Nested symlinks " +
    "are stored as links, never followed out of the jail. Read-only — viewers may use it.",
  security: secured,
  request: { query: zipQuerySchema },
  responses: {
    200: {
      description: "The zip archive as an octet stream",
      content: { "application/zip": { schema: z.any() } },
    },
    400: { description: "Validation error / invalid selection" },
    403: { description: "A path escapes the file jail" },
    404: { description: "Base directory not found" },
    500: { description: "The 'zip' tool is not installed or failed" },
  },
});
