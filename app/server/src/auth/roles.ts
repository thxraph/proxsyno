/**
 * Resolve a Unix account's groups and proxsyno role from the host. Shared by the
 * cookie-login route and the WebDAV Basic-auth middleware so both apply the exact
 * same admin/viewer policy.
 */
import { config } from "../config.js";
import { getUserGroups, getUserPasswdEntry } from "./pam.js";
import type { Role } from "./jwt.js";

/**
 * `role` is null when the account may not sign in at all: admin = root or
 * admin-group member; viewer = a member of the (optional) viewer group who is
 * not an admin.
 */
export async function resolveUser(
  username: string,
): Promise<{ groups: string[]; role: Role | null }> {
  const groups = await getUserGroups(username);
  const pw = await getUserPasswdEntry(username);
  const isRoot = pw?.uid === 0;
  const isAdmin = groups.includes(config.adminGroup) || (config.allowRoot && isRoot);
  let role: Role | null = null;
  if (isAdmin) role = "admin";
  else if (config.viewerGroup && groups.includes(config.viewerGroup)) role = "viewer";
  return { groups, role };
}
