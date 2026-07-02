import { OpenAPIRegistry, extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

// Patch zod with `.openapi()` metadata support. Must run before any schema that
// carries `.openapi()` is registered; harmless for plain schemas.
extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

// Session-cookie auth. Every path except /health, /openapi.json and /auth/login
// requires it. The exact cookie name flips to `__Host-proxsyno_session` when the
// Secure cookie is on (behind TLS); the value here documents the http default.
registry.registerComponent("securitySchemes", "cookieAuth", {
  type: "apiKey",
  in: "cookie",
  name: "proxsyno_session",
});

/** Marks a path as requiring the session cookie. */
export const secured = [{ cookieAuth: [] as string[] }];

/** Wrap a zod schema as an `application/json` request body. */
export function json(schema: z.ZodTypeAny) {
  return { content: { "application/json": { schema } } };
}

/** Wrap a zod schema as an `application/json` response (description required). */
export function jsonRes(schema: z.ZodTypeAny, description = "OK") {
  return { description, content: { "application/json": { schema } } };
}
