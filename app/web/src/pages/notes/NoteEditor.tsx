import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Columns2,
  Download,
  Eye,
  Paperclip,
  Pencil,
  Save,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, errMsg } from '../../api/client';
import { cx, formatBytes } from '../../lib/format';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useT } from '../../lib/i18n';
import { MARKDOWN_CSS, renderMarkdown } from './markdown';
import type { Note, NoteAttachment } from './types';

type ViewMode = 'edit' | 'split' | 'preview';

// Split a typed fragment into one-or-more tags on comma; caller dedupes/caps.
function splitTags(text: string): string[] {
  return text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function sameTags(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

export function NoteEditor({
  note,
  onSaved,
  onDeleted,
}: {
  note: Note;
  onSaved: () => void;
  onDeleted: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [title, setTitle] = useState(note.title);
  const [notebook, setNotebook] = useState(note.notebook);
  const [tags, setTags] = useState<string[]>(note.tags);
  const [tagInput, setTagInput] = useState('');
  const [body, setBody] = useState(note.body);
  const [view, setView] = useState<ViewMode>('split');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<NoteAttachment | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    (title.trim() || 'Untitled') !== note.title ||
    (notebook.trim() || 'My Notebook') !== note.notebook ||
    body !== note.body ||
    !sameTags(tags, note.tags);

  const preview = useMemo(() => renderMarkdown(body), [body]);

  function addTags(text: string) {
    const next = [...tags];
    for (const t of splitTags(text)) {
      if (t.length > 50) continue;
      if (!next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t);
    }
    setTags(next.slice(0, 64));
    setTagInput('');
  }

  function removeTag(tag: string) {
    setTags(tags.filter((t) => t !== tag));
  }

  const saveMut = useMutation({
    mutationFn: () =>
      api.put<Note>(`/notes/${note.id}`, {
        title: title.trim() || 'Untitled',
        notebook: notebook.trim() || 'My Notebook',
        body,
        tags,
      }),
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ['notes'] });
      qc.invalidateQueries({ queryKey: ['note', note.id] });
      onSaved();
    },
    onError: (e) => setError(errMsg(e, t('media.failedSaveNote'))),
  });

  const delMut = useMutation({
    mutationFn: () => api.del<void>(`/notes/${note.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notes'] });
      setConfirmDelete(false);
      onDeleted();
    },
    onError: (e) => setError(errMsg(e, t('media.failedDeleteNote'))),
  });

  const uploadMut = useMutation({
    mutationFn: (files: File[]) => {
      setUploadPct(0);
      return api.upload(`/notes/${note.id}/attachments`, files, { onProgress: setUploadPct });
    },
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ['note', note.id] });
      qc.invalidateQueries({ queryKey: ['notes'] });
    },
    onError: (e) => setError(errMsg(e, t('media.failedUpload'))),
  });

  const removeAttMut = useMutation({
    mutationFn: (att: NoteAttachment) => api.del<void>(`/notes/${note.id}/attachments/${att.id}`),
    onSuccess: () => {
      setRemoveTarget(null);
      qc.invalidateQueries({ queryKey: ['note', note.id] });
      qc.invalidateQueries({ queryKey: ['notes'] });
    },
    onError: (e) => setError(errMsg(e, t('media.failedRemoveAtt'))),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center gap-2 border-b border-zinc-800 px-3 py-2">
        <input
          className="min-w-0 flex-1 bg-transparent text-base font-semibold text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('media.untitled')}
        />
        <Segmented view={view} onChange={setView} />
        <button
          className="btn-primary h-8 px-3 py-0"
          onClick={() => saveMut.mutate()}
          disabled={!dirty || saveMut.isPending}
          title={dirty ? t('media.saveChanges') : t('media.noUnsavedChanges')}
        >
          <Save className="h-4 w-4" aria-hidden /> {saveMut.isPending ? t('common.saving') : t('common.save')}
        </button>
        <button
          className="btn-ghost h-8 w-8 p-0 text-rose-400 hover:bg-rose-500/10"
          onClick={() => setConfirmDelete(true)}
          title={t('media.deleteNote')}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {/* Meta row — notebook + tag chip editor */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 px-3 py-2">
        <input
          className="input h-8 w-44 py-0"
          value={notebook}
          onChange={(e) => setNotebook(e.target.value)}
          placeholder={t('media.notebookPlaceholder')}
        />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1">
          <Tag className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-200"
            >
              {tag}
              <button
                type="button"
                onClick={() => removeTag(tag)}
                className="text-zinc-500 hover:text-rose-400"
                title={t('media.removeTagTitle', { tag })}
              >
                <X className="h-3 w-3" aria-hidden />
              </button>
            </span>
          ))}
          <input
            className="min-w-[6rem] flex-1 bg-transparent py-0.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                if (tagInput.trim()) addTags(tagInput);
              } else if (e.key === 'Backspace' && tagInput === '' && tags.length > 0) {
                removeTag(tags[tags.length - 1]);
              }
            }}
            onBlur={() => tagInput.trim() && addTags(tagInput)}
            placeholder={tags.length === 0 ? t('media.addTagsPlaceholder') : ''}
          />
        </div>
      </div>

      {/* Attachments row */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 px-3 py-2">
        <label className="btn-ghost h-7 cursor-pointer px-2 py-0 text-xs" title={t('media.addAttachment')}>
          <Paperclip className="h-3.5 w-3.5" aria-hidden />
          {t('media.attach')}
          <input
            type="file"
            multiple
            className="hidden"
            disabled={uploadMut.isPending}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length) uploadMut.mutate(files);
              e.target.value = '';
            }}
          />
        </label>
        {uploadMut.isPending ? (
          <div className="flex min-w-[8rem] flex-1 items-center gap-2 text-xs text-zinc-400">
            <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-orange-500 transition-all"
                style={{ width: `${uploadPct}%` }}
              />
            </div>
            <span className="tabular-nums">{uploadPct}%</span>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
            {note.attachments.length === 0 ? (
              <span className="text-xs text-zinc-600">{t('media.noAttachments')}</span>
            ) : (
              note.attachments.map((a) => (
                <span
                  key={a.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 py-0.5 pl-2 pr-1 text-xs"
                >
                  <a
                    href={`/api/notes/${note.id}/attachments/${a.id}`}
                    className="inline-flex items-center gap-1 text-zinc-200 hover:text-orange-300"
                    title={t('media.downloadFile', { name: a.filename })}
                  >
                    <Download className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden />
                    <span className="max-w-[12rem] truncate">{a.filename}</span>
                    <span className="shrink-0 text-zinc-500">{formatBytes(a.sizeBytes)}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setRemoveTarget(a)}
                    className="text-zinc-500 hover:text-rose-400"
                    title={t('media.removeFile', { name: a.filename })}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </span>
              ))
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="shrink-0 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">{error}</div>
      )}

      {/* Editor / preview */}
      <div className="flex min-h-0 flex-1">
        {view !== 'preview' && (
          <textarea
            className={cx(
              'min-h-0 resize-none bg-zinc-950 p-3 font-mono text-sm leading-relaxed text-zinc-100 focus:outline-none',
              view === 'split' ? 'w-1/2 border-r border-zinc-800' : 'w-full',
            )}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t('media.writeMarkdown')}
            spellCheck={false}
          />
        )}
        {view !== 'edit' && (
          <div className={cx('min-h-0 overflow-auto', view === 'split' ? 'w-1/2' : 'w-full')}>
            <style>{MARKDOWN_CSS}</style>
            <div className="markdown p-4" dangerouslySetInnerHTML={{ __html: preview }} />
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={t('media.deleteNote')}
        message={
          <p>
            {t('media.deleteNotePre')} <strong>{note.title || t('media.untitled')}</strong>
            {t('media.deleteNotePost')}
          </p>
        }
        confirmLabel={t('common.delete')}
        busy={delMut.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => delMut.mutate()}
      />

      <ConfirmDialog
        open={removeTarget !== null}
        title={t('media.removeAttachmentTitle')}
        message={
          <p>
            {t('media.removeAttPre')} <strong>{removeTarget?.filename}</strong>
            {t('media.removeAttPost')}
          </p>
        }
        confirmLabel={t('common.remove')}
        busy={removeAttMut.isPending}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => removeTarget && removeAttMut.mutate(removeTarget)}
      />
    </div>
  );
}

function Segmented({ view, onChange }: { view: ViewMode; onChange: (v: ViewMode) => void }) {
  const { t } = useT();
  const opts: { key: ViewMode; icon: typeof Pencil; label: string }[] = [
    { key: 'edit', icon: Pencil, label: t('common.edit') },
    { key: 'split', icon: Columns2, label: t('media.split') },
    { key: 'preview', icon: Eye, label: t('media.preview') },
  ];
  return (
    <div className="flex shrink-0 overflow-hidden rounded-lg border border-zinc-800">
      {opts.map((o) => {
        const Icon = o.icon;
        const active = view === o.key;
        return (
          <button
            key={o.key}
            type="button"
            title={o.label}
            onClick={() => onChange(o.key)}
            className={cx(
              'flex h-8 w-8 items-center justify-center transition-colors',
              active ? 'bg-orange-500 text-white' : 'text-zinc-400 hover:bg-zinc-800',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
