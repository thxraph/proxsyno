// Helpers for paths inside the server's file-browser jail (FILES_ROOT, default /mnt).
import { api } from '../api/client';
import type { System } from './types';

// The jail root as configured on the server (GET /api/system → filesRoot). An
// ES live binding: importers read the real value once loadFilesRoot() resolves.
export let FILES_ROOT = '/mnt';

let loading: Promise<void> | null = null;

/** Fetch the server's FILES_ROOT once per session (retried after a failure). */
export function loadFilesRoot(): Promise<void> {
  loading ??= api.get<System>('/system').then(
    (s) => {
      if (s.filesRoot) FILES_ROOT = s.filesRoot;
    },
    () => {
      loading = null;
    },
  );
  return loading;
}

export function joinPath(base: string, name: string): string {
  return base.endsWith('/') ? `${base}${name}` : `${base}/${name}`;
}

export function parentPath(path: string): string {
  if (path === FILES_ROOT || path === '/') return FILES_ROOT;
  const trimmed = path.replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  const parent = idx <= 0 ? '/' : trimmed.slice(0, idx);
  // Never climb above the jail root.
  return parent.length < FILES_ROOT.length ? FILES_ROOT : parent;
}
