import { z } from "zod";
import { registry, secured, json } from "../registry.js";
import {
  spareBodySchema,
  replaceBodySchema,
  scrubScheduleSchema,
  selfTestScheduleSchema,
  selfTestStartSchema,
  distroChecksDisableSchema,
} from "../../routes/storage.js";

registry.registerPath({
  method: "get",
  path: "/storage/disks",
  tags: ["storage"],
  summary: "List block devices (disks)",
  security: secured,
  responses: { 200: { description: "Array of block devices" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/raid",
  tags: ["storage"],
  summary: "List md RAID arrays",
  security: secured,
  responses: { 200: { description: "Array of md RAID arrays" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/raid/{array}/spare",
  tags: ["storage"],
  summary: "Add a spare device to a RAID array",
  security: secured,
  request: { params: z.object({ array: z.string() }), body: json(spareBodySchema) },
  responses: { 200: { description: "Updated array state" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "delete",
  path: "/storage/raid/{array}/spare/{device}",
  tags: ["storage"],
  summary: "Remove a spare device from a RAID array",
  security: secured,
  request: { params: z.object({ array: z.string(), device: z.string() }) },
  responses: { 204: { description: "Spare removed" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/raid/{array}/fail",
  tags: ["storage"],
  summary: "Mark an active array member faulty",
  security: secured,
  request: { params: z.object({ array: z.string() }), body: json(spareBodySchema) },
  responses: { 200: { description: "Updated array state" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/raid/{array}/remove",
  tags: ["storage"],
  summary: "Remove a faulty or detached array member",
  security: secured,
  request: { params: z.object({ array: z.string() }), body: json(spareBodySchema) },
  responses: { 200: { description: "Updated array state" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/raid/{array}/replace",
  tags: ["storage"],
  summary: "Add a replacement disk to a RAID array (erases it)",
  security: secured,
  request: { params: z.object({ array: z.string() }), body: json(replaceBodySchema) },
  responses: { 200: { description: "Updated array state" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/zfs",
  tags: ["storage"],
  summary: "List ZFS pools",
  security: secured,
  responses: { 200: { description: "Array of ZFS pools" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/btrfs",
  tags: ["storage"],
  summary: "List Btrfs filesystems",
  security: secured,
  responses: { 200: { description: "Array of Btrfs filesystems" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/smart/history",
  tags: ["storage"],
  summary: "Get SMART attribute history",
  security: secured,
  request: { query: z.object({ range: z.enum(["7d", "30d"]).default("7d") }) },
  responses: { 200: { description: "SMART history over the requested range" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/smart/{disk}",
  tags: ["storage"],
  summary: "Get SMART data for a disk",
  security: secured,
  request: { params: z.object({ disk: z.string() }) },
  responses: { 200: { description: "SMART data for the disk" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/scrub",
  tags: ["storage"],
  summary: "Get RAID scrub status and schedules",
  security: secured,
  responses: { 200: { description: "Scrub status for each array" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/scrub/distro-checks/disable",
  tags: ["storage"],
  summary: "Disable the distro's mdcheck timers that duplicate a scrub schedule",
  security: secured,
  request: { body: json(distroChecksDisableSchema) },
  responses: { 200: { description: "Distro check state after disabling" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "put",
  path: "/storage/scrub/{array}",
  tags: ["storage"],
  summary: "Set the scrub schedule for an array",
  security: secured,
  request: { params: z.object({ array: z.string() }), body: json(scrubScheduleSchema) },
  responses: { 200: { description: "Updated scrub schedule" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/scrub/{array}/start",
  tags: ["storage"],
  summary: "Start a scrub on an array",
  security: secured,
  request: { params: z.object({ array: z.string() }) },
  responses: { 204: { description: "Scrub started" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/scrub/{array}/cancel",
  tags: ["storage"],
  summary: "Cancel a running scrub on an array",
  security: secured,
  request: { params: z.object({ array: z.string() }) },
  responses: { 204: { description: "Scrub cancelled" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "get",
  path: "/storage/selftest",
  tags: ["storage"],
  summary: "Get SMART self-test status and schedules",
  security: secured,
  responses: { 200: { description: "Self-test status for each disk" } },
});
registry.registerPath({
  method: "put",
  path: "/storage/selftest/{disk}",
  tags: ["storage"],
  summary: "Set the SMART self-test schedule for a disk",
  security: secured,
  request: { params: z.object({ disk: z.string() }), body: json(selfTestScheduleSchema) },
  responses: { 200: { description: "Updated self-test schedule" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/selftest/{disk}/start",
  tags: ["storage"],
  summary: "Start a SMART self-test on a disk",
  security: secured,
  request: { params: z.object({ disk: z.string() }), body: json(selfTestStartSchema) },
  responses: { 204: { description: "Self-test started" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "post",
  path: "/storage/selftest/{disk}/cancel",
  tags: ["storage"],
  summary: "Cancel a running SMART self-test on a disk",
  security: secured,
  request: { params: z.object({ disk: z.string() }) },
  responses: { 204: { description: "Self-test cancelled" }, 400: { description: "Validation error" } },
});
