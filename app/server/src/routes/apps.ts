/**
 * Package Center routes (mounted at /api/apps): browse a curated catalog and
 * install/remove apps as compose projects inside a chosen guest. Every body/param
 * is zod-validated; all shell-out lives in services/* behind the args-array exec
 * wrapper (no shell strings).
 */
import { Router } from "express";
import { z } from "zod";
import { listCatalog } from "../services/appcatalog.js";
import { installCatalogApp } from "../services/appcenter.js";
import { removeComposeProject } from "../services/dockerguest.js";
import { asyncHandler } from "../util/errors.js";

export const appsRouter = Router();

const typeParam = z.enum(["qemu", "lxc"]);
const vmidParam = z.coerce.number().int().positive();
// Compose project / catalog slug charset — anchored so it can never be parsed as
// a docker option when passed as a bare `-p <project>` argv element.
const slugParam = z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/, "invalid slug").max(128);

// Data path: absolute, restricted charset (no quotes/spaces/':' or control chars,
// no '..') so it embeds safely as a double-quoted YAML scalar / docker volume.
const dataPathSchema = z
  .string()
  .regex(/^\/[A-Za-z0-9._/-]{0,200}$/, "must be a safe absolute path")
  .refine((p) => !p.includes(".."), "path may not contain '..'");

export const installSchema = z.object({
  slug: slugParam,
  port: z.coerce.number().int().min(1).max(65535),
  dataPath: dataPathSchema,
});

export const removeSchema = z.object({
  project: slugParam,
  removeData: z.boolean().optional().default(false),
});

// GET /api/apps/catalog
appsRouter.get(
  "/catalog",
  asyncHandler(async (_req, res) => {
    res.json(listCatalog());
  }),
);

// POST /api/apps/:type/:vmid/install
appsRouter.post(
  "/:type/:vmid/install",
  asyncHandler(async (req, res) => {
    const type = typeParam.parse(req.params.type);
    const vmid = vmidParam.parse(req.params.vmid);
    const { slug, port, dataPath } = installSchema.parse(req.body);
    res.status(201).json(await installCatalogApp(type, vmid, slug, port, dataPath));
  }),
);

// POST /api/apps/:type/:vmid/remove
appsRouter.post(
  "/:type/:vmid/remove",
  asyncHandler(async (req, res) => {
    const type = typeParam.parse(req.params.type);
    const vmid = vmidParam.parse(req.params.vmid);
    const { project, removeData } = removeSchema.parse(req.body);
    await removeComposeProject(type, vmid, project, removeData);
    res.status(204).end();
  }),
);
