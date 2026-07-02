import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ExternalLink,
  Info,
  Magnet,
  Pause,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { api, errMsg } from '../../api/client';
import { formatBitrate, formatBytes } from '../../lib/format';
import { IconBtn } from '../../components/IconBtn';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ProgressBar } from '../../components/ProgressBar';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { FormField } from '../../components/FormField';
import { LoadingState } from '../../components/states';
import type { DownloadStatus, QbStatus, QbTorrent } from './types';

const REFETCH_MS = 1500;
const REFETCH_IDLE_MS = 10_000;
const URL_RE = /^(https?|magnet):/i;

const STATUS_TONE: Record<DownloadStatus, BadgeTone> = {
  queued: 'neutral',
  active: 'info',
  paused: 'warning',
  done: 'success',
  error: 'danger',
};

function pct(t: QbTorrent): number {
  return Math.min(100, Math.round(t.progress * 100));
}

export function QbittorrentPanel() {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [toRemove, setToRemove] = useState<QbTorrent | null>(null);

  const statusQ = useQuery({
    queryKey: ['downloads', 'qbittorrent'],
    queryFn: () => api.get<QbStatus>('/downloads/qbittorrent'),
    refetchInterval: (query) =>
      query.state.data?.torrents.some((t) => t.status === 'active' || t.status === 'queued')
        ? REFETCH_MS
        : REFETCH_IDLE_MS,
  });

  const actionMut = useMutation({
    mutationFn: ({ hash, action }: { hash: string; action: 'pause' | 'resume' | 'remove' }) =>
      api.post(`/downloads/qbittorrent/${hash}/${action}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['downloads', 'qbittorrent'] }),
  });

  const status = statusQ.data;

  // Feature switched off entirely (no QBITTORRENT_URL) — a config note.
  if (status && !status.configured) {
    return (
      <section className="flex flex-col gap-px">
        <QbHeader ui="" onAdd={() => undefined} disabled />
        <div className="flex items-start gap-2 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
          <p>
            qBittorrent is not configured. Set{' '}
            <span className="font-mono">QBITTORRENT_URL</span> (and{' '}
            <span className="font-mono">QBITTORRENT_USER</span>/
            <span className="font-mono">QBITTORRENT_PASS</span>) in{' '}
            <span className="font-mono">/etc/proxsyno/proxsyno.env</span> to drive an existing
            qBittorrent instance from here.
          </p>
        </div>
      </section>
    );
  }

  const columns: Column<QbTorrent>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (t) => (
        <div className="flex min-w-0 items-center gap-2">
          <Magnet className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
          <p className="truncate font-medium text-zinc-100">{t.name}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge>,
    },
    {
      key: 'progress',
      header: 'Progress',
      render: (t) => (
        <div className="w-44">
          <ProgressBar
            value={pct(t)}
            tone={t.status === 'done' ? 'success' : 'accent'}
            showLabel
          />
          <p className="mt-0.5 text-[11px] tabular-nums text-zinc-500">
            {formatBytes(t.bytesDone)}
            {t.bytesTotal > 0 ? ` / ${formatBytes(t.bytesTotal)}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'speed',
      header: 'Speed',
      align: 'right',
      render: (t) => (
        <span className="tabular-nums text-xs text-zinc-400">
          {t.status === 'active' && t.speed > 0 ? formatBitrate(t.speed) : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (t) => (
        <div className="flex justify-end gap-1">
          {(t.status === 'active' || t.status === 'queued') && (
            <IconBtn
              title="Pause"
              icon={Pause}
              onClick={() => actionMut.mutate({ hash: t.hash, action: 'pause' })}
            />
          )}
          {t.status === 'paused' && (
            <IconBtn
              title="Resume"
              icon={Play}
              onClick={() => actionMut.mutate({ hash: t.hash, action: 'resume' })}
            />
          )}
          <IconBtn title="Remove" icon={Trash2} danger onClick={() => setToRemove(t)} />
        </div>
      ),
    },
  ];

  return (
    <section className="flex flex-col gap-px">
      <QbHeader ui={status?.ui ?? ''} onAdd={() => setAdding(true)} />

      {status && !status.available && (
        <div className="flex items-start gap-2 rounded-xl bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden />
          <p>
            qBittorrent is configured but unreachable
            {status.error ? <span className="text-zinc-500"> — {status.error}</span> : null}. Check
            that the Web UI is running and the credentials are correct.
          </p>
        </div>
      )}

      {statusQ.isLoading ? (
        <LoadingState label="Loading torrents…" />
      ) : status?.available ? (
        <DataTable
          columns={columns}
          rows={status.torrents}
          rowKey={(t) => t.hash}
          emptyMessage="No torrents. Add a magnet or .torrent URL to get started."
        />
      ) : null}

      {adding && <QbAddModal onClose={() => setAdding(false)} />}

      <ConfirmDialog
        open={!!toRemove}
        title="Remove torrent"
        message={
          <>
            Remove <strong>{toRemove?.name}</strong> from qBittorrent? Already downloaded files are
            kept on disk.
          </>
        }
        confirmLabel="Remove"
        busy={actionMut.isPending}
        onCancel={() => setToRemove(null)}
        onConfirm={async () => {
          if (!toRemove) return;
          await actionMut.mutateAsync({ hash: toRemove.hash, action: 'remove' });
          setToRemove(null);
        }}
      />
    </section>
  );
}

function QbHeader({
  ui,
  onAdd,
  disabled,
}: {
  ui: string;
  onAdd: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-zinc-900 px-4 py-3">
      <div className="flex items-center gap-2">
        <Magnet className="h-4 w-4 text-accent-400" aria-hidden />
        <h2 className="text-sm font-semibold text-zinc-100">qBittorrent</h2>
        <Badge tone="accent">backend</Badge>
      </div>
      <div className="flex items-center gap-2">
        {ui && (
          <a
            className="btn-ghost inline-flex h-8 items-center gap-1.5 px-2 text-xs"
            href={ui}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink className="h-4 w-4" aria-hidden /> Open Web UI
          </a>
        )}
        <button className="btn-primary" onClick={onAdd} disabled={disabled}>
          <Plus className="h-4 w-4" aria-hidden /> Add torrent
        </button>
      </div>
    </div>
  );
}

function QbAddModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (body: { url: string }) => api.post('/downloads/qbittorrent', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads', 'qbittorrent'] });
      onClose();
    },
    onError: (e) => setError(errMsg(e, 'Failed to add torrent')),
  });

  const onSubmit = () => {
    setError(null);
    const trimmed = url.trim();
    if (!URL_RE.test(trimmed)) {
      setError('Enter a magnet or http(s) .torrent URL.');
      return;
    }
    mut.mutate({ url: trimmed });
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={
        <span className="flex items-center gap-2">
          <Magnet className="h-4 w-4 text-accent-400" aria-hidden /> Add torrent
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            Cancel
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? 'Adding…' : 'Add torrent'}
          </button>
        </>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-400">{error}</div>
      )}

      <FormField label="Magnet or .torrent URL" required hint="Saved to qBittorrent's own default path.">
        <input
          className="input"
          value={url}
          autoFocus
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !mut.isPending && onSubmit()}
          placeholder="magnet:?xt=urn:btih:…"
        />
      </FormField>
    </Modal>
  );
}
