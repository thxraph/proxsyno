import { registry, secured, json } from "../registry.js";
import { nameParam } from "./common.js";
import { nameSchema } from "../../util/validate.js";
import { bodySchema as backupBody } from "../../routes/backups.js";
import { bodySchema as guestBackupBody } from "../../routes/guestbackups.js";

// backups (mounted /backups)
registry.registerPath({
  method: "get",
  path: "/backups",
  tags: ["backups"],
  summary: "List scheduled backup jobs",
  security: secured,
  responses: { 200: { description: "Array of backup jobs" } },
});
registry.registerPath({
  method: "post",
  path: "/backups",
  tags: ["backups"],
  summary: "Create a backup job",
  security: secured,
  request: { body: json(backupBody.extend({ name: nameSchema })) },
  responses: { 201: { description: "The created backup job" } },
});
registry.registerPath({
  method: "put",
  path: "/backups/{name}",
  tags: ["backups"],
  summary: "Update a backup job",
  security: secured,
  request: { params: nameParam, body: json(backupBody) },
  responses: { 200: { description: "The updated backup job" } },
});
registry.registerPath({
  method: "delete",
  path: "/backups/{name}",
  tags: ["backups"],
  summary: "Delete a backup job",
  security: secured,
  request: { params: nameParam },
  responses: { 204: { description: "Deleted" } },
});
registry.registerPath({
  method: "post",
  path: "/backups/{name}/run",
  tags: ["backups"],
  summary: "Run a backup job now",
  security: secured,
  request: { params: nameParam },
  responses: { 200: { description: "Run result" } },
});

// guest-backups (mounted /guest-backups)
registry.registerPath({
  method: "get",
  path: "/guest-backups",
  tags: ["guest-backups"],
  summary: "List scheduled guest backup jobs",
  security: secured,
  responses: { 200: { description: "Array of guest backup jobs" } },
});
registry.registerPath({
  method: "post",
  path: "/guest-backups",
  tags: ["guest-backups"],
  summary: "Create a guest backup job",
  security: secured,
  request: { body: json(guestBackupBody.extend({ name: nameSchema })) },
  responses: { 201: { description: "The created guest backup job" } },
});
registry.registerPath({
  method: "put",
  path: "/guest-backups/{name}",
  tags: ["guest-backups"],
  summary: "Update a guest backup job",
  security: secured,
  request: { params: nameParam, body: json(guestBackupBody) },
  responses: { 200: { description: "The updated guest backup job" } },
});
registry.registerPath({
  method: "delete",
  path: "/guest-backups/{name}",
  tags: ["guest-backups"],
  summary: "Delete a guest backup job",
  security: secured,
  request: { params: nameParam },
  responses: { 204: { description: "Deleted" } },
});
registry.registerPath({
  method: "post",
  path: "/guest-backups/{name}/run",
  tags: ["guest-backups"],
  summary: "Run a guest backup job now",
  security: secured,
  request: { params: nameParam },
  responses: { 200: { description: "Run result" } },
});
