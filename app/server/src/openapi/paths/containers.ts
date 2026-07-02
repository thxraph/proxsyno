import { z } from "zod";
import { registry, secured, json, jsonRes } from "../registry.js";
import { createSchema } from "../../routes/docker.js";
import { installSchema, removeSchema } from "../../routes/apps.js";

const typeParam = z.enum(["qemu", "lxc"]);
const vmidParam = z.coerce.number().int().positive();
const idParam = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/).max(128);
const actionParam = z.enum(["start", "stop", "restart", "remove"]);
const projectParam = z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/).max(128);
const guestParams = z.object({ type: typeParam, vmid: vmidParam });

// docker.ts — mounted at /docker
registry.registerPath({
  method: "get",
  path: "/docker/{type}/{vmid}/status",
  tags: ["docker"],
  summary: "Docker daemon status inside a guest",
  security: secured,
  request: { params: guestParams },
  responses: { 200: { description: "Daemon status for the guest" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/docker/{type}/{vmid}/containers",
  tags: ["docker"],
  summary: "List containers in a guest",
  security: secured,
  request: { params: guestParams },
  responses: { 200: { description: "Array of containers" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/docker/{type}/{vmid}/containers/{id}",
  tags: ["docker"],
  summary: "Inspect a container",
  security: secured,
  request: { params: guestParams.extend({ id: idParam }) },
  responses: { 200: { description: "Container inspect payload" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/docker/{type}/{vmid}/containers/{id}/logs",
  tags: ["docker"],
  summary: "Fetch container logs",
  security: secured,
  request: {
    params: guestParams.extend({ id: idParam }),
    query: z.object({ tail: z.coerce.number().int().min(1).max(2000).optional() }),
  },
  responses: {
    200: jsonRes(z.object({ logs: z.string() }), "Log text (tail lines)"),
    400: { description: "Validation error" },
  },
});
registry.registerPath({
  method: "post",
  path: "/docker/{type}/{vmid}/containers/{id}/{action}",
  tags: ["docker"],
  summary: "Start, stop, restart or remove a container",
  security: secured,
  request: { params: guestParams.extend({ id: idParam, action: actionParam }) },
  responses: { 202: jsonRes(z.object({ ok: z.boolean() }), "Action accepted"), 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/docker/{type}/{vmid}/containers",
  tags: ["docker"],
  summary: "Create and run a container",
  security: secured,
  request: { params: guestParams, body: json(createSchema) },
  responses: { 201: jsonRes(z.object({ id: z.string() }), "Created container id"), 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/docker/{type}/{vmid}/compose",
  tags: ["docker"],
  summary: "List compose projects in a guest",
  security: secured,
  request: { params: guestParams },
  responses: { 200: { description: "Array of compose projects" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/docker/{type}/{vmid}/compose/{project}/update",
  tags: ["docker"],
  summary: "Pull and re-up a compose project",
  security: secured,
  request: { params: guestParams.extend({ project: projectParam }) },
  responses: { 200: { description: "Update result" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/docker/{type}/{vmid}/updates",
  tags: ["docker"],
  summary: "Check container images for registry updates",
  security: secured,
  request: { params: guestParams },
  responses: { 200: { description: "Per-image update availability" }, 400: { description: "Validation error" } },
});

// apps.ts — mounted at /apps
registry.registerPath({
  method: "get",
  path: "/apps/catalog",
  tags: ["apps"],
  summary: "Browse the curated app catalog",
  security: secured,
  responses: { 200: { description: "Array of catalog entries" } },
});
registry.registerPath({
  method: "post",
  path: "/apps/{type}/{vmid}/install",
  tags: ["apps"],
  summary: "Install a catalog app as a compose project",
  security: secured,
  request: { params: guestParams, body: json(installSchema) },
  responses: { 201: { description: "Installed app details" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/apps/{type}/{vmid}/remove",
  tags: ["apps"],
  summary: "Remove an installed app (optionally its data)",
  security: secured,
  request: { params: guestParams, body: json(removeSchema) },
  responses: { 204: { description: "Removed" }, 400: { description: "Validation error" } },
});
