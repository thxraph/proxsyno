import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Network, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { pve, errMsg } from '../../api/client';
import { useT } from '../../lib/i18n';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { FormField } from '../../components/FormField';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import { bool, str, type PveObj } from './util';

// The interface types we let users create here. Proxmox supports more
// (OVS*, etc.) — TODO: extend once the common cases are validated.
const CREATABLE_TYPES = ['bridge', 'bond', 'vlan', 'eth'] as const;
type IfaceType = (typeof CREATABLE_TYPES)[number];

const TYPE_TONE: Record<string, Parameters<typeof Badge>[0]['tone']> = {
  bridge: 'accent',
  bond: 'info',
  vlan: 'warning',
  eth: 'neutral',
};

export function NetworkTab({ node }: { node: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['node', 'network', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/network`),
  });

  const [editing, setEditing] = useState<PveObj | null>(null);
  const [creating, setCreating] = useState(false);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);
  const [confirmRevert, setConfirmRevert] = useState(false);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['node', 'network', node] });

  // PUT with no iface reloads (applies) pending network config.
  const applyMut = useMutation({
    mutationFn: () => pve.put(`/pve/nodes/${node}/network`),
    onSettled: invalidate,
  });
  // DELETE with no iface reverts pending changes.
  const revertMut = useMutation({
    mutationFn: () => pve.del(`/pve/nodes/${node}/network`),
    onSettled: invalidate,
  });
  const delMut = useMutation({
    mutationFn: (iface: string) => pve.del(`/pve/nodes/${node}/network/${iface}`),
    onSettled: invalidate,
  });

  const columns: Column<PveObj>[] = [
    {
      key: 'iface',
      header: t('node.colInterface'),
      render: (i) => (
        <span className="flex items-center gap-2 font-mono text-xs text-zinc-200">
          <Network className="h-3.5 w-3.5 text-zinc-500" aria-hidden /> {str(i, 'iface')}
        </span>
      ),
    },
    { key: 'type', header: t('node.colType'), render: (i) => <Badge tone={TYPE_TONE[str(i, 'type')] ?? 'neutral'}>{str(i, 'type')}</Badge> },
    {
      key: 'active',
      header: t('node.colActive'),
      render: (i) => <Badge tone={bool(i, 'active') ? 'success' : 'neutral'}>{bool(i, 'active') ? 'up' : 'down'}</Badge>,
    },
    {
      key: 'autostart',
      header: t('node.colAutostart'),
      render: (i) => (bool(i, 'autostart') ? <Badge tone="success">{t('common.yes')}</Badge> : <span className="text-xs text-zinc-500">{t('common.no')}</span>),
    },
    { key: 'cidr', header: t('node.colAddress'), render: (i) => <span className="font-mono text-xs text-zinc-300">{str(i, 'cidr') || str(i, 'address') || '—'}</span> },
    { key: 'gateway', header: t('node.colGateway'), render: (i) => <span className="font-mono text-xs text-zinc-400">{str(i, 'gateway') || '—'}</span> },
    {
      key: 'ports',
      header: t('node.colPorts'),
      render: (i) => <span className="font-mono text-xs text-zinc-400">{str(i, 'bridge_ports') || str(i, 'bond_slaves') || str(i, 'slaves') || '—'}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (i) => (
        <div className="flex justify-end gap-1">
          <button className="btn-ghost h-8 w-8 p-0" title={t('common.edit')} onClick={() => setEditing(i)}>
            <Pencil className="h-4 w-4" aria-hidden />
          </button>
          <button
            className="btn-ghost h-8 w-8 p-0 text-rose-400 hover:bg-rose-500/10"
            title={t('common.delete')}
            onClick={() => setToDelete(str(i, 'iface'))}
          >
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Network className="h-4 w-4 text-zinc-400" aria-hidden /> {t('node.networkInterfaces')}
        </h3>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => setConfirmRevert(true)} disabled={revertMut.isPending}>
            <RotateCcw className="h-4 w-4" aria-hidden /> {t('node.revert')}
          </button>
          <button className="btn-secondary" onClick={() => setConfirmApply(true)} disabled={applyMut.isPending}>
            <Check className="h-4 w-4" aria-hidden /> {t('node.applyConfiguration')}
          </button>
          <button className="btn-primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden /> {t('common.create')}
          </button>
        </div>
      </div>

      <p className="mb-3 text-xs text-zinc-500">
        {t('node.stagedNotePre')} <span className="text-zinc-300">{t('node.applyConfiguration')}</span>{' '}
        {t('node.stagedNoteMid')} <span className="text-zinc-300">{t('node.revert')}</span>{' '}
        {t('node.stagedNotePost')}
      </p>

      {q.isLoading ? (
        <LoadingState label={t('node.readingNetwork')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable columns={columns} rows={q.data ?? []} rowKey={(i) => str(i, 'iface')} emptyMessage={t('node.noInterfaces')} />
      )}

      {(creating || editing) && (
        <IfaceFormModal
          node={node}
          iface={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={invalidate}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t('node.deleteInterfaceTitle')}
        message={
          <>
            {t('node.deleteInterfaceTitle')} <strong>{toDelete}</strong>{t('node.deleteInterfaceSuffix')}
          </>
        }
        confirmLabel={t('common.delete')}
        busy={delMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await delMut.mutateAsync(toDelete);
          setToDelete(null);
        }}
      />

      <ConfirmDialog
        open={confirmApply}
        destructive={false}
        title={t('node.applyConfigTitle')}
        message={t('node.applyConfigMessage')}
        confirmLabel={t('node.applyConfirm')}
        busy={applyMut.isPending}
        onCancel={() => setConfirmApply(false)}
        onConfirm={async () => {
          await applyMut.mutateAsync();
          setConfirmApply(false);
        }}
      />

      <ConfirmDialog
        open={confirmRevert}
        title={t('node.revertTitle')}
        message={t('node.revertMessage')}
        confirmLabel={t('node.revert')}
        busy={revertMut.isPending}
        onCancel={() => setConfirmRevert(false)}
        onConfirm={async () => {
          await revertMut.mutateAsync();
          setConfirmRevert(false);
        }}
      />
    </div>
  );
}

function IfaceFormModal({
  node,
  iface,
  onClose,
  onSaved,
}: {
  node: string;
  iface: PveObj | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const isEdit = !!iface;
  const [name, setName] = useState(str(iface ?? undefined, 'iface'));
  const [type, setType] = useState<IfaceType>(((iface && str(iface, 'type')) || 'bridge') as IfaceType);
  const [ports, setPorts] = useState(str(iface ?? undefined, 'bridge_ports') || str(iface ?? undefined, 'bond_slaves'));
  const [address, setAddress] = useState(str(iface ?? undefined, 'address'));
  const [netmask, setNetmask] = useState(str(iface ?? undefined, 'netmask'));
  const [gateway, setGateway] = useState(str(iface ?? undefined, 'gateway'));
  const [vlanTag, setVlanTag] = useState(str(iface ?? undefined, 'vlan-id'));
  const [autostart, setAutostart] = useState(iface ? bool(iface, 'autostart') : true);
  const [error, setError] = useState<string | null>(null);

  const mut = useMutation({
    mutationFn: () => {
      const params: Record<string, unknown> = {
        type,
        autostart: autostart ? 1 : 0,
      };
      if (address) {
        params.address = address;
        if (netmask) params.netmask = netmask;
        if (gateway) params.gateway = gateway;
      }
      if (type === 'bridge' && ports) params.bridge_ports = ports;
      if (type === 'bond' && ports) params.bond_slaves = ports;
      if (type === 'vlan' && vlanTag) params['vlan-id'] = Number(vlanTag);

      if (isEdit) {
        return pve.put(`/pve/nodes/${node}/network/${name}`, params);
      }
      return pve.post(`/pve/nodes/${node}/network`, { iface: name, ...params });
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (e) => setError(errMsg(e, t('node.failSaveInterface'))),
  });

  const submit = () => {
    setError(null);
    if (!name.trim()) {
      setError(t('node.interfaceNameRequired'));
      return;
    }
    mut.mutate();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? t('node.editInterfaceTitle', { name }) : t('node.createInterface')}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button className="btn-primary" onClick={submit} disabled={mut.isPending}>
            {mut.isPending ? t('common.saving') : isEdit ? t('node.saveChanges') : t('common.create')}
          </button>
        </>
      }
    >
      {error && <div className="mb-4 rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-400">{error}</div>}

      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <FormField label={t('node.interfaceName')} hint={isEdit ? undefined : t('node.interfaceNameHint')}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={isEdit} placeholder="vmbr1" />
        </FormField>
        <FormField label={t('node.colType')}>
          <select className="input" value={type} onChange={(e) => setType(e.target.value as IfaceType)} disabled={isEdit}>
            {CREATABLE_TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {ty}
              </option>
            ))}
          </select>
        </FormField>
      </div>

      {type === 'bridge' && (
        <FormField label={t('node.bridgePorts')} hint={t('node.bridgePortsHint')}>
          <input className="input" value={ports} onChange={(e) => setPorts(e.target.value)} placeholder="eth0" />
        </FormField>
      )}
      {type === 'bond' && (
        <FormField label={t('node.bondSlaves')} hint={t('node.bondSlavesHint')}>
          <input className="input" value={ports} onChange={(e) => setPorts(e.target.value)} placeholder="eth0 eth1" />
        </FormField>
      )}
      {type === 'vlan' && (
        <FormField label={t('node.vlanTag')}>
          <input className="input" type="number" value={vlanTag} onChange={(e) => setVlanTag(e.target.value)} placeholder="100" />
        </FormField>
      )}

      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <FormField label={t('node.addressIpv4')}>
          <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="192.168.1.2" />
        </FormField>
        <FormField label={t('node.netmask')}>
          <input className="input" value={netmask} onChange={(e) => setNetmask(e.target.value)} placeholder="255.255.255.0" />
        </FormField>
      </div>

      <FormField label={t('node.gateway')}>
        <input className="input" value={gateway} onChange={(e) => setGateway(e.target.value)} placeholder="192.168.1.1" />
      </FormField>

      <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
        <input type="checkbox" checked={autostart} onChange={(e) => setAutostart(e.target.checked)} className="h-4 w-4 accent-orange-500" />
        {t('node.startOnBoot')}
      </label>
    </Modal>
  );
}
