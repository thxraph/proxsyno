import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, History, Plus, Trash2 } from 'lucide-react';
import { pve, errMsg } from '../../api/client';
import type { GuestRef, PveSnapshot } from '../../lib/types';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { FormField } from '../../components/FormField';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import { formatUnix } from '../../lib/format';
import { guestBase, guestKey, cfgStr } from './util';
import { useT } from '../../lib/i18n';

const SNAPNAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

export function GuestSnapshotsTab({ guest }: { guest: GuestRef }) {
  const { t } = useT();
  const qc = useQueryClient();
  const snapQ = useQuery({
    queryKey: guestKey(guest, 'snapshots'),
    queryFn: () => pve.get<PveSnapshot[]>(`${guestBase(guest)}/snapshot`),
  });

  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<{ snap: PveSnapshot; op: 'rollback' | 'delete' } | null>(
    null,
  );

  const opMut = useMutation({
    mutationFn: ({ snap, op }: { snap: PveSnapshot; op: 'rollback' | 'delete' }) =>
      op === 'rollback'
        ? pve.post(`${guestBase(guest)}/snapshot/${snap.name}/rollback`)
        : pve.del(`${guestBase(guest)}/snapshot/${snap.name}`),
    onSettled: () => qc.invalidateQueries({ queryKey: guestKey(guest, 'snapshots') }),
  });

  // Proxmox includes a synthetic "current" pseudo-snapshot; drop it from the list.
  const snapshots = (snapQ.data ?? []).filter((s) => s.name !== 'current');

  const columns: Column<PveSnapshot>[] = [
    {
      key: 'name',
      header: t('guest.colName'),
      render: (s) => (
        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
          <Camera className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          {s.name}
          {s.vmstate ? <Badge tone="info">RAM</Badge> : null}
        </span>
      ),
    },
    {
      key: 'description',
      header: t('guest.descriptionLabel'),
      render: (s) => <span className="text-slate-600 dark:text-slate-300">{cfgStr(s.description) || '—'}</span>,
    },
    { key: 'parent', header: t('guest.colParent'), render: (s) => <span className="text-xs text-slate-400">{cfgStr(s.parent) || '—'}</span> },
    {
      key: 'snaptime',
      header: t('guest.colCreated'),
      render: (s) => <span className="text-xs tabular-nums text-slate-500">{formatUnix(s.snaptime)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) => (
        <div className="flex justify-end gap-1">
          <button
            type="button"
            className="btn-ghost h-8 w-8 p-0"
            title={t('guest.rollback')}
            aria-label={t('guest.rollback')}
            disabled={opMut.isPending}
            onClick={() => setPending({ snap: s, op: 'rollback' })}
          >
            <History className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="btn-ghost h-8 w-8 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
            title={t('common.delete')}
            aria-label={t('common.delete')}
            disabled={opMut.isPending}
            onClick={() => setPending({ snap: s, op: 'delete' })}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <button className="btn-primary" onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" /> {t('guest.takeSnapshot')}
        </button>
      </div>

      {snapQ.isLoading ? (
        <LoadingState label={t('guest.loadingSnapshots')} />
      ) : snapQ.isError ? (
        <ErrorState error={snapQ.error} onRetry={() => snapQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={snapshots}
          rowKey={(s) => s.name}
          emptyMessage={t('guest.noSnapshots')}
        />
      )}

      {creating && (
        <CreateSnapshotModal guest={guest} onClose={() => setCreating(false)} />
      )}

      <ConfirmDialog
        open={!!pending}
        title={pending?.op === 'rollback' ? t('guest.rollbackTitle') : t('guest.deleteSnapshotTitle')}
        message={
          pending ? (
            <>
              {pending.op === 'rollback' ? t('guest.rollbackTo') : t('guest.permanentlyDelete')}{' '}
              <strong>{pending.snap.name}</strong>?
              {pending.op === 'rollback' && ` ${t('guest.currentStateLost')}`}
            </>
          ) : (
            ''
          )
        }
        confirmLabel={pending?.op === 'rollback' ? t('guest.rollback') : t('common.delete')}
        busy={opMut.isPending}
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          if (!pending) return;
          await opMut.mutateAsync(pending);
          setPending(null);
        }}
      />
    </div>
  );
}

function CreateSnapshotModal({ guest, onClose }: { guest: GuestRef; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [snapname, setSnapname] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: () =>
      pve.post(`${guestBase(guest)}/snapshot`, {
        snapname,
        ...(description ? { description } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: guestKey(guest, 'snapshots') });
      onClose();
    },
    onError: (e) => setError(errMsg(e, t('guest.createSnapshotError'))),
  });

  const submit = () => {
    setError(null);
    if (!SNAPNAME_RE.test(snapname)) {
      setError(t('guest.snapNameInvalid'));
      return;
    }
    mut.mutate();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={
        <span className="flex items-center gap-2">
          <Camera className="h-4 w-4 text-accent-500" aria-hidden /> {t('guest.takeSnapshot')}
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={submit} disabled={mut.isPending}>
            {mut.isPending ? t('guest.creating') : t('common.create')}
          </button>
        </>
      }
    >
      {error && (
        <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
          {error}
        </div>
      )}
      <FormField label={t('guest.name')} required>
        <input
          className="input"
          value={snapname}
          onChange={(e) => setSnapname(e.target.value)}
          placeholder="before-upgrade"
          autoFocus
        />
      </FormField>
      <FormField label={t('guest.descriptionLabel')}>
        <input
          className="input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t('guest.optionalNote')}
        />
      </FormField>
    </Modal>
  );
}
