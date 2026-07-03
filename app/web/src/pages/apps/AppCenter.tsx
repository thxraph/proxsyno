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
import { useT } from '../../lib/i18n';
import type { ComposeProject, ComposeUpdateResult, DockerStatus } from '../docker/types';
import type { CatalogAppMeta, InstallResult } from './types';

export function AppCenter() {
  const { t } = useT();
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
        title={t('apps.packageCenter')}
        description={t('apps.packageCenterDescription')}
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
        <GuestAppCenter key={selectedKey} guest={selected} />
      )}
    </div>
  );
}

function GuestAppCenter({ guest }: { guest: Guest }) {
  const { t } = useT();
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
            <span className="mt-2 block text-xs">
              {t('apps.pkgNeedsDockerPre')} <code className="font-mono">docker compose</code>{' '}
              {t('apps.pkgNeedsDockerPost')}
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
    {
      id: 'installed',
      label: `${t('apps.tabInstalled')}${installedCount ? ` (${installedCount})` : ''}`,
      icon: Layers,
    },
    { id: 'available', label: t('apps.tabAvailable'), icon: Package },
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
        <LoadingState label={t('apps.loadingCatalog')} />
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
                      <PackagePlus className="h-4 w-4" aria-hidden /> {t('apps.install')}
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
  const { t } = useT();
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
    onError: (e) => setError(errMsg(e, t('apps.failedInstall', { name: app.name }))),
  });

  const secrets = result ? Object.entries(result.secrets) : [];

  return (
    <Modal
      open
      onClose={onClose}
      busy={mut.isPending}
      title={
        <span className="flex items-center gap-2">
          <PackagePlus className="h-4 w-4" aria-hidden /> {t('apps.installTitle', { name: app.name })}
        </span>
      }
      footer={
        result ? (
          <button type="button" className="btn-primary" onClick={onClose}>
            {t('apps.done')}
          </button>
        ) : (
          <>
            <button type="button" className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
              {t('common.cancel')}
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
              {mut.isPending ? t('apps.installing') : t('apps.install')}
            </button>
          </>
        )
      }
    >
      {error && <SubmitError message={error} />}

      {result ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
            <Package className="h-4 w-4" aria-hidden /> {t('apps.deployedAsPre', { name: app.name })}{' '}
            <span className="font-mono">{result.project}</span>.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('apps.reachablePre')} <span className="font-mono">{port}</span>
            {t('apps.reachablePost')}
          </p>
          {secrets.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-amber-500">
                {t('apps.saveCredentials')}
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
                        aria-label={t('apps.copyLabel', { label })}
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
          <FormField label={t('apps.fieldHostPort')}>
            <input
              className="input"
              inputMode="numeric"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder={String(app.defaultPort)}
            />
          </FormField>
          <FormField label={t('apps.fieldDataPath')}>
            <input
              className="input font-mono"
              value={dataPath}
              onChange={(e) => setDataPath(e.target.value)}
              placeholder={app.defaultDataPath}
            />
          </FormField>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('apps.deploysWithPre')} <span className="font-mono">docker compose</span>{' '}
            {t('apps.deploysWithMid')} <span className="font-mono">{app.slug}</span>
            {t('apps.deploysWithPost')}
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
  const { t } = useT();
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
      setResult({ ok: true, msg: t('apps.pulledRecreated', { project }) });
      invalidate();
    },
    onError: (e, project) => setResult({ ok: false, msg: errMsg(e, t('apps.failedUpdate', { project })) }),
  });

  const removeMut = useMutation({
    mutationFn: (vars: { project: string; removeData: boolean }) =>
      api.post(`/apps/${guest.type}/${guest.vmid}/remove`, vars),
    onSuccess: (_d, vars) => {
      setResult({
        ok: true,
        msg: vars.removeData
          ? t('apps.removedWithDataMsg', { project: vars.project })
          : t('apps.removedMsg', { project: vars.project }),
      });
      invalidate();
      setRemoving(null);
    },
    onError: (e, vars) => {
      setResult({ ok: false, msg: errMsg(e, t('apps.failedRemove', { project: vars.project })) });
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
        <LoadingState label={t('apps.loadingInstalledApps')} />
      ) : projectsQ.isError ? (
        <ErrorState error={projectsQ.error} onRetry={() => projectsQ.refetch()} />
      ) : projects.length === 0 ? (
        <div className="card flex flex-col items-start gap-3 p-5 text-sm text-slate-500 dark:text-slate-400">
          {t('apps.nothingInstalled')}
          <button type="button" className="btn-primary" onClick={onBrowse}>
            <Package className="h-4 w-4" aria-hidden /> {t('apps.browseAvailable')}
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
                      <span className="text-xs text-slate-400">
                        {t('apps.servicesCount', { count: p.services })}
                      </span>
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
                    {busy ? t('apps.upgrading') : t('apps.upgrade')}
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
                    <Trash2 className="h-4 w-4" /> {t('common.remove')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={!!removing}
        title={t('apps.removeApp')}
        destructive
        busy={removeMut.isPending}
        confirmLabel={t('common.remove')}
        message={
          removing ? (
            <div className="space-y-3">
              <p>
                {t('apps.removeAppPre')} <strong>{removing.project}</strong> (<code className="font-mono">docker compose down</code>)?
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={removeData}
                  onChange={(e) => setRemoveData(e.target.checked)}
                />
                {t('apps.alsoDeleteData')}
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
