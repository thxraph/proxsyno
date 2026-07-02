// Package Center shapes. Defined locally (lib/types.ts is owned elsewhere);
// these mirror services/appcatalog.ts + services/appcenter.ts on the backend.

export interface CatalogAppMeta {
  slug: string;
  name: string;
  description: string;
  category: string;
  defaultPort: number;
  defaultDataPath: string;
  notes?: string;
}

export interface InstallResult {
  project: string;
  secrets: Record<string, string>;
}
