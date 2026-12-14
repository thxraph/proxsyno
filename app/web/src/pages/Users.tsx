import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, UserCog, Users as UsersIcon } from 'lucide-react';
import { api, errMsg } from '../api/client';
import type { Group, NasUser, UserCreateInput, UserUpdateInput } from '../lib/types';
import { cx } from '../lib/format';
import { useT } from '../lib/i18n';
import { NAME_RE } from '../lib/validate';
import { PageHeader } from '../components/PageHeader';
import { SubmitError } from '../components/SubmitError';
import { DataTable, type Column } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import { FormField } from '../components/FormField';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../components/states';
import { Toggle } from './Shares';

export function Users() {
  const { t } = useT();
  const qc = useQueryClient();
  const usersQ = useQuery({
    queryKey: ['users'],
    queryFn: () => api.get<NasUser[]>('/users'),
  });
  const groupsQ = useQuery({
    queryKey: ['groups'],
    queryFn: () => api.get<Group[]>('/groups'),
  });

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<NasUser | null>(null);
  const [toDelete, setToDelete] = useState<NasUser | null>(null);
  const [deleteHome, setDeleteHome] = useState(false);

  const delMut = useMutation({
    mutationFn: ({ name, home }: { name: string; home: boolean }) =>
      api.del<void>(`/users/${encodeURIComponent(name)}?deleteHome=${home}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }),
  });

  const columns: Column<NasUser>[] = [
    {
      key: 'name',
      header: t('users.colUser'),
      render: (u) => (
        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
          <UserCog className="h-4 w-4 text-slate-400" />
          {u.name}
        </span>
      ),
    },
    { key: 'uid', header: 'UID', align: 'right', render: (u) => <span className="tabular-nums">{u.uid}</span> },
    {
      key: 'groups',
      header: t('users.colGroups'),
      render: (u) =>
        u.groups.length ? (
          <div className="flex flex-wrap gap-1">
            {u.groups.map((g) => (
              <Badge key={g} tone="neutral">
                {g}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
    {
      key: 'samba',
      header: 'SMB',
      render: (u) =>
        u.hasSamba ? (
          <Badge tone="success">{t('common.enabled')}</Badge>
        ) : (
          <Badge tone="neutral">{t('users.off')}</Badge>
        ),
    },
    {
      key: 'home',
      header: t('users.colHome'),
      render: (u) => (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{u.home}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (u) => (
        <div className="flex justify-end gap-1">
          <button className="btn-ghost h-8 w-8 p-0" onClick={() => setEditing(u)} title={t('common.edit')}>
            <Pencil className="h-4 w-4" />
          </button>
          <button
            className="btn-ghost h-8 w-8 p-0 text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"
            onClick={() => {
              setDeleteHome(false);
              setToDelete(u);
            }}
            title={t('common.delete')}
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
        title={t('users.title')}
        description={t('users.description')}
        actions={
          <button className="btn-primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" /> {t('users.newUser')}
          </button>
        }
      />

      {usersQ.isLoading ? (
        <LoadingState label={t('users.loading')} />
      ) : usersQ.isError ? (
        <ErrorState error={usersQ.error} onRetry={() => usersQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={usersQ.data ?? []}
          rowKey={(u) => u.name}
          emptyMessage={t('users.empty')}
        />
      )}

      {(creating || editing) && (
        <UserFormModal
          user={editing}
          groups={groupsQ.data ?? []}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t('users.deleteTitle')}
        message={
          <div className="space-y-3">
            <p>
              {t('users.deleteMsg').split('{name}')[0]}
              <strong>{toDelete?.name}</strong>
              {t('users.deleteMsg').split('{name}')[1]}
            </p>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={deleteHome}
                onChange={(e) => setDeleteHome(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-accent-600 focus:ring-accent-500"
              />
              {t('users.alsoDeleteHome')}
            </label>
          </div>
        }
        confirmLabel={t('common.delete')}
        busy={delMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await delMut.mutateAsync({ name: toDelete.name, home: deleteHome });
          setToDelete(null);
        }}
      />
    </div>
  );
}

function UserFormModal({
  user,
  groups,
  onClose,
}: {
  user: NasUser | null;
  groups: Group[];
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const isEdit = !!user;
  const [name, setName] = useState(user?.name ?? '');
  const [password, setPassword] = useState('');
  const [selectedGroups, setSelectedGroups] = useState<string[]>(user?.groups ?? []);
  const [sambaEnabled, setSambaEnabled] = useState(user?.hasSamba ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (payload: UserCreateInput | UserUpdateInput) =>
      isEdit
        ? api.put<void>(`/users/${encodeURIComponent(user!.name)}`, payload)
        : api.post<void>('/users', payload as UserCreateInput),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      onClose();
    },
    onError: (e) => setSubmitError(errMsg(e, t('users.errSave'))),
  });

  const toggleGroup = (g: string) =>
    setSelectedGroups((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!isEdit && !NAME_RE.test(name)) next.name = t('users.errName');
    if (!isEdit && password.length < 1) next.password = t('users.errPassword');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const onSubmit = () => {
    setSubmitError(null);
    if (!validate()) return;
    if (isEdit) {
      const payload: UserUpdateInput = { groups: selectedGroups };
      // Only send the Samba flag when it changes (enabling needs a password).
      if (sambaEnabled !== user!.hasSamba) payload.sambaEnabled = sambaEnabled;
      if (password) payload.password = password;
      mut.mutate(payload);
    } else {
      const payload: UserCreateInput = {
        name: name.trim(),
        password,
        groups: selectedGroups,
        sambaEnabled,
      };
      mut.mutate(payload);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? t('users.editTitle', { name: user!.name }) : t('users.newUser')}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? t('common.saving') : isEdit ? t('users.saveChanges') : t('users.createUser')}
          </button>
        </>
      }
    >
      {submitError && <SubmitError message={submitError} />}

      <FormField label={t('users.username')} required={!isEdit} error={errors.name}>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={isEdit}
          placeholder="alice"
        />
      </FormField>

      <FormField
        label={isEdit ? t('users.newPassword') : t('users.password')}
        required={!isEdit}
        error={errors.password}
        hint={isEdit ? t('users.passwordHint') : undefined}
      >
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          placeholder="••••••••"
        />
      </FormField>

      <FormField label={t('users.groups')} hint={t('users.groupsHint')}>
        {groups.length === 0 ? (
          <p className="text-sm text-slate-400">{t('users.noGroups')}</p>
        ) : (
          <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 p-2 dark:border-slate-700">
            <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
              {groups.map((g) => {
                const active = selectedGroups.includes(g.name);
                return (
                  <button
                    type="button"
                    key={g.name}
                    onClick={() => toggleGroup(g.name)}
                    className={cx(
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                      active
                        ? 'bg-accent-50 text-accent-700 dark:bg-accent-500/10 dark:text-accent-400'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800',
                    )}
                  >
                    <span
                      className={cx(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                        active
                          ? 'border-accent-500 bg-accent-500 text-white'
                          : 'border-slate-300 dark:border-slate-600',
                      )}
                    >
                      {active && <UsersIcon className="h-2.5 w-2.5" />}
                    </span>
                    <span className="truncate">{g.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </FormField>

      <div className="mt-2">
        <Toggle label={t('users.enableSmb')} checked={sambaEnabled} onChange={setSambaEnabled} />
      </div>
    </Modal>
  );
}
