import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Network, Pencil, Plus, Server, Trash2 } from 'lucide-react';
import { api, errMsg } from '../api/client';
import type {
  Group,
  NasUser,
  NfsExport,
  NfsExportInput,
  ShareUsage,
  SharesResponse,
  SmbShare,
  SmbShareInput,
} from '../lib/types';
import { cx, formatBytes } from '../lib/format';
import { NAME_RE } from '../lib/validate';
import { PageHeader } from '../components/PageHeader';
import { SubmitError } from '../components/SubmitError';
import { DataTable, type Column } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import { FormField } from '../components/FormField';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../components/states';
import { ProgressBar } from '../components/ProgressBar';
import { useT } from '../lib/i18n';

const GIB = 1024 ** 3;

type Tab = 'smb' | 'nfs';

export function Shares() {
  const { t } = useT();
  const [tab, setTab] = useState<Tab>('smb');

  const sharesQ = useQuery({
    queryKey: ['shares'],
    queryFn: () => api.get<SharesResponse>('/shares'),
  });

  return (
    <div>
      <PageHeader title={t('shares.title')} description={t('shares.description')} />

      <div className="mb-4 inline-flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
        <TabButton active={tab === 'smb'} onClick={() => setTab('smb')} icon={Network} label="SMB" />
        <TabButton active={tab === 'nfs'} onClick={() => setTab('nfs')} icon={Server} label="NFS" />
      </div>

      {sharesQ.isLoading ? (
        <LoadingState label={t('shares.loadingShares')} />
      ) : sharesQ.isError ? (
        <ErrorState error={sharesQ.error} onRetry={() => sharesQ.refetch()} />
      ) : tab === 'smb' ? (
        <SmbSection shares={sharesQ.data?.smb ?? []} />
      ) : (
        <NfsSection exports={sharesQ.data?.nfs ?? []} />
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Network;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'inline-flex items-center gap-2 rounded-md px-4 py-1.5 text-sm font-medium transition-colors',
        active
          ? 'bg-accent-600 text-white'
          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
      )}
    >
      <Icon className="h-4 w-4" />
      {label}
    </button>
  );
}

/* ---------------------------------- SMB ---------------------------------- */

function SmbSection({ shares }: { shares: SmbShare[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<SmbShare | null>(null);
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<SmbShare | null>(null);

  const delMut = useMutation({
    mutationFn: (name: string) => api.del<void>(`/shares/smb/${encodeURIComponent(name)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shares'] }),
  });

  const columns: Column<SmbShare>[] = [
    {
      key: 'name',
      header: t('shares.colName'),
      render: (s) => (
        <span className="flex items-center gap-2">
          <span className="font-medium text-slate-800 dark:text-slate-100">{s.name}</span>
          {!s.managed && (
            <Badge tone="neutral">
              <Lock className="h-3 w-3" /> {t('shares.external')}
            </Badge>
          )}
        </span>
      ),
    },
    {
      key: 'path',
      header: t('shares.colPath'),
      render: (s) => (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{s.path}</span>
      ),
    },
    { key: 'comment', header: t('shares.colComment'), render: (s) => s.comment || '—' },
    {
      key: 'access',
      header: t('shares.colAccess'),
      render: (s) => (
        <div className="flex flex-wrap gap-1">
          <Badge tone={s.readOnly ? 'warning' : 'success'}>
            {s.readOnly ? t('shares.readOnly') : t('shares.readWrite')}
          </Badge>
          {s.guestOk && <Badge tone="info">{t('shares.guestOk')}</Badge>}
        </div>
      ),
    },
    {
      key: 'users',
      header: t('shares.colValidUsers'),
      render: (s) =>
        s.validUsers.length ? (
          <span className="text-xs">{s.validUsers.join(', ')}</span>
        ) : (
          <span className="text-xs text-slate-400">{t('shares.everyone')}</span>
        ),
    },
    {
      key: 'usage',
      header: t('shares.colUsage'),
      render: (s) => <UsageCell share={s} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) =>
        s.managed ? (
          <div className="flex justify-end gap-1">
            <button
              className="btn-ghost h-8 w-8 p-0"
              onClick={() => setEditing(s)}
              title={t('common.edit')}
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              className="btn-ghost h-8 w-8 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
              onClick={() => setToDelete(s)}
              title={t('common.delete')}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400" title={t('shares.externalTitle')}>
            {t('shares.readOnlyLabel')}
          </span>
        ),
    },
  ];

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <button className="btn-primary" onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" /> {t('shares.newSmbShare')}
        </button>
      </div>

      <DataTable
        columns={columns}
        rows={shares}
        rowKey={(s) => s.name}
        emptyMessage={t('shares.noSmbShares')}
      />

      {(creating || editing) && (
        <SmbFormModal
          share={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t('shares.deleteSmbTitle')}
        message={
          <>
            {t('shares.deleteSmbMessagePre')} <strong>{toDelete?.name}</strong>
            {t('shares.deleteSmbMessagePost')}
          </>
        }
        confirmLabel={t('common.delete')}
        busy={delMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await delMut.mutateAsync(toDelete.name);
          setToDelete(null);
        }}
      />
    </div>
  );
}

// Lazily-measured per-share usage. `du -sb` can be slow on big trees, so we cache
// the result for 60s (staleTime) and never spam the endpoint on re-renders.
function UsageCell({ share }: { share: SmbShare }) {
  const { t } = useT();
  const usageQ = useQuery({
    queryKey: ['share-usage', share.name],
    queryFn: () => api.get<ShareUsage>(`/shares/smb/${encodeURIComponent(share.name)}/usage`),
    enabled: !!share.path,
    staleTime: 60_000,
  });

  if (usageQ.isLoading) return <span className="text-xs text-slate-400">{t('shares.measuring')}</span>;
  if (usageQ.isError) return <span className="text-xs text-slate-400">—</span>;

  const used = usageQ.data?.usedBytes ?? 0;
  const quota = share.quotaBytes ?? 0;

  if (!quota) {
    return (
      <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
        {formatBytes(used)}
      </span>
    );
  }

  const pct = (used / quota) * 100;
  const over = used > quota;
  return (
    <div className="w-44 space-y-1">
      <ProgressBar value={pct} autoTone />
      <div className="flex items-center gap-2 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
        <span>
          {formatBytes(used)} / {formatBytes(quota)}
        </span>
        {over && <Badge tone="danger">{t('shares.overLimit')}</Badge>}
      </div>
    </div>
  );
}

function SmbFormModal({ share, onClose }: { share: SmbShare | null; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const isEdit = !!share;
  const [name, setName] = useState(share?.name ?? '');
  const [path, setPath] = useState(share?.path ?? '');
  const [comment, setComment] = useState(share?.comment ?? '');
  const [readOnly, setReadOnly] = useState(share?.readOnly ?? false);
  const [guestOk, setGuestOk] = useState(share?.guestOk ?? false);
  const [recycle, setRecycle] = useState(share?.recycle ?? false);
  const [timeMachine, setTimeMachine] = useState(share?.timeMachine ?? false);
  // Soft quota is stored in bytes but edited in GiB. Empty = no limit.
  const [quotaGiB, setQuotaGiB] = useState(
    share?.quotaBytes ? String(share.quotaBytes / GIB) : '',
  );
  const [validUsers, setValidUsers] = useState<string[]>(share?.validUsers ?? []);
  const [readList, setReadList] = useState<string[]>(share?.readList ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const usersQ = useQuery({ queryKey: ['users'], queryFn: () => api.get<NasUser[]>('/users') });
  const groupsQ = useQuery({ queryKey: ['groups'], queryFn: () => api.get<Group[]>('/groups') });
  const userNames = (usersQ.data ?? []).map((u) => u.name);
  const groupNames = (groupsQ.data ?? []).map((g) => g.name);

  const mut = useMutation({
    mutationFn: (payload: SmbShareInput) =>
      isEdit
        ? api.put<{ share: SmbShare }>(`/shares/smb/${encodeURIComponent(share!.name)}`, payload)
        : api.post<{ share: SmbShare }>('/shares/smb', payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shares'] });
      onClose();
    },
    onError: (e) => setSubmitError(errMsg(e, t('shares.failedToSaveShare'))),
  });

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!NAME_RE.test(name)) next.name = t('shares.shareNameError');
    if (!path.startsWith('/')) next.path = t('shares.pathError');
    if (quotaGiB.trim() && !(Number(quotaGiB) >= 0)) next.quota = t('shares.quotaError');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = () => {
    setSubmitError(null);
    if (!validate()) return;
    const payload: SmbShareInput = {
      name: name.trim(),
      path: path.trim(),
      comment: comment.trim() || undefined,
      readOnly,
      guestOk,
      validUsers,
      readList,
      recycle,
      timeMachine,
      quotaBytes: quotaGiB.trim() ? Math.round(Number(quotaGiB) * GIB) : 0,
    };
    mut.mutate(payload);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? t('shares.editShareTitle', { name: share!.name }) : t('shares.newSmbShare')}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending
              ? t('common.saving')
              : isEdit
                ? t('shares.saveChanges')
                : t('shares.createShare')}
          </button>
        </>
      }
    >
      {submitError && <SubmitError message={submitError} />}

      <FormField label={t('shares.shareName')} required error={errors.name}>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={isEdit}
          placeholder="media"
        />
      </FormField>

      <FormField
        label={t('shares.folderPath')}
        required
        error={errors.path}
        hint={t('shares.folderPathHint')}
      >
        <input
          className="input font-mono"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="/mnt/raid/media"
        />
      </FormField>

      <FormField label={t('shares.comment')}>
        <input
          className="input"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t('shares.commentPlaceholder')}
        />
      </FormField>

      <FormField label={t('shares.softQuota')} error={errors.quota} hint={t('shares.softQuotaHint')}>
        <div className="flex items-center gap-2">
          <input
            className="input"
            type="number"
            min="0"
            step="any"
            value={quotaGiB}
            onChange={(e) => setQuotaGiB(e.target.value)}
            placeholder={t('shares.noLimit')}
          />
          <span className="text-xs text-slate-500 dark:text-slate-400">GiB</span>
        </div>
      </FormField>

      <FormField label={t('shares.validUsers')} hint={t('shares.validUsersHint')}>
        <PrincipalPicker
          users={userNames}
          groups={groupNames}
          value={validUsers}
          onChange={setValidUsers}
        />
      </FormField>

      <FormField label={t('shares.readOnlyUsers')} hint={t('shares.readOnlyUsersHint')}>
        <PrincipalPicker
          users={userNames}
          groups={groupNames}
          value={readList}
          onChange={setReadList}
        />
      </FormField>

      <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
        <Toggle label={t('shares.readOnly')} checked={readOnly} onChange={setReadOnly} />
        <Toggle label={t('shares.allowGuestAccess')} checked={guestOk} onChange={setGuestOk} />
        <Toggle label={t('shares.recycleBin')} checked={recycle} onChange={setRecycle} />
        <Toggle label={t('shares.timeMachine')} checked={timeMachine} onChange={setTimeMachine} />
      </div>
    </Modal>
  );
}

function PrincipalPicker({
  users,
  groups,
  value,
  onChange,
}: {
  users: string[];
  groups: string[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const { t } = useT();
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  // Selected principals not present in the known lists (e.g. from an existing
  // share referencing a user/group we can't currently enumerate).
  const knownIds = [...users, ...groups.map((g) => `@${g}`)];
  const unknown = value.filter((id) => !knownIds.includes(id));

  const chip = (id: string, label: string) => {
    const active = value.includes(id);
    return (
      <button
        type="button"
        key={id}
        onClick={() => toggle(id)}
        className={cx(
          'rounded-md px-2 py-1 text-left text-xs transition-colors',
          active
            ? 'bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-400'
            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
        )}
      >
        {label}
      </button>
    );
  };

  return (
    <div className="max-h-40 space-y-3 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-700">
      <div>
        <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
          {t('shares.users')}
        </p>
        {users.length === 0 ? (
          <p className="text-xs text-slate-400">{t('shares.noUsers')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
            {users.map((u) => chip(u, u))}
          </div>
        )}
      </div>

      <div>
        <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
          {t('shares.groups')}
        </p>
        {groups.length === 0 ? (
          <p className="text-xs text-slate-400">{t('shares.noGroups')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
            {groups.map((g) => chip(`@${g}`, `@${g}`))}
          </div>
        )}
      </div>

      {unknown.length > 0 && (
        <div>
          <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
            {t('shares.other')}
          </p>
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
            {unknown.map((id) => chip(id, id))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------- NFS ---------------------------------- */

function NfsSection({ exports }: { exports: NfsExport[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<NfsExport | null>(null);

  const delMut = useMutation({
    mutationFn: (path: string) => api.del<void>(`/shares/nfs?path=${encodeURIComponent(path)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['shares'] }),
  });

  const columns: Column<NfsExport>[] = [
    {
      key: 'path',
      header: t('shares.colExportPath'),
      render: (e) => (
        <span className="font-mono text-xs text-slate-700 dark:text-slate-200">{e.path}</span>
      ),
    },
    {
      key: 'clients',
      header: t('shares.colClients'),
      render: (e) =>
        e.clients.length ? (
          <div className="flex flex-col gap-1">
            {e.clients.map((c, i) => (
              <span key={i} className="text-xs">
                <span className="font-medium">{c.host}</span>
                {c.options && (
                  <span className="ml-1 text-slate-400">({c.options})</span>
                )}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-xs text-slate-400">{t('shares.clientsNone')}</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (e) => (
        <button
          className="btn-ghost h-8 w-8 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
          onClick={() => setToDelete(e)}
          title={t('common.delete')}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      ),
    },
  ];

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <button className="btn-primary" onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" /> {t('shares.newNfsExport')}
        </button>
      </div>

      <DataTable
        columns={columns}
        rows={exports}
        rowKey={(e) => e.path}
        emptyMessage={t('shares.noNfsExports')}
      />

      {creating && <NfsFormModal onClose={() => setCreating(false)} />}

      <ConfirmDialog
        open={!!toDelete}
        title={t('shares.deleteNfsTitle')}
        message={
          <>
            {t('shares.deleteNfsMessagePre')} <strong>{toDelete?.path}</strong>
            {t('shares.deleteNfsMessagePost')}
          </>
        }
        confirmLabel={t('common.delete')}
        busy={delMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await delMut.mutateAsync(toDelete.path);
          setToDelete(null);
        }}
      />
    </div>
  );
}

interface ClientRow {
  host: string;
  options: string;
}

function NfsFormModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [path, setPath] = useState('');
  const [clients, setClients] = useState<ClientRow[]>([{ host: '*', options: 'rw,sync,no_subtree_check' }]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (payload: NfsExportInput) => api.post<{ export: NfsExport }>('/shares/nfs', payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['shares'] });
      onClose();
    },
    onError: (e) => setSubmitError(errMsg(e, t('shares.failedToSaveExport'))),
  });

  const updateClient = (i: number, patch: Partial<ClientRow>) =>
    setClients((prev) => prev.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!path.startsWith('/')) next.path = t('shares.exportPathError');
    if (clients.every((c) => !c.host.trim())) next.clients = t('shares.clientsError');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = () => {
    setSubmitError(null);
    if (!validate()) return;
    mut.mutate({
      path: path.trim(),
      clients: clients
        .filter((c) => c.host.trim())
        .map((c) => ({ host: c.host.trim(), options: c.options.trim() || undefined })),
    });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('shares.newNfsExport')}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? t('common.saving') : t('shares.createExport')}
          </button>
        </>
      }
    >
      {submitError && <SubmitError message={submitError} />}

      <FormField label={t('shares.exportPath')} required error={errors.path}>
        <input
          className="input font-mono"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="/mnt/raid/backups"
        />
      </FormField>

      <FormField label={t('shares.clients')} required error={errors.clients} hint={t('shares.clientsHint')}>
        <div className="space-y-2">
          {clients.map((c, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input"
                value={c.host}
                onChange={(e) => updateClient(i, { host: e.target.value })}
                placeholder="192.168.1.0/24 or *"
              />
              <input
                className="input font-mono"
                value={c.options}
                onChange={(e) => updateClient(i, { options: e.target.value })}
                placeholder="rw,sync,no_subtree_check"
              />
              <button
                type="button"
                className="btn-ghost h-9 w-9 shrink-0 p-0 text-red-500"
                onClick={() => setClients((prev) => prev.filter((_, idx) => idx !== i))}
                disabled={clients.length === 1}
                title={t('shares.removeClient')}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setClients((prev) => [...prev, { host: '', options: 'rw,sync,no_subtree_check' }])}
          >
            <Plus className="h-4 w-4" /> {t('shares.addClient')}
          </button>
        </div>
      </FormField>
    </Modal>
  );
}

/* ------------------------------ shared bits ------------------------------ */

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors',
          checked ? 'bg-accent-600' : 'bg-slate-300 dark:bg-slate-700',
        )}
      >
        <span
          className={cx(
            'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
            checked ? 'translate-x-6' : 'translate-x-1',
          )}
        />
      </button>
      {label}
    </label>
  );
}
