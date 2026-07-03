import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RefreshCw, RotateCcw, Square, Wrench } from 'lucide-react';
import { api, pve } from '../../api/client';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import { IconBtn } from '../../components/IconBtn';
import { cx } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { str, type PveObj } from './util';

type ServiceAction = 'start' | 'stop' | 'restart';
const CONFIRM_ACTIONS: ServiceAction[] = ['stop', 'restart'];
const ACTION_LABEL: Record<ServiceAction, string> = {
  start: 'node.actionStart',
  stop: 'node.actionStop',
  restart: 'node.actionRestart',
};
const CONFIRM_TITLE: Record<ServiceAction, string> = {
  start: 'node.confirmStartTitle',
  stop: 'node.confirmStopTitle',
  restart: 'node.confirmRestartTitle',
};

export function ServicesTab({ node }: { node: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['node', 'services', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/services`),
  });

  const [pending, setPending] = useState<{ service: string; action: ServiceAction } | null>(null);

  const mut = useMutation({
    mutationFn: ({ service, action }: { service: string; action: ServiceAction }) =>
      pve.post(`/pve/nodes/${node}/services/${service}/${action}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['node', 'services', node] }),
  });

  // Proxsyno-managed "restart on failure" drop-ins (host systemd), independent
  // of Proxmox's service API.
  const watchdogQ = useQuery({
    queryKey: ['node', 'watchdog'],
    queryFn: () => api.get<{ units: string[] }>('/system/services/watchdog'),
  });
  const watchdogOn = new Set(watchdogQ.data?.units ?? []);
  const watchdogMut = useMutation({
    mutationFn: ({ service, enabled }: { service: string; enabled: boolean }) =>
      api.put(`/system/services/${service}/watchdog`, { enabled }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['node', 'watchdog'] }),
  });

  const run = (service: string, action: ServiceAction) => {
    if (CONFIRM_ACTIONS.includes(action)) setPending({ service, action });
    else mut.mutate({ service, action });
  };

  const columns: Column<PveObj>[] = [
    {
      key: 'service',
      header: t('node.colService'),
      render: (s) => <span className="font-mono text-xs text-zinc-200">{str(s, 'service') || str(s, 'name')}</span>,
    },
    { key: 'desc', header: t('node.colDescription'), render: (s) => <span className="text-zinc-300">{str(s, 'desc')}</span> },
    {
      key: 'state',
      header: t('node.colState'),
      render: (s) => {
        const state = str(s, 'state');
        return <Badge tone={state === 'running' ? 'success' : state === 'dead' ? 'neutral' : 'warning'}>{state || '—'}</Badge>;
      },
    },
    {
      key: 'watchdog',
      header: t('node.colAutoRestart'),
      render: (s) => {
        const service = str(s, 'service') || str(s, 'name');
        const on = watchdogOn.has(service);
        return (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            disabled={watchdogMut.isPending}
            onClick={() => watchdogMut.mutate({ service, enabled: !on })}
            title={on ? t('node.restartOnFailureOn') : t('node.restartOnFailureOff')}
            className={cx(
              'relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:opacity-50',
              on ? 'bg-orange-500' : 'bg-zinc-700',
            )}
          >
            <span
              className={cx(
                'inline-block h-4 w-4 transform rounded-full bg-white transition-transform',
                on ? 'translate-x-4' : 'translate-x-0.5',
              )}
            />
          </button>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) => {
        const service = str(s, 'service') || str(s, 'name');
        const running = str(s, 'state') === 'running';
        return (
          <div className="flex justify-end gap-1">
            {running ? (
              <>
                <IconBtn title={t('node.actionRestart')} icon={RotateCcw} disabled={mut.isPending} onClick={() => run(service, 'restart')} />
                <IconBtn title={t('node.actionStop')} icon={Square} danger disabled={mut.isPending} onClick={() => run(service, 'stop')} />
              </>
            ) : (
              <IconBtn title={t('node.actionStart')} icon={Play} disabled={mut.isPending} onClick={() => run(service, 'start')} />
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Wrench className="h-4 w-4 text-zinc-400" aria-hidden /> {t('node.systemServices')}
        </h3>
        <button className="btn-secondary" onClick={() => q.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden /> {t('common.refresh')}
        </button>
      </div>

      {q.isLoading ? (
        <LoadingState label={t('node.loadingServices')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={q.data ?? []}
          rowKey={(s) => str(s, 'service') || str(s, 'name')}
          emptyMessage={t('node.noServices')}
        />
      )}

      <ConfirmDialog
        open={!!pending}
        title={pending ? t(CONFIRM_TITLE[pending.action]) : ''}
        message={
          pending ? (
            <>
              {t(ACTION_LABEL[pending.action])} <strong>{pending.service}</strong>?{' '}
              {t('node.confirmServiceSuffix')}
            </>
          ) : (
            ''
          )
        }
        confirmLabel={pending ? t(ACTION_LABEL[pending.action]) : t('common.confirm')}
        busy={mut.isPending}
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          if (!pending) return;
          await mut.mutateAsync(pending);
          setPending(null);
        }}
      />
    </div>
  );
}

