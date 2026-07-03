import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Database, HardDrive, Layers, ShieldCheck } from 'lucide-react';
import { pve } from '../../api/client';
import { formatBytes } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { ErrorState, LoadingState } from '../../components/states';
import { asArray, bool, num, str, type PveObj } from './util';

function healthTone(h: string): 'success' | 'danger' | 'neutral' {
  if (!h || h === 'UNKNOWN') return 'neutral';
  return /pass|ok/i.test(h) ? 'success' : 'danger';
}

export function DisksTab({ node }: { node: string }) {
  const { t } = useT();
  const [smartDisk, setSmartDisk] = useState<string | null>(null);

  const disksQ = useQuery({
    queryKey: ['node', 'disks', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/disks/list`),
  });
  const lvmQ = useQuery({
    queryKey: ['node', 'disks-lvm', node],
    queryFn: () => pve.get<PveObj>(`/pve/nodes/${node}/disks/lvm`),
  });
  const lvmthinQ = useQuery({
    queryKey: ['node', 'disks-lvmthin', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/disks/lvmthin`),
  });
  const zfsQ = useQuery({
    queryKey: ['node', 'disks-zfs', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/disks/zfs`),
  });
  const dirQ = useQuery({
    queryKey: ['node', 'disks-dir', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/disks/directory`),
  });

  const diskColumns: Column<PveObj>[] = [
    {
      key: 'dev',
      header: t('node.colDevice'),
      render: (d) => (
        <span className="flex items-center gap-2 font-mono text-xs text-zinc-200">
          <HardDrive className="h-3.5 w-3.5 text-zinc-500" aria-hidden /> {str(d, 'devpath')}
        </span>
      ),
    },
    { key: 'type', header: t('node.colType'), render: (d) => <Badge tone="neutral">{str(d, 'type') || '—'}</Badge> },
    { key: 'model', header: t('node.colModel'), render: (d) => <span className="text-xs text-zinc-300">{str(d, 'model') || '—'}</span> },
    {
      key: 'size',
      header: t('node.colSize'),
      align: 'right',
      render: (d) => <span className="tabular-nums text-xs">{formatBytes(num(d, 'size'))}</span>,
    },
    { key: 'serial', header: t('node.colSerial'), render: (d) => <span className="font-mono text-xs text-zinc-500">{str(d, 'serial') || '—'}</span> },
    {
      key: 'health',
      header: t('node.colHealth'),
      render: (d) => {
        const h = str(d, 'health');
        return <Badge tone={healthTone(h)}>{h || 'N/A'}</Badge>;
      },
    },
    {
      key: 'smart',
      header: '',
      align: 'right',
      render: (d) => (
        <button
          type="button"
          className="btn-ghost h-8 px-2 text-xs"
          onClick={() => setSmartDisk(str(d, 'devpath'))}
          disabled={!str(d, 'devpath')}
        >
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> SMART
        </button>
      ),
    },
  ];

  // lvm endpoint returns a volume-group tree: { children: [{ name, size, free, ... }] }.
  const vgs = asArray(lvmQ.data?.children);

  return (
    <div className="flex flex-col gap-px">
      <Section title={t('node.physicalDisks')} icon={HardDrive}>
        {disksQ.isLoading ? (
          <LoadingState label={t('node.readingDisks')} />
        ) : disksQ.isError ? (
          <ErrorState error={disksQ.error} onRetry={() => disksQ.refetch()} />
        ) : (
          <DataTable columns={diskColumns} rows={disksQ.data ?? []} rowKey={(d) => str(d, 'devpath')} emptyMessage={t('node.noDisks')} />
        )}
      </Section>

      <Section title={t('node.lvmVolumeGroups')} icon={Layers}>
        {lvmQ.isLoading ? (
          <LoadingState label={t('node.readingLvm')} />
        ) : lvmQ.isError ? (
          <ErrorState error={lvmQ.error} onRetry={() => lvmQ.refetch()} />
        ) : (
          <DataTable
            columns={[
              { key: 'name', header: 'VG', render: (g) => <span className="font-mono text-xs text-zinc-200">{str(g, 'name')}</span> },
              { key: 'size', header: t('node.colSize'), align: 'right', render: (g) => <span className="tabular-nums text-xs">{formatBytes(num(g, 'size'))}</span> },
              { key: 'free', header: t('node.colFree'), align: 'right', render: (g) => <span className="tabular-nums text-xs">{formatBytes(num(g, 'free'))}</span> },
            ]}
            rows={vgs}
            rowKey={(g) => str(g, 'name')}
            emptyMessage={t('node.noLvm')}
          />
        )}
      </Section>

      <Section title={t('node.lvmThinPools')} icon={Layers}>
        {lvmthinQ.isLoading ? (
          <LoadingState label={t('node.readingLvmThin')} />
        ) : lvmthinQ.isError ? (
          <ErrorState error={lvmthinQ.error} onRetry={() => lvmthinQ.refetch()} />
        ) : (
          <DataTable
            columns={[
              { key: 'lv', header: 'Pool', render: (p) => <span className="font-mono text-xs text-zinc-200">{str(p, 'lv')}</span> },
              { key: 'vg', header: 'VG', render: (p) => <span className="font-mono text-xs text-zinc-400">{str(p, 'vg')}</span> },
              { key: 'size', header: t('node.colSize'), align: 'right', render: (p) => <span className="tabular-nums text-xs">{formatBytes(num(p, 'lv_size'))}</span> },
              { key: 'used', header: t('node.colUsed'), align: 'right', render: (p) => <span className="tabular-nums text-xs">{formatBytes(num(p, 'used'))}</span> },
            ]}
            rows={lvmthinQ.data ?? []}
            rowKey={(p) => `${str(p, 'vg')}/${str(p, 'lv')}`}
            emptyMessage={t('node.noLvmThin')}
          />
        )}
      </Section>

      <Section title={t('node.zfsPools')} icon={Database}>
        {zfsQ.isLoading ? (
          <LoadingState label={t('node.readingZfs')} />
        ) : zfsQ.isError ? (
          <ErrorState error={zfsQ.error} onRetry={() => zfsQ.refetch()} />
        ) : (
          <DataTable
            columns={[
              { key: 'name', header: 'Pool', render: (p) => <span className="font-mono text-xs text-zinc-200">{str(p, 'name')}</span> },
              {
                key: 'health',
                header: t('node.colHealth'),
                render: (p) => {
                  const h = str(p, 'health');
                  return <Badge tone={/online/i.test(h) ? 'success' : 'danger'}>{h || '—'}</Badge>;
                },
              },
              { key: 'size', header: t('node.colSize'), align: 'right', render: (p) => <span className="tabular-nums text-xs">{formatBytes(num(p, 'size'))}</span> },
              { key: 'alloc', header: t('node.colAllocated'), align: 'right', render: (p) => <span className="tabular-nums text-xs">{formatBytes(num(p, 'alloc'))}</span> },
              { key: 'free', header: t('node.colFree'), align: 'right', render: (p) => <span className="tabular-nums text-xs">{formatBytes(num(p, 'free'))}</span> },
            ]}
            rows={zfsQ.data ?? []}
            rowKey={(p) => str(p, 'name')}
            emptyMessage={t('node.noZfs')}
          />
        )}
      </Section>

      <Section title={t('node.directoryStorage')} icon={Database}>
        {dirQ.isLoading ? (
          <LoadingState label={t('node.readingDirectories')} />
        ) : dirQ.isError ? (
          <ErrorState error={dirQ.error} onRetry={() => dirQ.refetch()} />
        ) : (
          <DataTable
            columns={[
              { key: 'path', header: t('node.colPath'), render: (d) => <span className="font-mono text-xs text-zinc-200">{str(d, 'path')}</span> },
              { key: 'device', header: t('node.colDevice'), render: (d) => <span className="font-mono text-xs text-zinc-400">{str(d, 'device')}</span> },
              { key: 'type', header: 'FS', render: (d) => <span className="text-xs text-zinc-300">{str(d, 'type')}</span> },
            ]}
            rows={dirQ.data ?? []}
            rowKey={(d) => str(d, 'path')}
            emptyMessage={t('node.noDirectoryStorage')}
          />
        )}
      </Section>

      {smartDisk && <SmartModal node={node} disk={smartDisk} onClose={() => setSmartDisk(null)} />}
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon: typeof HardDrive; children: ReactNode }) {
  return (
    <div className="card p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-100">
        <Icon className="h-4 w-4 text-zinc-400" aria-hidden /> {title}
      </h3>
      {children}
    </div>
  );
}

function SmartModal({ node, disk, onClose }: { node: string; disk: string; onClose: () => void }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['node', 'smart', node, disk],
    queryFn: () => pve.get<PveObj>(`/pve/nodes/${node}/disks/smart?disk=${encodeURIComponent(disk)}`),
    retry: false,
  });

  const health = str(q.data, 'health');
  // SMART comes back either as { attributes: [...] } or as { type: 'text', text }.
  const attributes = asArray(q.data?.attributes);
  const text = str(q.data, 'text');

  return (
    <Modal open onClose={onClose} size="lg" title={t('node.smartModalTitle', { disk })}>
      {q.isLoading ? (
        <LoadingState label={t('node.readingSmart')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div>
          <div className="mb-3 flex items-center gap-2">
            <span className="text-xs uppercase tracking-wide text-zinc-500">{t('node.colHealth')}</span>
            <Badge tone={healthTone(health)}>{health || 'N/A'}</Badge>
          </div>

          {attributes.length > 0 ? (
            <div className="max-h-[55vh] overflow-auto rounded-lg bg-zinc-950 p-2">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left uppercase tracking-wide text-zinc-500">
                    <th className="px-2 py-1 font-medium">ID</th>
                    <th className="px-2 py-1 font-medium">{t('node.colAttribute')}</th>
                    <th className="px-2 py-1 text-right font-medium">{t('node.colValue')}</th>
                    <th className="px-2 py-1 text-right font-medium">{t('node.colWorst')}</th>
                    <th className="px-2 py-1 text-right font-medium">{t('node.colThreshold')}</th>
                    <th className="px-2 py-1 text-right font-medium">{t('node.colRaw')}</th>
                  </tr>
                </thead>
                <tbody>
                  {attributes.map((a, i) => (
                    <tr key={`${str(a, 'id')}-${i}`} className="border-t border-zinc-800/70">
                      <td className="px-2 py-1 tabular-nums text-zinc-500">{str(a, 'id')}</td>
                      <td className="px-2 py-1 text-zinc-200">{str(a, 'name')}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-zinc-300">{str(a, 'value')}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-zinc-400">{str(a, 'worst')}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-zinc-400">{str(a, 'threshold')}</td>
                      <td className={'px-2 py-1 text-right font-mono ' + (bool(a, 'fail') ? 'text-rose-400' : 'text-zinc-400')}>
                        {str(a, 'raw')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : text ? (
            <pre className="max-h-[55vh] overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-200">{text}</pre>
          ) : (
            <p className="py-4 text-center text-sm text-zinc-500">{t('node.noSmartAttributes')}</p>
          )}
        </div>
      )}
    </Modal>
  );
}
