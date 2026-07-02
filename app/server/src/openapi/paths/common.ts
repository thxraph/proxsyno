import { z } from "zod";
import { nameSchema } from "../../util/validate.js";

// Shared response/param shapes reused across path modules.
export const messageOnly = z.object({ ok: z.boolean() }).partial();
export const nameParam = z.object({ name: nameSchema });
export const jobStatus = z.object({ running: z.boolean(), log: z.string() });
export const scheduled = z.object({ scheduled: z.boolean() });
export const started = z.object({ started: z.boolean() });
