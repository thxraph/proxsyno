import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { nameParam } from "./common.js";
import { smbBodySchema, smbUpdateSchema, nfsBodySchema } from "../../routes/shares.js";

registry.registerPath({
  method: "get",
  path: "/shares",
  tags: ["shares"],
  summary: "List SMB shares and NFS exports",
  security: secured,
  responses: { 200: { description: "Shares and exports" } },
});
registry.registerPath({
  method: "post",
  path: "/shares/smb",
  tags: ["shares"],
  summary: "Create or replace an SMB share",
  security: secured,
  request: { body: json(smbBodySchema) },
  responses: { 200: { description: "The upserted share" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "put",
  path: "/shares/smb/{name}",
  tags: ["shares"],
  summary: "Update an SMB share",
  security: secured,
  request: { params: nameParam, body: json(smbUpdateSchema) },
  responses: { 200: { description: "The updated share" } },
});
registry.registerPath({
  method: "delete",
  path: "/shares/smb/{name}",
  tags: ["shares"],
  summary: "Delete an SMB share",
  security: secured,
  request: { params: nameParam },
  responses: { 204: { description: "Deleted" } },
});
registry.registerPath({
  method: "get",
  path: "/shares/smb/{name}/usage",
  tags: ["shares"],
  summary: "Disk usage (bytes) for an SMB share path",
  security: secured,
  request: { params: nameParam },
  responses: { 200: jsonRes(z.object({ usedBytes: z.number() })) },
});
registry.registerPath({
  method: "post",
  path: "/shares/nfs",
  tags: ["shares"],
  summary: "Create or replace an NFS export",
  security: secured,
  request: { body: json(nfsBodySchema) },
  responses: { 201: { description: "The created export" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "delete",
  path: "/shares/nfs",
  tags: ["shares"],
  summary: "Delete an NFS export by path",
  security: secured,
  request: { query: z.object({ path: z.string().min(1).max(4096) }) },
  responses: { 204: { description: "Deleted" }, 400: { description: "Missing path" } },
});
