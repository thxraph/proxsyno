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
import { useT } from '../../lib/i18n';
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
  const { t } = useT();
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
            {t('media.qbNotConfigured1')}{' '}
            <span className="font-mono">QBITTORRENT_URL</span> {t('media.qbNotConfigured2')}{' '}
            <span className="font-mono">QBITTORRENT_USER</span>/
            <span className="font-mono">QBITTORRENT_PASS</span>{t('media.qbNotConfigured3')}{' '}
            <span className="font-mono">/etc/proxsyno/proxsyno.env</span>{' '}
            {t('media.qbNotConfigured4')}
          </p>
        </div>
      </section>
    );
  }

  const columns: Column<QbTorrent>[] = [
    {
      key: 'name',
      header: t('media.colName'),
      render: (tor) => (
        <div className="flex min-w-0 items-center gap-2">
          <Magnet className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
          <p className="truncate font-medium text-zinc-100">{tor.name}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: t('media.colStatus'),
      render: (tor) => <Badge tone={STATUS_TONE[tor.status]}>{tor.status}</Badge>,
    },
    {
      key: 'progress',
      header: t('media.colProgress'),
      render: (tor) => (
        <div className="w-44">
          <ProgressBar
            value={pct(tor)}
            tone={tor.status === 'done' ? 'success' : 'accent'}
            showLabel
          />
          <p className="mt-0.5 text-[11px] tabular-nums text-zinc-500">
            {formatBytes(tor.bytesDone)}
            {tor.bytesTotal > 0 ? ` / ${formatBytes(tor.bytesTotal)}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'speed',
      header: t('media.colSpeed'),
      align: 'right',
      render: (tor) => (
        <span className="tabular-nums text-xs text-zinc-400">
          {tor.status === 'active' && tor.speed > 0 ? formatBitrate(tor.speed) : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (tor) => (
        <div className="flex justify-end gap-1">
          {(tor.status === 'active' || tor.status === 'queued') && (
            <IconBtn
              title={t('media.pause')}
              icon={Pause}
              onClick={() => actionMut.mutate({ hash: tor.hash, action: 'pause' })}
            />
          )}
          {tor.status === 'paused' && (
            <IconBtn
              title={t('media.resume')}
              icon={Play}
              onClick={() => actionMut.mutate({ hash: tor.hash, action: 'resume' })}
            />
          )}
          <IconBtn title={t('common.remove')} icon={Trash2} danger onClick={() => setToRemove(tor)} />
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
            {t('media.qbUnreachable1')}
            {status.error ? <span className="text-zinc-500"> — {status.error}</span> : null}
            {t('media.qbUnreachable2')}
          </p>
        </div>
      )}

      {statusQ.isLoading ? (
        <LoadingState label={t('media.loadingTorrents')} />
      ) : status?.available ? (
        <DataTable
          columns={columns}
          rows={status.torrents}
          rowKey={(tor) => tor.hash}
          emptyMessage={t('media.noTorrents')}
        />
      ) : null}

      {adding && <QbAddModal onClose={() => setAdding(false)} />}

      <ConfirmDialog
        open={!!toRemove}
        title={t('media.removeTorrentTitle')}
        message={
          <>
            {t('media.removeTorrentPre')} <strong>{toRemove?.name}</strong>{' '}
            {t('media.removeTorrentPost')}
          </>
        }
        confirmLabel={t('common.remove')}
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
  const { t } = useT();
  return (
    <div className="flex items-center justify-between rounded-xl bg-zinc-900 px-4 py-3">
      <div className="flex items-center gap-2">
        <Magnet className="h-4 w-4 text-accent-400" aria-hidden />
        <h2 className="text-sm font-semibold text-zinc-100">qBittorrent</h2>
        <Badge tone="accent">{t('media.backend')}</Badge>
      </div>
      <div className="flex items-center gap-2">
        {ui && (
          <a
            className="btn-ghost inline-flex h-8 items-center gap-1.5 px-2 text-xs"
            href={ui}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink className="h-4 w-4" aria-hidden /> {t('media.openWebUi')}
          </a>
        )}
        <button className="btn-primary" onClick={onAdd} disabled={disabled}>
          <Plus className="h-4 w-4" aria-hidden /> {t('media.addTorrent')}
        </button>
      </div>
    </div>
  );
}

function QbAddModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (body: { url: string }) => api.post('/downloads/qbittorrent', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads', 'qbittorrent'] });
      onClose();
    },
    onError: (e) => setError(errMsg(e, t('media.failedAddTorrent'))),
  });

  const onSubmit = () => {
    setError(null);
    const trimmed = url.trim();
    if (!URL_RE.test(trimmed)) {
      setError(t('media.enterTorrentUrlError'));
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
          <Magnet className="h-4 w-4 text-accent-400" aria-hidden /> {t('media.addTorrent')}
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? t('media.adding') : t('media.addTorrent')}
          </button>
        </>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-400">{error}</div>
      )}

      <FormField label={t('media.magnetUrlLabel')} required hint={t('media.qbSavePathHint')}>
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
