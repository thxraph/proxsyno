import { registry, secured, json } from "../registry.js";
import { nameParam } from "./common.js";
import { createSchema, updateSchema, deleteQuerySchema } from "../../routes/users.js";

registry.registerPath({
  method: "get",
  path: "/users",
  tags: ["users"],
  summary: "List NAS users",
  security: secured,
  responses: { 200: { description: "Array of users" } },
});
registry.registerPath({
  method: "post",
  path: "/users",
  tags: ["users"],
  summary: "Create a NAS user",
  security: secured,
  request: { body: json(createSchema) },
  responses: { 201: { description: "The created user" }, 400: { description: "Validation error" } },
});
registry.registerPath({
  method: "put",
  path: "/users/{name}",
  tags: ["users"],
  summary: "Update a NAS user",
  security: secured,
  request: { params: nameParam, body: json(updateSchema) },
  responses: {
    200: { description: "The updated user" },
    400: { description: "Validation error" },
    404: { description: "User not found or not a human account" },
  },
});
registry.registerPath({
  method: "delete",
  path: "/users/{name}",
  tags: ["users"],
  summary: "Delete a NAS user",
  security: secured,
  request: { params: nameParam, query: deleteQuerySchema },
  responses: {
    204: { description: "User deleted" },
    400: { description: "Validation error" },
    404: { description: "User not found or not a human account" },
  },
});
registry.registerPath({
  method: "get",
  path: "/groups",
  tags: ["groups"],
  summary: "List groups",
  security: secured,
  responses: { 200: { description: "Array of groups" } },
});
