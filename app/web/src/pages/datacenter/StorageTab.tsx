import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database, Pencil, Plus, Trash2 } from 'lucide-react';
import { pve } from '../../api/client';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { FormField } from '../../components/FormField';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useT } from '../../lib/i18n';
import {
  Banner,
  IconBtn,
  TabHeader,
  Toggle,
  bool01,
  errMsg,
  str,
  type PveRow,
} from './util';

const STORAGE_TYPES = ['dir', 'lvm', 'lvmthin', 'zfspool', 'nfs', 'cifs'] as const;
type StorageType = (typeof STORAGE_TYPES)[number];

interface StorageField {
  key: string;
  labelKey: string;
  placeholder?: string;
  required?: boolean;
  // create-only fields can't be changed by PUT in Proxmox.
  createOnly?: boolean;
  password?: boolean;
}

const TYPE_FIELDS: Record<StorageType, StorageField[]> = {
  dir: [{ key: 'path', labelKey: 'sfDirectoryPath', placeholder: '/mnt/data', required: true, createOnly: true }],
  lvm: [{ key: 'vgname', labelKey: 'sfVolumeGroup', required: true, createOnly: true }],
  lvmthin: [
    { key: 'vgname', labelKey: 'sfVolumeGroup', required: true, createOnly: true },
    { key: 'thinpool', labelKey: 'sfThinPool', required: true, createOnly: true },
  ],
  zfspool: [{ key: 'pool', labelKey: 'sfZfsPool', placeholder: 'tank/data', required: true, createOnly: true }],
  nfs: [
    { key: 'server', labelKey: 'server', placeholder: '10.0.0.1', required: true },
    { key: 'export', labelKey: 'sfExportPath', placeholder: '/export/share', required: true, createOnly: true },
  ],
  cifs: [
    { key: 'server', labelKey: 'server', placeholder: '10.0.0.1', required: true },
    { key: 'share', labelKey: 'sfShare', required: true, createOnly: true },
    { key: 'username', labelKey: 'username' },
    { key: 'password', labelKey: 'password', password: true },
  ],
};

function normType(t: string): StorageType {
  return (STORAGE_TYPES as readonly string[]).includes(t) ? (t as StorageType) : 'dir';
}

const ALL_CONTENT = ['images', 'rootdir', 'vztmpl', 'iso', 'backup', 'snippets'];
const BLOCK_CONTENT = ['images', 'rootdir'];
function contentFor(type: StorageType): string[] {
  return type === 'lvm' || type === 'lvmthin' || type === 'zfspool' ? BLOCK_CONTENT : ALL_CONTENT;
}

export function StorageTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['dc', 'storage'],
    queryFn: () => pve.get<PveRow[]>('/pve/storage'),
  });

  const [editing, setEditing] = useState<PveRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<PveRow | null>(null);

  const delMut = useMutation({
    mutationFn: (id: string) => pve.del(`/pve/storage/${encodeURIComponent(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['dc', 'storage'] }),
  });

  const columns: Column<PveRow>[] = [
    {
      key: 'storage',
      header: t('datacenter.id'),
      render: (s) => (
        <span className="flex items-center gap-2 font-medium text-zinc-100">
          <Database className="h-4 w-4 text-zinc-500" aria-hidden />
          {str(s.storage)}
        </span>
      ),
    },
    { key: 'type', header: t('datacenter.type'), render: (s) => <Badge tone="info">{str(s.type)}</Badge> },
    {
      key: 'content',
      header: t('datacenter.content'),
      render: (s) => (
        <div className="flex flex-wrap gap-1">
          {str(s.content)
            .split(',')
            .filter(Boolean)
            .map((c) => (
              <Badge key={c} tone="neutral">
                {c}
              </Badge>
            ))}
        </div>
      ),
    },
    {
      key: 'nodes',
      header: t('datacenter.nodes'),
      render: (s) => <span className="text-xs text-zinc-400">{str(s.nodes) || t('datacenter.allNodes')}</span>,
    },
    {
      key: 'enabled',
      header: t('common.enabled'),
      render: (s) =>
        bool01(s.disable) ? (
          <Badge tone="neutral">{t('common.disabled')}</Badge>
        ) : (
          <Badge tone="success">{t('common.enabled')}</Badge>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) => (
        <div className="flex justify-end gap-1">
          <IconBtn title={t('common.edit')} icon={Pencil} onClick={() => setEditing(s)} />
          <IconBtn title={t('common.delete')} icon={Trash2} danger onClick={() => setToDelete(s)} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <TabHeader
        title={t('datacenter.tabStorage')}
        icon={Database}
        actions={
          <button className="btn-primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden /> {t('datacenter.addStorage')}
          </button>
        }
      />

      {q.isPending ? (
        <DataTable columns={columns} rows={[]} rowKey={() => ''} emptyMessage={t('common.loading')} />
      ) : q.isError ? (
        <Banner tone="error">{errMsg(q.error)}</Banner>
      ) : (
        <DataTable
          columns={columns}
          rows={q.data ?? []}
          rowKey={(s) => str(s.storage)}
          emptyMessage={t('datacenter.noStorages')}
        />
      )}

      {(creating || editing) && (
        <StorageFormModal
          existing={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t('datacenter.deleteStorageTitle')}
        message={
          <>
            {t('datacenter.deleteStorageMsgPre')}
            <strong>{str(toDelete?.storage)}</strong>
            {t('datacenter.deleteStorageMsgPost')}
          </>
        }
        confirmLabel={t('common.delete')}
        busy={delMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await delMut.mutateAsync(str(toDelete.storage));
          setToDelete(null);
        }}
      />
    </div>
  );
}

function StorageFormModal({ existing, onClose }: { existing: PveRow | null; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const isEdit = !!existing;

  const [id, setId] = useState(str(existing?.storage));
  const [type, setType] = useState<StorageType>(normType(str(existing?.type)));
  const [content, setContent] = useState<string[]>(
    str(existing?.content).split(',').filter(Boolean),
  );
  const [nodes, setNodes] = useState(str(existing?.nodes));
  const [enabled, setEnabled] = useState(!bool01(existing?.disable));
  const [fields, setFields] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of TYPE_FIELDS[normType(str(existing?.type))]) {
      init[f.key] = str(existing?.[f.key]);
    }
    return init;
  });
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      isEdit
        ? pve.put(`/pve/storage/${encodeURIComponent(id)}`, payload)
        : pve.post('/pve/storage', payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dc', 'storage'] });
      onClose();
    },
    onError: (e) => setError(errMsg(e, t('datacenter.failedSaveStorage'))),
  });

  const onTypeChange = (t: StorageType) => {
    setType(t);
    setContent((prev) => prev.filter((c) => contentFor(t).includes(c)));
    const init: Record<string, string> = {};
    for (const f of TYPE_FIELDS[t]) init[f.key] = '';
    setFields(init);
  };

  const toggleContent = (c: string) =>
    setContent((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  const onSubmit = () => {
    setError(null);
    if (!isEdit && !id.trim()) return setError(t('datacenter.storageIdRequired'));
    for (const f of TYPE_FIELDS[type]) {
      if (f.required && !isEdit && !fields[f.key]?.trim()) {
        return setError(t('datacenter.fieldRequired', { field: t(`datacenter.${f.labelKey}`) }));
      }
    }
    const payload: Record<string, unknown> = {
      content: content.join(','),
      disable: enabled ? 0 : 1,
    };
    if (nodes.trim()) payload.nodes = nodes.trim();
    if (!isEdit) {
      payload.storage = id.trim();
      payload.type = type;
    }
    for (const f of TYPE_FIELDS[type]) {
      // create-only fields are immutable on edit; password only sent when set.
      if (isEdit && f.createOnly) continue;
      const val = fields[f.key]?.trim();
      if (val) payload[f.key] = val;
    }
    mut.mutate(payload);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={isEdit ? t('datacenter.editStorageTitle', { id }) : t('datacenter.addStorage')}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={onSubmit} disabled={mut.isPending}>
            {mut.isPending ? t('common.saving') : isEdit ? t('datacenter.saveChanges') : t('common.create')}
          </button>
        </>
      }
    >
      {error && <Banner tone="error">{error}</Banner>}

      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <FormField label={t('datacenter.storageIdLabel')} required={!isEdit}>
          <input
            className="input"
            value={id}
            onChange={(e) => setId(e.target.value)}
            disabled={isEdit}
            placeholder="local-data"
          />
        </FormField>
        <FormField label={t('datacenter.type')} required>
          <select
            className="input"
            value={type}
            disabled={isEdit}
            onChange={(e) => onTypeChange(e.target.value as StorageType)}
          >
            {STORAGE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </FormField>
      </div>

      {TYPE_FIELDS[type].map((f) => (
        <FormField
          key={f.key}
          label={t(`datacenter.${f.labelKey}`)}
          required={f.required && !isEdit}
          hint={isEdit && f.createOnly ? t('datacenter.cannotChangeAfterCreation') : undefined}
        >
          <input
            className="input"
            type={f.password ? 'password' : 'text'}
            value={fields[f.key] ?? ''}
            disabled={isEdit && f.createOnly}
            placeholder={f.placeholder}
            onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
          />
        </FormField>
      ))}

      <FormField label={t('datacenter.content')} hint={t('datacenter.contentHint')}>
        <div className="flex flex-wrap gap-2">
          {contentFor(type).map((c) => {
            const active = content.includes(c);
            return (
              <button
                key={c}
                type="button"
                onClick={() => toggleContent(c)}
                className={
                  active
                    ? 'rounded-lg bg-accent-500/15 px-2.5 py-1 text-xs font-medium text-accent-400 ring-1 ring-inset ring-accent-500/30'
                    : 'rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-400 ring-1 ring-inset ring-zinc-700'
                }
              >
                {c}
              </button>
            );
          })}
        </div>
      </FormField>

      <FormField label={t('datacenter.nodes')} hint={t('datacenter.nodesHint')}>
        <input
          className="input"
          value={nodes}
          onChange={(e) => setNodes(e.target.value)}
          placeholder="pve, pve2"
        />
      </FormField>

      <Toggle label={t('common.enabled')} checked={enabled} onChange={setEnabled} />
    </Modal>
  );
}
