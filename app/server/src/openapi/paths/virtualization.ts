import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { vmBodySchema, lxcBodySchema, restoreBodySchema } from "../../routes/proxmox.js";

// --- proxmox (mounted at /proxmox) ----------------------------------------
registry.registerPath({
  method: "get",
  path: "/proxmox/available",
  tags: ["proxmox"],
  summary: "Whether Proxmox virtualization is available on the host",
  security: secured,
  responses: { 200: { description: "Availability status" } },
});
registry.registerPath({
  method: "get",
  path: "/proxmox/guests",
  tags: ["proxmox"],
  summary: "List all VM and LXC guests",
  security: secured,
  responses: { 200: { description: "The guest inventory" } },
});
registry.registerPath({
  method: "post",
  path: "/proxmox/guests/{type}/{vmid}/{action}",
  tags: ["proxmox"],
  summary: "Perform a lifecycle action on a guest",
  security: secured,
  request: {
    params: z.object({
      type: z.enum(["qemu", "lxc"]),
      vmid: z.coerce.number().int().positive(),
      action: z.enum(["start", "stop", "shutdown", "reboot"]),
    }),
  },
  responses: { 202: { description: "The action was accepted" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/proxmox/{node}/{type}/{vmid}/rrddata",
  tags: ["proxmox"],
  summary: "Fetch RRD time-series metrics for a guest",
  security: secured,
  request: {
    params: z.object({
      node: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9.-]{0,63}$/, "invalid node name"),
      type: z.enum(["qemu", "lxc"]),
      vmid: z.coerce.number().int().positive(),
    }),
    query: z.object({ timeframe: z.enum(["hour", "day", "week"]).optional() }),
  },
  responses: { 200: { description: "The RRD data series" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/proxmox/options",
  tags: ["proxmox"],
  summary: "Create-form options (storages, bridges, ISOs, templates)",
  security: secured,
  responses: { 200: { description: "The available create options" } },
});
registry.registerPath({
  method: "post",
  path: "/proxmox/vm",
  tags: ["proxmox"],
  summary: "Create a QEMU virtual machine",
  security: secured,
  request: { body: json(vmBodySchema) },
  responses: {
    201: jsonRes(z.object({ vmid: z.number() }), "The created VM id"),
    400: { description: "Validation error" },
  },
});
registry.registerPath({
  method: "post",
  path: "/proxmox/lxc",
  tags: ["proxmox"],
  summary: "Create an LXC container",
  security: secured,
  request: { body: json(lxcBodySchema) },
  responses: {
    201: jsonRes(z.object({ vmid: z.number() }), "The created container id"),
    400: { description: "Validation error" },
  },
});
registry.registerPath({
  method: "get",
  path: "/proxmox/backups",
  tags: ["proxmox"],
  summary: "List backups on a storage",
  security: secured,
  request: {
    query: z.object({
      storage: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, "invalid storage name"),
    }),
  },
  responses: { 200: { description: "The backup archives" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/proxmox/restore",
  tags: ["proxmox"],
  summary: "Restore a guest from a backup archive",
  security: secured,
  request: { body: json(restoreBodySchema) },
  responses: {
    202: jsonRes(z.object({ vmid: z.number() }), "The restore was accepted"),
    400: { description: "Validation error" },
  },
});
registry.registerPath({
  method: "get",
  path: "/proxmox/scripts",
  tags: ["proxmox"],
  summary: "The community-scripts catalog",
  security: secured,
  responses: { 200: { description: "The script catalog" } },
});

// --- pve (mounted at /pve) — a pvesh passthrough over four verbs -----------
registry.registerPath({
  method: "get",
  path: "/pve/{path}",
  tags: ["pve"],
  summary: "Proxmox API GET passthrough (pvesh get)",
  security: secured,
  request: { params: z.object({ path: z.string() }) },
  responses: { 200: { description: "The Proxmox API response payload" }, 400: { description: "Unsupported method or bad request" } },
});
registry.registerPath({
  method: "post",
  path: "/pve/{path}",
  tags: ["pve"],
  summary: "Proxmox API POST passthrough (pvesh create)",
  security: secured,
  request: { params: z.object({ path: z.string() }), body: json(z.record(z.unknown())) },
  responses: { 200: { description: "The Proxmox API response payload" }, 400: { description: "Unsupported method or bad request" } },
});
registry.registerPath({
  method: "put",
  path: "/pve/{path}",
  tags: ["pve"],
  summary: "Proxmox API PUT passthrough (pvesh set)",
  security: secured,
  request: { params: z.object({ path: z.string() }), body: json(z.record(z.unknown())) },
  responses: { 200: { description: "The Proxmox API response payload" }, 400: { description: "Unsupported method or bad request" } },
});
registry.registerPath({
  method: "delete",
  path: "/pve/{path}",
  tags: ["pve"],
  summary: "Proxmox API DELETE passthrough (pvesh delete)",
  security: secured,
  request: { params: z.object({ path: z.string() }) },
  responses: { 200: { description: "The Proxmox API response payload" }, 400: { description: "Unsupported method or bad request" } },
});
