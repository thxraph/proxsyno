import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpCircle,
  Boxes,
  Copy,
  Layers,
  Package,
  PackagePlus,
  Server,
  Trash2,
} from 'lucide-react';
import { api, errMsg } from '../../api/client';
import { cx } from '../../lib/format';
import type { Guest } from '../../lib/types';
import { PageHeader } from '../../components/PageHeader';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { EmptyState, ErrorState, LoadingState } from '../../components/states';
import type { ComposeProject, ComposeUpdateResult, DockerStatus } from '../docker/types';
import type { CatalogAppMeta, InstallResult } from './types';

export function AppCenter() {
  const guestsQ = useQuery({
    queryKey: ['proxmox', 'guests'],
    queryFn: () => api.get<Guest[]>('/proxmox/guests'),
    staleTime: 10_000,
  });

  const guests = useMemo(() => (guestsQ.data ?? []).filter((g) => !g.template), [guestsQ.data]);
  const [selectedKey, setSelectedKey] = useState('');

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
        title="Package Center"
        description="Install curated apps as Docker compose stacks inside a guest"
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
        <GuestAppCenter key={selectedKey} guest={selected} />
      )}
    </div>
  );
}

function GuestAppCenter({ guest }: { guest: Guest }) {
  const statusQ = useQuery({
    queryKey: ['docker', 'status', guest.type, guest.vmid],
    queryFn: () => api.get<DockerStatus>(`/docker/${guest.type}/${guest.vmid}/status`),
    staleTime: 15_000,
  });
  const catalogQ = useQuery({
    queryKey: ['apps', 'catalog'],
    queryFn: () => api.get<CatalogAppMeta[]>('/apps/catalog'),
    staleTime: 5 * 60_000,
  });

  const reachable = statusQ.data?.reachable && statusQ.data?.dockerInstalled;
  const [installing, setInstalling] = useState<CatalogAppMeta | null>(null);
  const [tab, setTab] = useState<'installed' | 'available'>('installed');
  const installedQ = useQuery({
    queryKey: ['docker', 'compose', guest.type, guest.vmid],
    queryFn: () => api.get<ComposeProject[]>(`/docker/${guest.type}/${guest.vmid}/compose`),
    enabled: !!reachable,
  });
  const installedCount = installedQ.data?.length ?? 0;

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
            <span className="mt-2 block text-xs">
              Package Center deploys apps with <code className="font-mono">docker compose</code> inside the
              selected guest, so it needs a reachable Docker daemon there.
            </span>
          </span>
        }
      />
    );
  }

  const byCategory = new Map<string, CatalogAppMeta[]>();
  for (const app of catalogQ.data ?? []) {
    const list = byCategory.get(app.category) ?? [];
    list.push(app);
    byCategory.set(app.category, list);
  }

  const TABS: { id: 'installed' | 'available'; label: string; icon: typeof Layers }[] = [
    { id: 'installed', label: `Installed${installedCount ? ` (${installedCount})` : ''}`, icon: Layers },
    { id: 'available', label: 'Available apps', icon: Package },
  ];

  return (
    <div>
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-zinc-800">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cx(
                '-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
                active
                  ? 'border-accent-500 text-accent-400'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden /> {t.label}
            </button>
          );
        })}
      </nav>

      {tab === 'installed' ? (
        <InstalledSection guest={guest} onBrowse={() => setTab('available')} />
      ) : catalogQ.isLoading ? (
        <LoadingState label="Loading catalog…" />
      ) : catalogQ.isError ? (
        <ErrorState error={catalogQ.error} onRetry={() => catalogQ.refetch()} />
      ) : (
        <div className="space-y-6">
          {[...byCategory.entries()].map(([category, apps]) => (
            <div key={category}>
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                {category}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {apps.map((app) => (
                  <div key={app.slug} className="card flex flex-col gap-2 p-4">
                    <div className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
                      <Package className="h-4 w-4 text-accent-500" aria-hidden />
                      {app.name}
                    </div>
                    <p className="flex-1 text-xs text-slate-500 dark:text-slate-400">{app.description}</p>
                    <button
                      type="button"
                      className="btn-primary w-full"
                      onClick={() => setInstalling(app)}
                    >
                      <PackagePlus className="h-4 w-4" aria-hidden /> Install
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {installing && (
        <InstallModal guest={guest} app={installing} onClose={() => setInstalling(null)} />
      )}
    </div>
  );
}

function InstallModal({
  guest,
  app,
  onClose,
}: {
  guest: Guest;
  app: CatalogAppMeta;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [port, setPort] = useState(String(app.defaultPort));
  const [dataPath, setDataPath] = useState(app.defaultDataPath);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InstallResult | null>(null);

  const mut = useMutation({
    mutationFn: () =>
      api.post<InstallResult>(`/apps/${guest.type}/${guest.vmid}/install`, {
        slug: app.slug,
        port: Number(port),
        dataPath,
      }),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['docker', 'compose', guest.type, guest.vmid] });
      qc.invalidateQueries({ queryKey: ['docker', 'containers', guest.type, guest.vmid] });
      setResult(data);
    },
    onError: (e) => setError(errMsg(e, `Failed to install ${app.name}`)),
  });

  const secrets = result ? Object.entries(result.secrets) : [];

  return (
    <Modal
      open
      onClose={onClose}
      busy={mut.isPending}
      title={
        <span className="flex items-center gap-2">
          <PackagePlus className="h-4 w-4" aria-hidden /> Install {app.name}
        </span>
      }
      footer={
        result ? (
          <button type="button" className="btn-primary" onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={mut.isPending || !port || !dataPath}
              onClick={() => {
                setError(null);
                mut.mutate();
              }}
            >
              <PackagePlus className="h-4 w-4" aria-hidden />
              {mut.isPending ? 'Installing…' : 'Install'}
            </button>
          </>
        )
      }
    >
      {error && <SubmitError message={error} />}

      {result ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
            <Package className="h-4 w-4" aria-hidden /> {app.name} deployed as compose project{' '}
            <span className="font-mono">{result.project}</span>.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reachable on the guest at port <span className="font-mono">{port}</span>. The first start can
            take a minute while images pull.
          </p>
          {secrets.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-amber-500">
                Save these credentials — shown only once
              </div>
              <div className="space-y-1">
                {secrets.map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-slate-500 dark:text-slate-400">{label}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-slate-800 dark:text-slate-100">{value}</span>
                      <button
                        type="button"
                        className="text-slate-400 hover:text-accent-500"
                        onClick={() => navigator.clipboard?.writeText(value)}
                        aria-label={`Copy ${label}`}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">{app.description}</p>
          {app.notes && <p className="text-xs text-amber-500">{app.notes}</p>}
          <FormField label="Host port">
            <input
              className="input"
              inputMode="numeric"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder={String(app.defaultPort)}
            />
          </FormField>
          <FormField label="Data path (inside the guest)">
            <input
              className="input font-mono"
              value={dataPath}
              onChange={(e) => setDataPath(e.target.value)}
              placeholder={app.defaultDataPath}
            />
          </FormField>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Deploys with <span className="font-mono">docker compose</span> as project{' '}
            <span className="font-mono">{app.slug}</span>; upgrade and remove it from the Installed list.
          </p>
        </div>
      )}
    </Modal>
  );
}

function composeTone(status: string): Parameters<typeof Badge>[0]['tone'] {
  const s = status.toLowerCase();
  if (s.startsWith('running')) return 'success';
  if (s.includes('exit') || s.includes('dead') || s.includes('stopped')) return 'neutral';
  return 'warning';
}

function InstalledSection({ guest, onBrowse }: { guest: Guest; onBrowse: () => void }) {
  const qc = useQueryClient();
  const projectsQ = useQuery({
    queryKey: ['docker', 'compose', guest.type, guest.vmid],
    queryFn: () => api.get<ComposeProject[]>(`/docker/${guest.type}/${guest.vmid}/compose`),
  });

  const [removing, setRemoving] = useState<ComposeProject | null>(null);
  const [removeData, setRemoveData] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['docker', 'compose', guest.type, guest.vmid] });
    qc.invalidateQueries({ queryKey: ['docker', 'containers', guest.type, guest.vmid] });
  };

  const upgradeMut = useMutation({
    mutationFn: (project: string) =>
      api.post<ComposeUpdateResult>(`/docker/${guest.type}/${guest.vmid}/compose/${project}/update`, undefined),
    onSuccess: (_d, project) => {
      setResult({ ok: true, msg: `${project} pulled and recreated.` });
      invalidate();
    },
    onError: (e, project) => setResult({ ok: false, msg: errMsg(e, `Failed to update ${project}`) }),
  });

  const removeMut = useMutation({
    mutationFn: (vars: { project: string; removeData: boolean }) =>
      api.post(`/apps/${guest.type}/${guest.vmid}/remove`, vars),
    onSuccess: (_d, vars) => {
      setResult({ ok: true, msg: `${vars.project} removed${vars.removeData ? ' (data deleted)' : ''}.` });
      invalidate();
      setRemoving(null);
    },
    onError: (e, vars) => {
      setResult({ ok: false, msg: errMsg(e, `Failed to remove ${vars.project}`) });
      setRemoving(null);
    },
  });

  const projects = projectsQ.data ?? [];

  return (
    <div>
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
        <LoadingState label="Loading installed apps…" />
      ) : projectsQ.isError ? (
        <ErrorState error={projectsQ.error} onRetry={() => projectsQ.refetch()} />
      ) : projects.length === 0 ? (
        <div className="card flex flex-col items-start gap-3 p-5 text-sm text-slate-500 dark:text-slate-400">
          Nothing installed yet.
          <button type="button" className="btn-primary" onClick={onBrowse}>
            <Package className="h-4 w-4" aria-hidden /> Browse available apps
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-px">
          {projects.map((p) => {
            const busy = upgradeMut.isPending && upgradeMut.variables === p.project;
            return (
              <div key={p.project} className="card flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
                    <Package className="h-4 w-4 text-slate-400" aria-hidden />
                    {p.project}
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <Badge tone={composeTone(p.status)}>{p.status || '—'}</Badge>
                    {p.services != null && (
                      <span className="text-xs text-slate-400">{p.services} services</span>
                    )}
                  </span>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={upgradeMut.isPending}
                    onClick={() => upgradeMut.mutate(p.project)}
                    title="docker compose pull && up -d"
                  >
                    <ArrowUpCircle className={`h-4 w-4 ${busy ? 'animate-pulse' : ''}`} />
                    {busy ? 'Upgrading…' : 'Upgrade'}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    disabled={removeMut.isPending}
                    onClick={() => {
                      setRemoveData(false);
                      setRemoving(p);
                    }}
                  >
                    <Trash2 className="h-4 w-4" /> Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!removing}
        title="Remove app"
        destructive
        busy={removeMut.isPending}
        confirmLabel="Remove"
        message={
          removing ? (
            <div className="space-y-3">
              <p>
                Remove <strong>{removing.project}</strong> (<code className="font-mono">docker compose down</code>)?
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={removeData}
                  onChange={(e) => setRemoveData(e.target.checked)}
                />
                Also delete its data volumes and managed files (irreversible)
              </label>
            </div>
          ) : (
            ''
          )
        }
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && removeMut.mutate({ project: removing.project, removeData })}
      />
    </div>
  );
}
