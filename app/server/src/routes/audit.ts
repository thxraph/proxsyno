/**
 * Audit log: a read endpoint plus the middleware that records mutations.
 */
import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { appendAudit, readAudit } from "../services/audit.js";
import { asyncHandler } from "../util/errors.js";

/**
 * Record every non-GET request once its response finishes. Mounted AFTER
 * requireAuth so req.user is populated. Only the method, path (no query — it can
 * carry one-time console tokens) and status are stored; never the body.
 */
export function auditMutations(req: Request, res: Response, next: NextFunction): void {
  const method = req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    next();
    return;
  }
  res.on("finish", () => {
    appendAudit({
      ts: Date.now(),
      user: req.user?.name ?? "unknown",
      ip: req.ip ?? "unknown",
      method,
      path: req.originalUrl.split("?")[0],
      status: res.statusCode,
    });
  });
  next();
}

export const auditRouter = Router();

// GET /api/audit?limit=200 → { entries: [...] } newest first
auditRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { limit } = z
      .object({ limit: z.coerce.number().int().min(1).max(1000).default(200) })
      .parse(req.query);
    res.json({ entries: await readAudit(limit) });
  }),
);
