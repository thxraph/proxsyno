import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Loader2, Package, RefreshCw, Server, Terminal } from 'lucide-react';
import { api, pve } from '../../api/client';
import { useT } from '../../lib/i18n';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge } from '../../components/Badge';
import { ProgressBar } from '../../components/ProgressBar';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import type { AptUpgradeStatus } from '../../lib/types';
import { asArray, num, str, type PveObj } from './util';

export function UpdatesTab({ node }: { node: string }) {
  const { t } = useT();
  const qc = useQueryClient();

  const updatesQ = useQuery({
    queryKey: ['node', 'apt-update', node],
    queryFn: () => pve.get<PveObj[]>(`/pve/nodes/${node}/apt/update`),
  });

  const reposQ = useQuery({
    queryKey: ['node', 'apt-repos', node],
    queryFn: () => pve.get<PveObj>(`/pve/nodes/${node}/apt/repositories`),
  });

  // POST refreshes the package index (apt update); it does NOT upgrade anything.
  const refreshMut = useMutation({
    mutationFn: () => pve.post(`/pve/nodes/${node}/apt/update`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['node', 'apt-update', node] }),
  });

  // Host upgrade (apt dist-upgrade) runs on the machine proxsyno runs on and
  // streams progress to a log we poll while it's running.
  const [confirmUpgrade, setConfirmUpgrade] = useState(false);
  const upgradeStatusQ = useQuery({
    queryKey: ['system', 'apt-upgrade'],
    queryFn: () => api.get<AptUpgradeStatus>('/system/apt-upgrade/status'),
    refetchInterval: (q) => (q.state.data?.running ? 1500 : false),
  });
  const upgrading = upgradeStatusQ.data?.running ?? false;
  const upgradeLog = upgradeStatusQ.data?.log ?? '';

  // apt-upgrade has no true percentage, so we creep the bar forward on each poll
  // while it runs (capped so it never claims to finish) and snap to 100% when it
  // ends. Unlike the self-update, this upgrades the host — proxsyno keeps running,
  // so there's no restart/reload step.
  const [progress, setProgress] = useState(0);

  const startUpgradeMut = useMutation({
    mutationFn: () => api.post('/system/apt-upgrade', undefined),
    onSuccess: () => {
      setConfirmUpgrade(false);
      setProgress(5);
      upgradeStatusQ.refetch();
    },
  });

  // Nudge the bar forward on each status poll while the upgrade runs.
  useEffect(() => {
    if (upgrading) setProgress((p) => (p < 5 ? 5 : Math.min(90, p + 6)));
  }, [upgrading, upgradeStatusQ.dataUpdatedAt]);

  // When an upgrade finishes, refresh the available-updates list and fill the bar.
  const wasUpgrading = useRef(false);
  useEffect(() => {
    if (wasUpgrading.current && !upgrading) {
      qc.invalidateQueries({ queryKey: ['node', 'apt-update', node] });
      setProgress(100);
    }
    wasUpgrading.current = upgrading;
  }, [upgrading, node, qc]);

  const updateCount = updatesQ.data?.length ?? 0;

  const updateColumns: Column<PveObj>[] = [
    {
      key: 'pkg',
      header: t('node.colPackage'),
      render: (p) => <span className="font-mono text-xs text-zinc-200">{str(p, 'Package')}</span>,
    },
    {
      key: 'version',
      header: t('node.colNewVersion'),
      render: (p) => <span className="font-mono text-xs text-emerald-400">{str(p, 'Version')}</span>,
    },
    {
      key: 'old',
      header: t('node.colInstalled'),
      render: (p) => <span className="font-mono text-xs text-zinc-500">{str(p, 'OldVersion') || '—'}</span>,
    },
    {
      key: 'title',
      header: t('node.colDescription'),
      render: (p) => <span className="text-zinc-400">{str(p, 'Title') || str(p, 'Description')}</span>,
    },
  ];

  // Repositories are returned as { files: [{ path, repositories: [...] }], ... }.
  const repoFiles = asArray(reposQ.data?.files);

  return (
    <div className="flex flex-col gap-px">
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Package className="h-4 w-4 text-zinc-400" aria-hidden /> {t('node.availableUpdates')}
            {updatesQ.data && <Badge tone={updatesQ.data.length ? 'warning' : 'success'}>{updatesQ.data.length}</Badge>}
          </h3>
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={() => refreshMut.mutate()} disabled={refreshMut.isPending}>
              <RefreshCw className="h-4 w-4" aria-hidden /> {refreshMut.isPending ? t('node.refreshing') : t('common.refresh')}
            </button>
            <button
              className="btn-primary"
              onClick={() => setConfirmUpgrade(true)}
              disabled={upgrading || updateCount === 0}
              title="apt-get update && apt-get dist-upgrade on this host"
            >
              {upgrading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4" aria-hidden />
              )}
              {upgrading ? t('node.installing') : t('node.installUpdates')}
            </button>
          </div>
        </div>
        {updatesQ.isLoading ? (
          <LoadingState label={t('node.readingUpdates')} />
        ) : updatesQ.isError ? (
          <ErrorState error={updatesQ.error} onRetry={() => updatesQ.refetch()} />
        ) : (
          <DataTable
            columns={updateColumns}
            rows={updatesQ.data ?? []}
            rowKey={(p) => str(p, 'Package')}
            emptyMessage={t('node.upToDate')}
          />
        )}
      </div>

      {(upgrading || upgradeLog) && (
        <div className="card p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Terminal className="h-4 w-4 text-zinc-400" aria-hidden /> {t('node.upgradeProgress')}
            {upgrading ? (
              <Badge tone="warning">{t('node.running')}</Badge>
            ) : (
              <Badge tone="success">{t('node.finished')}</Badge>
            )}
          </h3>
          {(upgrading || progress === 100) && (
            <ProgressBar
              value={progress}
              tone={progress === 100 ? 'success' : 'accent'}
              showLabel
              className="mb-3"
            />
          )}
          <pre className="max-h-[45vh] overflow-auto rounded-lg bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-300">
            {upgradeLog.trim() || t('node.starting')}
          </pre>
          {!upgrading && (
            <p className="mt-2 text-xs text-zinc-500">
              {t('node.rebootNote')}
            </p>
          )}
        </div>
      )}

      <div className="card p-4">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Server className="h-4 w-4 text-zinc-400" aria-hidden /> {t('node.aptRepositories')}
        </h3>
        {reposQ.isLoading ? (
          <LoadingState label={t('node.readingRepos')} />
        ) : reposQ.isError ? (
          <ErrorState error={reposQ.error} onRetry={() => reposQ.refetch()} />
        ) : repoFiles.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">{t('node.noRepoFiles')}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {repoFiles.map((file, fi) => (
              <div key={str(file, 'path') || fi}>
                <p className="mb-1 font-mono text-xs text-zinc-500">{str(file, 'path')}</p>
                <div className="flex flex-col gap-1">
                  {asArray(file.repositories).map((repo, ri) => (
                    <RepoRow key={ri} repo={repo} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmUpgrade}
        title={t('node.installUpdates')}
        destructive={false}
        busy={startUpgradeMut.isPending}
        confirmLabel={t('node.installConfirm')}
        message={
          <>
            {t('node.confirmUpgradeRun')} <code className="font-mono">apt-get update &amp;&amp; apt-get dist-upgrade</code>{' '}
            {t('node.confirmUpgradeHost', { count: updateCount })}
          </>
        }
        onCancel={() => setConfirmUpgrade(false)}
        onConfirm={() => startUpgradeMut.mutate()}
      />
    </div>
  );
}

function RepoRow({ repo }: { repo: PveObj }) {
  const { t } = useT();
  const enabled = num(repo, 'Enabled') !== 0;
  const uris = asArray<string>(repo.URIs).join(' ');
  const suites = asArray<string>(repo.Suites).join(' ');
  const comps = asArray<string>(repo.Components).join(' ');
  return (
    <div className="flex items-center gap-2 rounded-md bg-zinc-950 px-3 py-2">
      <Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? t('common.enabled') : t('common.disabled')}</Badge>
      <span className="truncate font-mono text-xs text-zinc-300" title={`${uris} ${suites} ${comps}`}>
        {uris} <span className="text-zinc-500">{suites}</span> <span className="text-zinc-600">{comps}</span>
      </span>
    </div>
  );
}
