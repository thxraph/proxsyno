/**
 * Package Center orchestration: turn a catalog slug + user knobs into a deployed
 * compose project inside a guest. Thin glue between the (pure) catalog and the
 * dockerguest deploy transport.
 */
import { ApiError } from "../util/errors.js";
import { getCatalogApp } from "./appcatalog.js";
import { deployComposeProject, type GuestType } from "./dockerguest.js";

export interface InstallResult {
  project: string;
  /** User-facing credentials to show once (label → value); empty for most apps. */
  secrets: Record<string, string>;
}

export async function installCatalogApp(
  type: GuestType,
  vmid: number,
  slug: string,
  port: number,
  dataPath: string,
): Promise<InstallResult> {
  const app = getCatalogApp(slug);
  if (!app) throw ApiError.notFound(`Unknown app: ${slug}`);

  const { compose, secrets } = app.render(port, dataPath);
  await deployComposeProject(type, vmid, slug, compose);
  return { project: slug, secrets };
}
