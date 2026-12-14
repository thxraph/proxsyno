/**
 * NAS user + group routes. Usernames use the mandated NAME_REGEX; destructive
 * operations are guarded to human accounts (uid >= 1000) in the service layer.
 */
import { Router } from "express";
import { z } from "zod";
import {
  assertHumanUser,
  createUser,
  deleteUser,
  listGroups,
  listUsers,
  updateUser,
} from "../services/identities.js";
import { asyncHandler } from "../util/errors.js";
import { nameSchema } from "../util/validate.js";
import { revokeUser } from "../services/sessions.js";
import { removeUser as removeTwoFactor } from "../services/twofactor.js";

export const usersRouter = Router();

const passwordSchema = z.string().min(1).max(1024);

export const createSchema = z.object({
  name: nameSchema,
  password: passwordSchema,
  groups: z.array(nameSchema).max(64).optional(),
  sambaEnabled: z.boolean().optional(),
});

export const updateSchema = z.object({
  password: passwordSchema.optional(),
  groups: z.array(nameSchema).max(64).optional(),
  sambaEnabled: z.boolean().optional(),
});

export const deleteQuerySchema = z.object({
  deleteHome: z
    .union([z.literal("true"), z.literal("false"), z.boolean()])
    .optional()
    .transform((v) => v === true || v === "true"),
});

// GET /api/users
usersRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await listUsers());
  }),
);

// POST /api/users
usersRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = createSchema.parse(req.body);
    const user = await createUser(body);
    res.status(201).json(user);
  }),
);

// PUT /api/users/:name
usersRouter.put(
  "/:name",
  asyncHandler(async (req, res) => {
    const name = nameSchema.parse(req.params.name);
    await assertHumanUser(name);
    const body = updateSchema.parse(req.body);
    const before = (await listUsers()).find((u) => u.name === name);
    const user = await updateUser(name, body);
    // Rotate: a password change invalidates that user's existing sessions, and so
    // does a group change (the role is baked into the session JWT).
    const groupsKey = (g: string[] = []) => [...g].sort().join(",");
    if (body.password || groupsKey(before?.groups) !== groupsKey(user.groups)) revokeUser(name);
    res.status(200).json(user);
  }),
);

// DELETE /api/users/:name?deleteHome=bool
usersRouter.delete(
  "/:name",
  asyncHandler(async (req, res) => {
    const name = nameSchema.parse(req.params.name);
    await assertHumanUser(name);
    const { deleteHome } = deleteQuerySchema.parse(req.query);
    await deleteUser(name, deleteHome);
    revokeUser(name);
    // A later account with the same name must not inherit the old TOTP secret.
    // Best-effort: the account is already gone, so don't turn this into a 500.
    try {
      await removeTwoFactor(name);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[proxsyno] 2FA cleanup for deleted user ${name} failed:`, err);
    }
    res.status(204).end();
  }),
);

// Groups live under the same domain; mounted separately as /api/groups in index.
export const groupsRouter = Router();
groupsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await listGroups());
  }),
);
