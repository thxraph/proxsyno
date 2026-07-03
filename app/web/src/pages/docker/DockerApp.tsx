import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpCircle,
  Boxes,
  Container as ContainerIcon,
  FileText,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Server,
  Square,
  Trash2,
} from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type { Guest } from '../../lib/types';
import { formatDate } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { PageHeader } from '../../components/PageHeader';
import { IconBtn } from '../../components/IconBtn';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge, type BadgeTone } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState, ErrorState, LoadingState } from '../../components/states';
import { RunContainerModal } from './RunContainerModal';
import type {
  ComposeProject,
  ComposeUpdateResult,
  ContainerAction,
  DockerContainer,
  DockerStatus,
  ImageUpdate,
} from './types';

const CONTAINERS_REFETCH_MS = 5000;
// Disruptive actions confirm first.
const CONFIRM_ACTIONS: ContainerAction[] = ['stop', 'remove'];

export function DockerApp() {
  const { t } = useT();
  const guestsQ = useQuery({
    queryKey: ['proxmox', 'guests'],
    queryFn: () => api.get<Guest[]>('/proxmox/guests'),
    staleTime: 10_000,
  });

  const guests = useMemo(
    () => (guestsQ.data ?? []).filter((g) => !g.template),
    [guestsQ.data],
  );

  const [selectedKey, setSelectedKey] = useState<string>('');

  // Default to the first running guest once the list arrives, and reselect if
  // the current selection disappears from the polled list.
  useEffect(() => {
    if (guests.length === 0) return;
    if (guests.some((g) => `${g.type}-${g.vmid}` === selectedKey)) return;
    const first = guests.find((g) => g.status === 'running') ?? guests[0];
    if (first) setSelectedKey(`${first.type}-${first.vmid}`);
  }, [guests, selectedKey]);

  const selected = guests.find((g) => `${g.type}-${g.vmid}` === selectedKey) ?? null;

  return (
    <div>
      <PageHeader
        title="Docker"
        description={t('apps.dockerDescription')}
        actions={
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-slate-400" aria-hidden />
            <select
              className="input w-56"
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
              aria-label={t('apps.selectGuest')}
            >
              {guests.length === 0 && <option value="">{t('apps.noGuests')}</option>}
              {guests.map((g) => (
                <option key={`${g.type}-${g.vmid}`} value={`${g.type}-${g.vmid}`}>
                  {(g.name || `guest-${g.vmid}`)} · {g.type === 'qemu' ? 'VM' : 'LXC'} {g.vmid} ({g.status})
                </option>
              ))}
            </select>
          </div>
        }
      />

      {guestsQ.isLoading ? (
        <LoadingState label={t('apps.loadingGuests')} />
      ) : guestsQ.isError ? (
        <ErrorState error={guestsQ.error} onRetry={() => guestsQ.refetch()} />
      ) : !selected ? (
        <EmptyState icon={Boxes} title={t('apps.noGuests')} message={t('apps.noGuestsMessage')} />
      ) : (
        <GuestDocker key={selectedKey} guest={selected} />
      )}
    </div>
  );
}

function GuestDocker({ guest }: { guest: Guest }) {
  const { t } = useT();
  const qc = useQueryClient();
  const statusQ = useQuery({
    queryKey: ['docker', 'status', guest.type, guest.vmid],
    queryFn: () => api.get<DockerStatus>(`/docker/${guest.type}/${guest.vmid}/status`),
    staleTime: 15_000,
  });

  const reachable = statusQ.data?.reachable && statusQ.data?.dockerInstalled;

  const containersQ = useQuery({
    queryKey: ['docker', 'containers', guest.type, guest.vmid],
    queryFn: () => api.get<DockerContainer[]>(`/docker/${guest.type}/${guest.vmid}/containers`),
    enabled: !!reachable,
    refetchInterval: reachable ? CONTAINERS_REFETCH_MS : false,
  });

  const [running, setRunning] = useState(false);
  const [logsFor, setLogsFor] = useState<DockerContainer | null>(null);
  const [detailFor, setDetailFor] = useState<DockerContainer | null>(null);
  const [pending, setPending] = useState<{ c: DockerContainer; action: ContainerAction } | null>(null);

  // On-demand registry digest check (slow/flaky) — fetched only when asked.
  const updatesQ = useQuery({
    queryKey: ['docker', 'updates', guest.type, guest.vmid],
    queryFn: () => api.get<ImageUpdate[]>(`/docker/${guest.type}/${guest.vmid}/updates`),
    enabled: false,
  });
  const updatesMap = useMemo(() => {
    const m = new Map<string, boolean | null>();
    for (const u of updatesQ.data ?? []) m.set(u.image, u.updateAvailable);
    return m;
  }, [updatesQ.data]);

  const actionMut = useMutation({
    mutationFn: ({ c, action }: { c: DockerContainer; action: ContainerAction }) =>
      api.post<{ ok: true }>(`/docker/${guest.type}/${guest.vmid}/containers/${c.id}/${action}`, undefined),
    onSettled: () =>
      qc.invalidateQueries({ queryKey: ['docker', 'containers', guest.type, guest.vmid] }),
  });

  const runAction = (c: DockerContainer, action: ContainerAction) => {
    if (CONFIRM_ACTIONS.includes(action)) setPending({ c, action });
    else actionMut.mutate({ c, action });
  };

  if (statusQ.isLoading) return <LoadingState label={t('apps.probingDocker')} />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;

  if (!reachable) {
    const status = statusQ.data;
    return (
      <EmptyState
        icon={Boxes}
        title={status?.dockerInstalled ? t('apps.dockerNotReachable') : t('apps.dockerNotAvailable')}
        message={
          <span>
            {status?.reason ?? t('apps.dockerNotAvailableReason')}
            {status?.transport === 'agent' && !status?.dockerInstalled && (
              <span className="mt-2 block text-xs">
                {t('apps.vmAgentHintPre')} <code className="font-mono">qemu-guest-agent</code>{' '}
                {t('apps.vmAgentHintPost')}
              </span>
            )}
          </span>
        }
      />
    );
  }

  const actionLabel = (action: ContainerAction) =>
    action === 'stop' ? t('apps.stop') : t('common.remove');

  const columns: Column<DockerContainer>[] = [
    {
      key: 'name',
      header: t('apps.colName'),
      render: (c) => (
        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
          <ContainerIcon className="h-4 w-4 text-slate-400" />
          {c.name || c.id.slice(0, 12)}
        </span>
      ),
    },
    {
      key: 'image',
      header: t('apps.colImage'),
      render: (c) => (
        <span className="flex items-center gap-2">
          <span className="font-mono text-xs">{c.image}</span>
          {updatesMap.get(c.image) === true && (
            <Badge tone="accent">
              <ArrowUpCircle className="h-3 w-3" /> {t('apps.updateBadge')}
            </Badge>
          )}
        </span>
      ),
    },
    { key: 'state', header: t('apps.colState'), render: (c) => <StateBadge state={c.state} /> },
    {
      key: 'ports',
      header: t('apps.colPorts'),
      render: (c) =>
        c.ports.length ? (
          <div className="flex flex-col gap-0.5">
            {c.ports.map((p, i) => (
              <span key={i} className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {p.hostPort ? `${p.hostPort}:` : ''}
                {p.containerPort}/{p.proto}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
    {
      key: 'created',
      header: t('apps.colCreated'),
      render: (c) => <span className="text-xs text-slate-500 dark:text-slate-400">{formatDate(c.createdSec * 1000)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <IconBtn title={t('apps.logs')} icon={FileText} onClick={() => setLogsFor(c)} />
          {c.state === 'running' ? (
            <>
              <IconBtn
                title={t('apps.restart')}
                icon={RotateCcw}
                disabled={actionMut.isPending}
                onClick={() => runAction(c, 'restart')}
              />
              <IconBtn
                title={t('apps.stop')}
                icon={Square}
                danger
                disabled={actionMut.isPending}
                onClick={() => runAction(c, 'stop')}
              />
            </>
          ) : (
            <IconBtn
              title={t('apps.start')}
              icon={Play}
              disabled={actionMut.isPending}
              onClick={() => runAction(c, 'start')}
            />
          )}
          <IconBtn
            title={t('common.remove')}
            icon={Trash2}
            danger
            disabled={actionMut.isPending}
            onClick={() => runAction(c, 'remove')}
          />
        </div>
      ),
    },
  ];

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-xs text-slate-400">
          {statusQ.data?.dockerVersion && (
            <>
              {t('apps.dockerVersionLine', {
                version: statusQ.data.dockerVersion,
                transport: statusQ.data.transport,
              })}
            </>
          )}
        </p>
        <div className="flex gap-2">
          <button
            className="btn-secondary"
            onClick={() => updatesQ.refetch()}
            disabled={updatesQ.isFetching}
            title={t('apps.checkUpdatesTitle')}
          >
            <ArrowUpCircle className={`h-4 w-4 ${updatesQ.isFetching ? 'animate-pulse' : ''}`} />
            {updatesQ.isFetching ? t('apps.checking') : t('apps.checkForUpdates')}
          </button>
          <button className="btn-secondary" onClick={() => containersQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> {t('common.refresh')}
          </button>
          <button className="btn-primary" onClick={() => setRunning(true)}>
            <Plus className="h-4 w-4" /> {t('apps.runContainer')}
          </button>
        </div>
      </div>

      {updatesQ.isError && (
        <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
          {errMsg(updatesQ.error, t('apps.failedCheckUpdates'))}
        </div>
      )}

      {containersQ.isLoading ? (
        <LoadingState label={t('apps.loadingContainers')} />
      ) : containersQ.isError ? (
        <ErrorState error={containersQ.error} onRetry={() => containersQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={containersQ.data ?? []}
          rowKey={(c) => c.id}
          onRowClick={(c) => setDetailFor(c)}
          emptyMessage={t('apps.noContainers')}
        />
      )}

      <ComposeSection guest={guest} />

      {running && <RunContainerModal guest={guest} onClose={() => setRunning(false)} />}

      {logsFor && <LogsModal guest={guest} container={logsFor} onClose={() => setLogsFor(null)} />}

      {detailFor && <DetailModal guest={guest} container={detailFor} onClose={() => setDetailFor(null)} />}

      <ConfirmDialog
        open={!!pending}
        title={pending ? t('apps.confirmActionTitle', { action: actionLabel(pending.action) }) : ''}
        message={
          pending ? (
            <>
              {actionLabel(pending.action)} <strong>{pending.c.name || pending.c.id.slice(0, 12)}</strong>?
            </>
          ) : (
            ''
          )
        }
        confirmLabel={pending ? actionLabel(pending.action) : t('common.confirm')}
        busy={actionMut.isPending}
        onCancel={() => setPending(null)}
        onConfirm={async () => {
          if (!pending) return;
          await actionMut.mutateAsync(pending);
          setPending(null);
        }}
      />
    </div>
  );
}

const STATE_TONES: Record<DockerContainer['state'], BadgeTone> = {
  running: 'success',
  exited: 'neutral',
  created: 'info',
  paused: 'warning',
  restarting: 'warning',
  dead: 'danger',
};

function StateBadge({ state }: { state: DockerContainer['state'] }) {
  return <Badge tone={STATE_TONES[state]}>{state}</Badge>;
}

function composeTone(status: string): BadgeTone {
  const s = status.toLowerCase();
  if (s.startsWith('running')) return 'success';
  if (s.includes('exit') || s.includes('dead') || s.includes('stopped')) return 'neutral';
  return 'warning';
}

function ComposeSection({ guest }: { guest: Guest }) {
  const { t } = useT();
  const qc = useQueryClient();
  const projectsQ = useQuery({
    queryKey: ['docker', 'compose', guest.type, guest.vmid],
    queryFn: () => api.get<ComposeProject[]>(`/docker/${guest.type}/${guest.vmid}/compose`),
  });

  const [pending, setPending] = useState<ComposeProject | null>(null);
  const [result, setResult] = useState<{ project: string; ok: boolean; msg: string } | null>(null);

  const updateMut = useMutation({
    mutationFn: (project: string) =>
      api.post<ComposeUpdateResult>(`/docker/${guest.type}/${guest.vmid}/compose/${project}/update`, undefined),
    onSuccess: (_data, project) => {
      setResult({ project, ok: true, msg: t('apps.pulledRecreated', { project }) });
      qc.invalidateQueries({ queryKey: ['docker', 'compose', guest.type, guest.vmid] });
      qc.invalidateQueries({ queryKey: ['docker', 'containers', guest.type, guest.vmid] });
    },
    onError: (e, project) => setResult({ project, ok: false, msg: errMsg(e, t('apps.failedUpdate', { project })) }),
    onSettled: () => setPending(null),
  });

  const columns: Column<ComposeProject>[] = [
    {
      key: 'project',
      header: t('apps.colProject'),
      render: (p) => (
        <div className="flex flex-col">
          <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
            <Layers className="h-4 w-4 text-slate-400" />
            {p.project}
          </span>
          {p.configFiles?.length ? (
            <span className="mt-0.5 font-mono text-[11px] text-slate-400">{p.configFiles.join(', ')}</span>
          ) : null}
        </div>
      ),
    },
    { key: 'status', header: t('apps.colStatus'), render: (p) => <Badge tone={composeTone(p.status)}>{p.status || '—'}</Badge> },
    {
      key: 'services',
      header: t('apps.colServices'),
      render: (p) => (
        <span className="text-xs text-slate-500 dark:text-slate-400">{p.services ?? '—'}</span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) => {
        const busy = updateMut.isPending && updateMut.variables === p.project;
        return (
          <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
            <button
              className="btn-secondary"
              disabled={updateMut.isPending}
              onClick={() => setPending(p)}
              title="docker compose pull && up -d"
            >
              <ArrowUpCircle className={`h-4 w-4 ${busy ? 'animate-pulse' : ''}`} />
              {busy ? t('apps.updating') : t('apps.pullRecreate')}
            </button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="mt-8">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
          <Layers className="h-4 w-4 text-slate-400" /> {t('apps.composeProjects')}
        </h3>
        <button className="btn-secondary" onClick={() => projectsQ.refetch()} disabled={projectsQ.isFetching}>
          <RefreshCw className={`h-4 w-4 ${projectsQ.isFetching ? 'animate-spin' : ''}`} /> {t('common.refresh')}
        </button>
      </div>

      {result && (
        <div
          className={`mb-4 rounded-lg px-3 py-2 text-sm ${
            result.ok
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400'
              : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400'
          }`}
        >
          {result.msg}
        </div>
      )}

      {projectsQ.isLoading ? (
        <LoadingState label={t('apps.loadingComposeProjects')} />
      ) : projectsQ.isError ? (
        <ErrorState error={projectsQ.error} onRetry={() => projectsQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={projectsQ.data ?? []}
          rowKey={(p) => p.project}
          emptyMessage={t('apps.noComposeProjects')}
        />
      )}

      <ConfirmDialog
        open={!!pending}
        destructive={false}
        title={t('apps.pullRecreate')}
        message={
          pending ? (
            <>
              {t('apps.composePullConfirmPre')} <strong>{pending.project}</strong>{' '}
              {t('apps.composePullConfirmPost')}
              {' '}(<code className="font-mono">docker compose pull &amp;&amp; up -d</code>)?
            </>
          ) : (
            ''
          )
        }
        confirmLabel={t('apps.pullRecreate')}
        busy={updateMut.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) updateMut.mutate(pending.project);
        }}
      />
    </div>
  );
}

function LogsModal({
  guest,
  container,
  onClose,
}: {
  guest: Guest;
  container: DockerContainer;
  onClose: () => void;
}) {
  const { t } = useT();
  const logsQ = useQuery({
    queryKey: ['docker', 'logs', guest.type, guest.vmid, container.id],
    queryFn: () =>
      api.get<{ logs: string }>(`/docker/${guest.type}/${guest.vmid}/containers/${container.id}/logs?tail=500`),
  });

  return (
    <Modal open onClose={onClose} size="lg" title={t('apps.logsTitle', { name: container.name || container.id.slice(0, 12) })}>
      {logsQ.isLoading ? (
        <LoadingState label={t('apps.loadingLogs')} />
      ) : logsQ.isError ? (
        <ErrorState error={logsQ.error} onRetry={() => logsQ.refetch()} />
      ) : (
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200">
          {logsQ.data?.logs?.trim() ? logsQ.data.logs : t('apps.noLogOutput')}
        </pre>
      )}
    </Modal>
  );
}

function DetailModal({
  guest,
  container,
  onClose,
}: {
  guest: Guest;
  container: DockerContainer;
  onClose: () => void;
}) {
  const { t } = useT();
  const detailQ = useQuery({
    queryKey: ['docker', 'inspect', guest.type, guest.vmid, container.id],
    queryFn: () => api.get<unknown>(`/docker/${guest.type}/${guest.vmid}/containers/${container.id}`),
  });

  return (
    <Modal open onClose={onClose} size="lg" title={t('apps.inspectTitle', { name: container.name || container.id.slice(0, 12) })}>
      {detailQ.isLoading ? (
        <LoadingState label={t('apps.inspecting')} />
      ) : detailQ.isError ? (
        <ErrorState error={detailQ.error} onRetry={() => detailQ.refetch()} />
      ) : (
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200">
          {JSON.stringify(detailQ.data, null, 2)}
        </pre>
      )}
    </Modal>
  );
}
