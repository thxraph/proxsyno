import { useQuery } from '@tanstack/react-query';
import { pve } from '../../api/client';
import type { GuestRef, PveTask } from '../../lib/types';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { ErrorState, LoadingState } from '../../components/states';
import { formatUnix } from '../../lib/format';
import { guestKey, cfgStr } from './util';
import { useT } from '../../lib/i18n';

function statusTone(status: string | undefined): 'success' | 'danger' | 'warning' {
  if (!status || status === 'OK') return 'success';
  if (status === 'running') return 'warning';
  return 'danger';
}

export function GuestTasksTab({ guest }: { guest: GuestRef }) {
  const { t } = useT();
  const tasksQ = useQuery({
    queryKey: guestKey(guest, 'tasks'),
    queryFn: () =>
      pve.get<PveTask[]>(`/pve/nodes/${guest.node}/tasks?vmid=${guest.vmid}&limit=50`),
    refetchInterval: 10_000,
  });

  const columns: Column<PveTask>[] = [
    {
      key: 'type',
      header: t('guest.colType'),
      render: (task) => <span className="font-mono text-xs text-slate-700 dark:text-slate-200">{cfgStr(task.type) || '—'}</span>,
    },
    {
      key: 'status',
      header: t('guest.colStatus'),
      render: (task) => {
        const s = task.status ?? (task.endtime ? 'OK' : 'running');
        return <Badge tone={statusTone(task.status)}>{s}</Badge>;
      },
    },
    {
      key: 'starttime',
      header: t('guest.colStarted'),
      render: (task) => <span className="text-xs tabular-nums text-slate-500">{formatUnix(task.starttime)}</span>,
    },
    {
      key: 'endtime',
      header: t('guest.colEnded'),
      render: (task) => <span className="text-xs tabular-nums text-slate-500">{formatUnix(task.endtime)}</span>,
    },
    {
      key: 'user',
      header: t('guest.colUser'),
      render: (task) => <span className="text-xs text-slate-500">{cfgStr(task.user) || '—'}</span>,
    },
  ];

  if (tasksQ.isLoading) return <LoadingState label={t('guest.loadingTasks')} />;
  if (tasksQ.isError) return <ErrorState error={tasksQ.error} onRetry={() => tasksQ.refetch()} />;

  return (
    <DataTable
      columns={columns}
      rows={tasksQ.data ?? []}
      rowKey={(task) => task.upid}
      emptyMessage={t('guest.noTasks')}
    />
  );
}
