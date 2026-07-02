import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronRight,
  Copy,
  Download,
  Eye,
  File as FileIcon,
  FileArchive,
  FileWarning,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Link2,
  Loader2,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, errMsg } from '../api/client';
import type {
  FileEntry,
  FileListResponse,
  FilePreviewResponse,
  FileSearchHit,
  FileSearchResponse,
} from '../lib/types';
import { cx, formatBytes, formatDate } from '../lib/format';
import { FILES_ROOT, joinPath, parentPath } from '../lib/paths';
import { renderMarkdown } from '../lib/markdown';
import { PageHeader } from '../components/PageHeader';
import { DataTable, type Column } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import { FormField } from '../components/FormField';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../components/states';

// Extensions the preview endpoint can render (pdf + text/markdown family). Kept
// loosely in sync with the server's preview.ts; a miss just hides the button.
const PREVIEWABLE =
  /(\.(pdf|md|markdown|mdown|mkd|txt|text|log|csv|tsv|json|ndjson|ya?ml|toml|ini|conf|cfg|env|xml|html?|css|svg|[mc]?jsx?|tsx?|py|rb|go|rs|java|c|h|cpp|hpp|cc|sh|bash|zsh|fish|ps1|sql|php|pl|lua|r)|^\.(env|gitignore|dockerignore|editorconfig))$/i;

function isPreviewable(name: string): boolean {
  return PREVIEWABLE.test(name);
}

export function Files() {
  const qc = useQueryClient();
  const [path, setPath] = useState(FILES_ROOT);
  const [dragging, setDragging] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Multi-select for bulk move/copy/delete, scoped to the current listing.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [bulkDelete, setBulkDelete] = useState(false);

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [previewing, setPreviewing] = useState<{ name: string; path: string } | null>(null);
  const [renaming, setRenaming] = useState<FileEntry | null>(null);
  const [toDelete, setToDelete] = useState<{ name: string; isDir: boolean; path: string } | null>(
    null,
  );

  // Search is debounced and scoped to the current folder. A non-empty query
  // swaps the directory listing for a recursive result view.
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  const searching = query.length > 0;

  const listQ = useQuery({
    queryKey: ['files', path],
    queryFn: () => api.get<FileListResponse>(`/files/list?path=${encodeURIComponent(path)}`),
  });

  const searchQ = useQuery({
    queryKey: ['files-search', path, query],
    queryFn: () =>
      api.get<FileSearchResponse>(
        `/files/search?path=${encodeURIComponent(path)}&q=${encodeURIComponent(query)}`,
      ),
    enabled: searching,
  });

  // Invalidate the directory the mutation actually touched (from its variables),
  // not the current `path` state — the user may have navigated away meanwhile.
  const uploadMut = useMutation({
    mutationFn: ({ files, dir }: { files: File[]; dir: string }) =>
      api.upload(`/files/upload?path=${encodeURIComponent(dir)}`, files, {
        onProgress: setUploadPct,
      }),
    onMutate: () => setUploadPct(0),
    onSuccess: (_data, { dir }) => qc.invalidateQueries({ queryKey: ['files', dir] }),
  });

  const deleteMut = useMutation({
    mutationFn: (target: string) => api.post<void>('/files/delete', { path: target }),
    onSuccess: (_data, target) => {
      qc.invalidateQueries({ queryKey: ['files', parentPath(target)] });
      qc.invalidateQueries({ queryKey: ['files-search'] });
    },
  });

  // Navigate to a search hit: into the folder itself, or the folder holding a
  // file. Either way we leave search mode so the normal listing shows.
  const openHit = (hit: FileSearchHit) => {
    setSearch('');
    setQuery('');
    setPath(hit.type === 'dir' ? hit.path : parentPath(hit.path));
  };

  const entries = listQ.data?.entries ?? [];

  // Selection is per-folder; drop it when navigating.
  useEffect(() => setSelected(new Set()), [path]);

  const toggleSelect = (name: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const toggleSelectAll = () =>
    setSelected((prev) =>
      prev.size === entries.length ? new Set() : new Set(entries.map((e) => e.name)),
    );

  const bulkDeleteMut = useMutation({
    mutationFn: async (names: string[]) => {
      for (const n of names) await api.post<void>('/files/delete', { path: joinPath(path, n) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['files', path] });
      setSelected(new Set());
      setBulkDelete(false);
    },
  });

  // Stream a .zip of the current selection via a download link (GET endpoint;
  // the auth cookie rides along). Selection is left intact.
  const downloadZip = () => {
    const a = document.createElement('a');
    a.href = api.zipUrl(path, [...selected]);
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) uploadMut.mutate({ files, dir: path });
  };

  const segments = path.replace(/\/+$/, '').split('/').filter(Boolean);

  const columns: Column<FileEntry>[] = [
    {
      key: 'select',
      header: (
        <input
          type="checkbox"
          className="cursor-pointer accent-accent-500"
          aria-label="Select all"
          checked={entries.length > 0 && selected.size === entries.length}
          ref={(el) => {
            if (el) el.indeterminate = selected.size > 0 && selected.size < entries.length;
          }}
          onChange={toggleSelectAll}
        />
      ),
      className: 'w-8',
      render: (e) => (
        <input
          type="checkbox"
          className="cursor-pointer accent-accent-500"
          aria-label={`Select ${e.name}`}
          checked={selected.has(e.name)}
          onChange={() => toggleSelect(e.name)}
        />
      ),
    },
    {
      key: 'name',
      header: 'Name',
      render: (e) => {
        const isDir = e.type === 'dir';
        const Icon = isDir ? Folder : e.type === 'symlink' ? Link2 : FileIcon;
        const content = (
          <span className="flex items-center gap-2">
            <Icon className={cx('h-4 w-4 shrink-0', isDir ? 'text-accent-500' : 'text-slate-400')} />
            <span className={cx('truncate', isDir && 'font-medium')}>{e.name}</span>
          </span>
        );
        return isDir ? (
          <button
            className="text-left text-slate-800 hover:text-accent-600 dark:text-slate-100"
            onClick={() => setPath(joinPath(path, e.name))}
          >
            {content}
          </button>
        ) : (
          <span className="text-slate-700 dark:text-slate-200">{content}</span>
        );
      },
    },
    {
      key: 'type',
      header: 'Type',
      render: (e) => (
        <Badge tone={e.type === 'dir' ? 'accent' : e.type === 'symlink' ? 'info' : 'neutral'}>
          {e.type}
        </Badge>
      ),
    },
    {
      key: 'size',
      header: 'Size',
      align: 'right',
      render: (e) => (
        <span className="tabular-nums">{e.type === 'dir' ? '—' : formatBytes(e.sizeBytes)}</span>
      ),
    },
    {
      key: 'mode',
      header: 'Mode',
      render: (e) => <span className="font-mono text-xs text-slate-500">{e.mode}</span>,
    },
    {
      key: 'mtime',
      header: 'Modified',
      render: (e) => <span className="text-xs text-slate-500">{formatDate(e.mtimeMs)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (e) => (
        <div className="flex justify-end gap-1">
          {e.type === 'file' && isPreviewable(e.name) && (
            <button
              className="btn-ghost h-8 w-8 p-0"
              onClick={() => setPreviewing({ name: e.name, path: joinPath(path, e.name) })}
              title="Preview"
            >
              <Eye className="h-4 w-4" />
            </button>
          )}
          {e.type === 'file' && (
            <a
              className="btn-ghost h-8 w-8 p-0"
              href={api.downloadUrl(joinPath(path, e.name))}
              title="Download"
            >
              <Download className="h-4 w-4" />
            </a>
          )}
          <button className="btn-ghost h-8 w-8 p-0" onClick={() => setRenaming(e)} title="Rename">
            <Pencil className="h-4 w-4" />
          </button>
          <button
            className="btn-ghost h-8 w-8 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
            onClick={() => setToDelete({ name: e.name, isDir: e.type === 'dir', path: joinPath(path, e.name) })}
            title="Delete"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  const searchColumns: Column<FileSearchHit>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (h) => {
        const Icon = h.type === 'dir' ? FolderOpen : h.type === 'symlink' ? Link2 : FileIcon;
        return (
          <button
            className="flex items-center gap-2 text-left text-slate-800 hover:text-accent-600 dark:text-slate-100"
            onClick={() => openHit(h)}
            title={h.type === 'dir' ? 'Open folder' : 'Open containing folder'}
          >
            <Icon
              className={cx('h-4 w-4 shrink-0', h.type === 'dir' ? 'text-accent-500' : 'text-slate-400')}
            />
            <span className="truncate">{h.name}</span>
          </button>
        );
      },
    },
    {
      key: 'location',
      header: 'Location',
      render: (h) => (
        <span className="block truncate font-mono text-xs text-slate-500" title={parentPath(h.path)}>
          {parentPath(h.path)}
        </span>
      ),
    },
    {
      key: 'size',
      header: 'Size',
      align: 'right',
      render: (h) => (
        <span className="tabular-nums">{h.type === 'dir' ? '—' : formatBytes(h.sizeBytes)}</span>
      ),
    },
    {
      key: 'mtime',
      header: 'Modified',
      render: (h) => <span className="text-xs text-slate-500">{formatDate(h.mtimeMs)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (h) => (
        <div className="flex justify-end gap-1">
          {h.type === 'file' && isPreviewable(h.name) && (
            <button
              className="btn-ghost h-8 w-8 p-0"
              onClick={() => setPreviewing({ name: h.name, path: h.path })}
              title="Preview"
            >
              <Eye className="h-4 w-4" />
            </button>
          )}
          {h.type === 'file' && (
            <a className="btn-ghost h-8 w-8 p-0" href={api.downloadUrl(h.path)} title="Download">
              <Download className="h-4 w-4" />
            </a>
          )}
          <button
            className="btn-ghost h-8 w-8 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
            onClick={() => setToDelete({ name: h.name, isDir: h.type === 'dir', path: h.path })}
            title="Delete"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Files"
        description="Browse, upload and manage files inside the jail"
        actions={
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => setMkdirOpen(true)}>
              <FolderPlus className="h-4 w-4" /> New folder
            </button>
            <button
              className="btn-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadMut.isPending}
            >
              {uploadMut.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              Upload
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length) uploadMut.mutate({ files, dir: path });
                e.target.value = '';
              }}
            />
          </div>
        }
      />

      {/* Breadcrumb */}
      <nav className="mb-3 flex flex-wrap items-center gap-1 text-sm">
        <button
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          onClick={() => setPath(FILES_ROOT)}
        >
          <HardDrive className="h-4 w-4" /> root
        </button>
        {segments.map((seg, i) => {
          const target = '/' + segments.slice(0, i + 1).join('/');
          const isLast = i === segments.length - 1;
          // The jail root segments are not navigable above ROOT.
          return (
            <span key={target} className="flex items-center gap-1">
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <button
                className={cx(
                  'rounded-md px-2 py-1',
                  isLast
                    ? 'font-medium text-slate-900 dark:text-slate-50'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                )}
                onClick={() => setPath(target)}
              >
                {seg}
              </button>
            </span>
          );
        })}
      </nav>

      {/* Search within the current folder (recursive) */}
      <div className="relative mb-3 max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          className="input pl-9 pr-9"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search in ${path}…`}
          aria-label="Search files"
        />
        {search && (
          <button
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            onClick={() => setSearch('')}
            title="Clear search"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {uploadMut.isError && (
        <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
          Upload failed:{' '}
          {errMsg(uploadMut.error, 'unknown error')}
        </div>
      )}

      {uploadMut.isPending && (
        <div className="mb-3">
          <div className="mb-1 flex justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Uploading…</span>
            <span className="tabular-nums">{uploadPct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-accent-500 transition-all"
              style={{ width: `${uploadPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Drop zone wrapper */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cx(
          'rounded-xl transition-colors',
          dragging && 'ring-2 ring-accent-500 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-950',
        )}
      >
        {dragging && (
          <div className="pointer-events-none mb-3 flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-accent-400 bg-accent-50/60 py-6 text-sm font-medium text-accent-700 dark:bg-accent-500/10 dark:text-accent-300">
            <Upload className="h-5 w-5" /> Drop files to upload to {path}
          </div>
        )}

        {searching ? (
          searchQ.isLoading ? (
            <LoadingState label={`Searching for “${query}”…`} />
          ) : searchQ.isError ? (
            <ErrorState error={searchQ.error} onRetry={() => searchQ.refetch()} />
          ) : (
            <>
              <div className="mb-2 text-sm text-slate-500 dark:text-slate-400">
                {searchQ.data?.hits.length ?? 0} match
                {(searchQ.data?.hits.length ?? 0) === 1 ? '' : 'es'} for “{query}”
                {searchQ.data?.truncated && ' (showing first 500 — refine your query)'}
              </div>
              <DataTable
                columns={searchColumns}
                rows={searchQ.data?.hits ?? []}
                rowKey={(h) => h.path}
                emptyMessage="No files or folders match your search."
              />
            </>
          )
        ) : (
          <>
            {selected.size > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-accent-50 px-3 py-2 text-sm dark:bg-accent-500/10">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {selected.size} selected
                </span>
                <div className="flex-1" />
                <button className="btn-secondary" onClick={() => setMoving(true)}>
                  <FolderInput className="h-4 w-4" /> Move
                </button>
                <button className="btn-secondary" onClick={() => setCopying(true)}>
                  <Copy className="h-4 w-4" /> Copy
                </button>
                <button className="btn-secondary" onClick={downloadZip}>
                  <FileArchive className="h-4 w-4" /> Download .zip
                </button>
                <button
                  className="btn-secondary text-red-600 dark:text-red-400"
                  onClick={() => setBulkDelete(true)}
                >
                  <Trash2 className="h-4 w-4" /> Delete
                </button>
                <button
                  className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  onClick={() => setSelected(new Set())}
                >
                  Clear
                </button>
              </div>
            )}

            {path !== FILES_ROOT && (
              <button
                className="mb-3 inline-flex items-center gap-2 text-sm text-slate-500 hover:text-accent-600 dark:text-slate-400"
                onClick={() => setPath(parentPath(path))}
              >
                <ChevronRight className="h-4 w-4 rotate-180" /> Up one level
              </button>
            )}

            {listQ.isLoading ? (
              <LoadingState label="Listing directory…" />
            ) : listQ.isError ? (
              <ErrorState error={listQ.error} onRetry={() => listQ.refetch()} />
            ) : (
              <DataTable
                columns={columns}
                rows={listQ.data?.entries ?? []}
                rowKey={(e) => e.name}
                emptyMessage="This folder is empty. Drag files here or use Upload."
              />
            )}
          </>
        )}
      </div>

      {previewing && (
        <PreviewModal
          name={previewing.name}
          filePath={previewing.path}
          onClose={() => setPreviewing(null)}
        />
      )}

      {mkdirOpen && (
        <MkdirModal basePath={path} onClose={() => setMkdirOpen(false)} />
      )}

      {renaming && (
        <RenameModal basePath={path} entry={renaming} onClose={() => setRenaming(null)} />
      )}

      {moving && (
        <MoveModal
          basePath={path}
          names={[...selected]}
          onClose={() => setMoving(false)}
          onDone={() => {
            setMoving(false);
            setSelected(new Set());
          }}
        />
      )}

      {copying && (
        <CopyModal
          basePath={path}
          names={[...selected]}
          onClose={() => setCopying(false)}
          onDone={() => {
            setCopying(false);
            setSelected(new Set());
          }}
        />
      )}

      <ConfirmDialog
        open={bulkDelete}
        title="Delete items"
        message={
          <>
            Delete <strong>{selected.size}</strong> selected item{selected.size === 1 ? '' : 's'}?
            This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        busy={bulkDeleteMut.isPending}
        onCancel={() => setBulkDelete(false)}
        onConfirm={() => bulkDeleteMut.mutate([...selected])}
      />

      <ConfirmDialog
        open={!!toDelete}
        title="Delete item"
        message={
          <>
            Delete <strong>{toDelete?.name}</strong>
            {toDelete?.isDir ? ' and all of its contents' : ''}? This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        busy={deleteMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await deleteMut.mutateAsync(toDelete.path);
          setToDelete(null);
        }}
      />
    </div>
  );
}

function PreviewModal({
  name,
  filePath,
  onClose,
}: {
  name: string;
  filePath: string;
  onClose: () => void;
}) {
  const isPdf = /\.pdf$/i.test(name);

  // Text/markdown come back as JSON; PDFs are streamed and embedded directly.
  const q = useQuery({
    queryKey: ['file-preview', filePath],
    queryFn: () => api.get<FilePreviewResponse>(`/files/preview?path=${encodeURIComponent(filePath)}`),
    enabled: !isPdf,
    retry: false,
    staleTime: 30_000,
  });

  const truncatedNote = q.data?.truncated && (
    <div className="mb-2 rounded-md bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
      Showing the first 512 KiB — download the file for the full contents.
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={
        <span className="flex items-center gap-2">
          <Eye className="h-4 w-4 text-accent-500" aria-hidden />
          <span className="truncate">{name}</span>
        </span>
      }
      footer={
        <a className="btn-secondary" href={api.downloadUrl(filePath)}>
          <Download className="h-4 w-4" /> Download
        </a>
      }
    >
      {isPdf ? (
        <object
          data={api.previewUrl(filePath)}
          type="application/pdf"
          className="h-[70vh] w-full rounded-lg bg-zinc-950"
          aria-label={`Preview of ${name}`}
        >
          <PreviewUnavailable
            filePath={filePath}
            message="Your browser can't display this PDF inline. Download it to view."
          />
        </object>
      ) : q.isLoading ? (
        <LoadingState label="Loading preview…" />
      ) : q.isError ? (
        <PreviewUnavailable filePath={filePath} message={errMsg(q.error, "This file can't be previewed.")} />
      ) : q.data?.kind === 'markdown' ? (
        <div className="max-h-[70vh] overflow-auto">
          {truncatedNote}
          {renderMarkdown(q.data.content)}
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          {truncatedNote}
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-200">
            {q.data?.content}
          </pre>
        </div>
      )}
    </Modal>
  );
}

function PreviewUnavailable({ filePath, message }: { filePath: string; message: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <FileWarning className="h-8 w-8 text-zinc-500" aria-hidden />
      <p className="max-w-sm text-sm text-zinc-400">{message}</p>
      <a className="btn-secondary" href={api.downloadUrl(filePath)}>
        <Download className="h-4 w-4" /> Download instead
      </a>
    </div>
  );
}

function MkdirModal({ basePath, onClose }: { basePath: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (folder: string) =>
      api.post<void>('/files/mkdir', { path: joinPath(basePath, folder) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['files', basePath] });
      onClose();
    },
    onError: (e) => setError(errMsg(e, 'Failed to create folder')),
  });

  const onSubmit = () => {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed || trimmed.includes('/')) {
      setError('Enter a folder name without slashes.');
      return;
    }
    mut.mutate(trimmed);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title="New folder"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? 'Creating…' : 'Create'}
          </button>
        </>
      }
    >
      <FormField label="Folder name" required error={error ?? undefined}>
        <input
          className="input"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !mut.isPending && onSubmit()}
          placeholder="new-folder"
        />
      </FormField>
      <p className="text-xs text-slate-400">
        Created inside <span className="font-mono">{basePath}</span>
      </p>
    </Modal>
  );
}

function MoveModal({
  basePath,
  names,
  onClose,
  onDone,
}: {
  basePath: string;
  names: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [dest, setDest] = useState(basePath);
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: async (target: string) => {
      for (const n of names) {
        await api.post<void>('/files/rename', {
          from: joinPath(basePath, n),
          to: joinPath(target, n),
        });
      }
      return target;
    },
    onSuccess: (target) => {
      qc.invalidateQueries({ queryKey: ['files', basePath] });
      qc.invalidateQueries({ queryKey: ['files', target] });
      onDone();
    },
    onError: (e) => setError(errMsg(e, 'Failed to move')),
  });

  const onSubmit = () => {
    setError(null);
    const target = dest.trim().replace(/\/+$/, '') || FILES_ROOT;
    if (!target.startsWith('/')) {
      setError('Enter an absolute destination path.');
      return;
    }
    if (target === basePath.replace(/\/+$/, '')) {
      setError('Choose a different destination folder.');
      return;
    }
    mut.mutate(target);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Move ${names.length} item${names.length === 1 ? '' : 's'}`}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? 'Moving…' : 'Move'}
          </button>
        </>
      }
    >
      <FormField label="Destination folder" required error={error ?? undefined}>
        <input
          className="input font-mono"
          value={dest}
          autoFocus
          onChange={(e) => setDest(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !mut.isPending && onSubmit()}
          placeholder="/mnt/…"
        />
      </FormField>
      <p className="text-xs text-slate-400">
        The destination folder must already exist inside the jail.
      </p>
    </Modal>
  );
}

function CopyModal({
  basePath,
  names,
  onClose,
  onDone,
}: {
  basePath: string;
  names: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [dest, setDest] = useState(basePath);
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: async (target: string) => {
      for (const n of names) {
        await api.post<void>('/files/copy', {
          from: joinPath(basePath, n),
          to: joinPath(target, n),
        });
      }
      return target;
    },
    onSuccess: (target) => {
      qc.invalidateQueries({ queryKey: ['files', basePath] });
      qc.invalidateQueries({ queryKey: ['files', target] });
      onDone();
    },
    onError: (e) => setError(errMsg(e, 'Failed to copy')),
  });

  const onSubmit = () => {
    setError(null);
    const target = dest.trim().replace(/\/+$/, '') || FILES_ROOT;
    if (!target.startsWith('/')) {
      setError('Enter an absolute destination path.');
      return;
    }
    mut.mutate(target);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Copy ${names.length} item${names.length === 1 ? '' : 's'}`}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? 'Copying…' : 'Copy'}
          </button>
        </>
      }
    >
      <FormField label="Destination folder" required error={error ?? undefined}>
        <input
          className="input font-mono"
          value={dest}
          autoFocus
          onChange={(e) => setDest(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !mut.isPending && onSubmit()}
          placeholder="/mnt/…"
        />
      </FormField>
      <p className="text-xs text-slate-400">
        The destination folder must already exist inside the jail. Existing files won't be
        overwritten.
      </p>
    </Modal>
  );
}

function RenameModal({
  basePath,
  entry,
  onClose,
}: {
  basePath: string;
  entry: FileEntry;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState(entry.name);
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (newName: string) =>
      api.post<void>('/files/rename', {
        from: joinPath(basePath, entry.name),
        to: joinPath(basePath, newName),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['files', basePath] });
      onClose();
    },
    onError: (e) => setError(errMsg(e, 'Failed to rename')),
  });

  const onSubmit = () => {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed || trimmed.includes('/')) {
      setError('Enter a name without slashes.');
      return;
    }
    if (trimmed === entry.name) {
      onClose();
      return;
    }
    mut.mutate(trimmed);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Rename ${entry.name}`}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? 'Renaming…' : 'Rename'}
          </button>
        </>
      }
    >
      <FormField label="New name" required error={error ?? undefined}>
        <input
          className="input"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !mut.isPending && onSubmit()}
        />
      </FormField>
    </Modal>
  );
}
