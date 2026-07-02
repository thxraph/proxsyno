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
import { capitalize, formatDate } from '../../lib/format';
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
        description="Manage Docker containers running inside a guest"
        actions={
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-slate-400" aria-hidden />
            <select
              className="input w-56"
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
              aria-label="Select guest"
            >
              {guests.length === 0 && <option value="">No guests</option>}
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
        <LoadingState label="Loading guests…" />
      ) : guestsQ.isError ? (
        <ErrorState error={guestsQ.error} onRetry={() => guestsQ.refetch()} />
      ) : !selected ? (
        <EmptyState icon={Boxes} title="No guests" message="No VMs or containers were found on this host." />
      ) : (
        <GuestDocker key={selectedKey} guest={selected} />
      )}
    </div>
  );
}

function GuestDocker({ guest }: { guest: Guest }) {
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

  if (statusQ.isLoading) return <LoadingState label="Probing Docker…" />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;

  if (!reachable) {
    const status = statusQ.data;
    return (
      <EmptyState
        icon={Boxes}
        title={status?.dockerInstalled ? 'Docker not reachable' : 'Docker not available'}
        message={
          <span>
            {status?.reason ?? 'Docker is not available in this guest.'}
            {status?.transport === 'agent' && !status?.dockerInstalled && (
              <span className="mt-2 block text-xs">
                For VMs, install and start <code className="font-mono">qemu-guest-agent</code> inside the guest,
                then install Docker.
              </span>
            )}
          </span>
        }
      />
    );
  }

  const columns: Column<DockerContainer>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (c) => (
        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
          <ContainerIcon className="h-4 w-4 text-slate-400" />
          {c.name || c.id.slice(0, 12)}
        </span>
      ),
    },
    {
      key: 'image',
      header: 'Image',
      render: (c) => (
        <span className="flex items-center gap-2">
          <span className="font-mono text-xs">{c.image}</span>
          {updatesMap.get(c.image) === true && (
            <Badge tone="accent">
              <ArrowUpCircle className="h-3 w-3" /> Update
            </Badge>
          )}
        </span>
      ),
    },
    { key: 'state', header: 'State', render: (c) => <StateBadge state={c.state} /> },
    {
      key: 'ports',
      header: 'Ports',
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
      header: 'Created',
      render: (c) => <span className="text-xs text-slate-500 dark:text-slate-400">{formatDate(c.createdSec * 1000)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <IconBtn title="Logs" icon={FileText} onClick={() => setLogsFor(c)} />
          {c.state === 'running' ? (
            <>
              <IconBtn
                title="Restart"
                icon={RotateCcw}
                disabled={actionMut.isPending}
                onClick={() => runAction(c, 'restart')}
              />
              <IconBtn
                title="Stop"
                icon={Square}
                danger
                disabled={actionMut.isPending}
                onClick={() => runAction(c, 'stop')}
              />
            </>
          ) : (
            <IconBtn
              title="Start"
              icon={Play}
              disabled={actionMut.isPending}
              onClick={() => runAction(c, 'start')}
            />
          )}
          <IconBtn
            title="Remove"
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
              Docker {statusQ.data.dockerVersion} · transport {statusQ.data.transport}
            </>
          )}
        </p>
        <div className="flex gap-2">
          <button
            className="btn-secondary"
            onClick={() => updatesQ.refetch()}
            disabled={updatesQ.isFetching}
            title="Compare each running image against its registry digest"
          >
            <ArrowUpCircle className={`h-4 w-4 ${updatesQ.isFetching ? 'animate-pulse' : ''}`} />
            {updatesQ.isFetching ? 'Checking…' : 'Check for updates'}
          </button>
          <button className="btn-secondary" onClick={() => containersQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </button>
          <button className="btn-primary" onClick={() => setRunning(true)}>
            <Plus className="h-4 w-4" /> Run container
          </button>
        </div>
      </div>

      {updatesQ.isError && (
        <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
          {errMsg(updatesQ.error, 'Failed to check for updates')}
        </div>
      )}

      {containersQ.isLoading ? (
        <LoadingState label="Loading containers…" />
      ) : containersQ.isError ? (
        <ErrorState error={containersQ.error} onRetry={() => containersQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={containersQ.data ?? []}
          rowKey={(c) => c.id}
          onRowClick={(c) => setDetailFor(c)}
          emptyMessage="No containers in this guest yet."
        />
      )}

      <ComposeSection guest={guest} />

      {running && <RunContainerModal guest={guest} onClose={() => setRunning(false)} />}

      {logsFor && <LogsModal guest={guest} container={logsFor} onClose={() => setLogsFor(null)} />}

      {detailFor && <DetailModal guest={guest} container={detailFor} onClose={() => setDetailFor(null)} />}

      <ConfirmDialog
        open={!!pending}
        title={pending ? `${capitalize(pending.action)} container` : ''}
        message={
          pending ? (
            <>
              {capitalize(pending.action)} <strong>{pending.c.name || pending.c.id.slice(0, 12)}</strong>?
            </>
          ) : (
            ''
          )
        }
        confirmLabel={pending ? capitalize(pending.action) : 'Confirm'}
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
      setResult({ project, ok: true, msg: `${project} pulled and recreated.` });
      qc.invalidateQueries({ queryKey: ['docker', 'compose', guest.type, guest.vmid] });
      qc.invalidateQueries({ queryKey: ['docker', 'containers', guest.type, guest.vmid] });
    },
    onError: (e, project) => setResult({ project, ok: false, msg: errMsg(e, `Failed to update ${project}`) }),
    onSettled: () => setPending(null),
  });

  const columns: Column<ComposeProject>[] = [
    {
      key: 'project',
      header: 'Project',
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
    { key: 'status', header: 'Status', render: (p) => <Badge tone={composeTone(p.status)}>{p.status || '—'}</Badge> },
    {
      key: 'services',
      header: 'Services',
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
              {busy ? 'Updating…' : 'Pull & recreate'}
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
          <Layers className="h-4 w-4 text-slate-400" /> Compose projects
        </h3>
        <button className="btn-secondary" onClick={() => projectsQ.refetch()} disabled={projectsQ.isFetching}>
          <RefreshCw className={`h-4 w-4 ${projectsQ.isFetching ? 'animate-spin' : ''}`} /> Refresh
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
        <LoadingState label="Loading compose projects…" />
      ) : projectsQ.isError ? (
        <ErrorState error={projectsQ.error} onRetry={() => projectsQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={projectsQ.data ?? []}
          rowKey={(p) => p.project}
          emptyMessage="No compose projects in this guest."
        />
      )}

      <ConfirmDialog
        open={!!pending}
        destructive={false}
        title="Pull & recreate"
        message={
          pending ? (
            <>
              Pull the latest images for <strong>{pending.project}</strong> and recreate its containers
              (<code className="font-mono">docker compose pull &amp;&amp; up -d</code>)?
            </>
          ) : (
            ''
          )
        }
        confirmLabel="Pull & recreate"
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
  const logsQ = useQuery({
    queryKey: ['docker', 'logs', guest.type, guest.vmid, container.id],
    queryFn: () =>
      api.get<{ logs: string }>(`/docker/${guest.type}/${guest.vmid}/containers/${container.id}/logs?tail=500`),
  });

  return (
    <Modal open onClose={onClose} size="lg" title={`Logs · ${container.name || container.id.slice(0, 12)}`}>
      {logsQ.isLoading ? (
        <LoadingState label="Loading logs…" />
      ) : logsQ.isError ? (
        <ErrorState error={logsQ.error} onRetry={() => logsQ.refetch()} />
      ) : (
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200">
          {logsQ.data?.logs?.trim() ? logsQ.data.logs : 'No log output.'}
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
  const detailQ = useQuery({
    queryKey: ['docker', 'inspect', guest.type, guest.vmid, container.id],
    queryFn: () => api.get<unknown>(`/docker/${guest.type}/${guest.vmid}/containers/${container.id}`),
  });

  return (
    <Modal open onClose={onClose} size="lg" title={`Inspect · ${container.name || container.id.slice(0, 12)}`}>
      {detailQ.isLoading ? (
        <LoadingState label="Inspecting…" />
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
