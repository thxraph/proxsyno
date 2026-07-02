import { OpenApiGeneratorV3 } from "@asteasolutions/zod-to-openapi";
import { registry } from "./registry.js";
import "./paths/index.js"; // side-effect: registers every documented path
import { config } from "../config.js";

// Built once and cached — the spec is static for a given build.
let cached: ReturnType<OpenApiGeneratorV3["generateDocument"]> | null = null;

/**
 * Generate the OpenAPI 3 document from the zod route schemas. This is the
 * machine-readable API contract; it reuses the actual request-validation
 * schemas so it can't drift from what the routes accept.
 */
export function buildOpenApiDocument() {
  if (cached) return cached;
  const generator = new OpenApiGeneratorV3(registry.definitions);
  cached = generator.generateDocument({
    openapi: "3.0.3",
    info: {
      title: "proxsyno API",
      version: config.version,
      description:
        "Management API for proxsyno. All paths are under /api. Every route " +
        "except /health, /openapi.json and /auth/login requires the session cookie.",
    },
    servers: [{ url: "/api" }],
  });
  return cached;
}
