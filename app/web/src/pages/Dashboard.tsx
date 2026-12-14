import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWindows } from '../components/desktop/windowManager';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  BatteryCharging,
  Clock,
  Cpu,
  Database,
  Gauge,
  HardDrive,
  LineChart,
  MemoryStick,
  Network,
  Plug,
  Settings,
  Timer,
} from 'lucide-react';
import { api, errMsg } from '../api/client';
import type {
  BackupJob,
  MetricsHistory,
  MetricsRange,
  SmartTestStatus,
  System,
  UpsPolicy,
  UpsStatus,
  ZfsPool,
} from '../lib/types';
import { useSystemWs } from '../hooks/useSystemWs';
import {
  cx,
  formatBitrate,
  formatBytes,
  formatBytesFromKb,
  formatUptime,
} from '../lib/format';
import { PageHeader } from '../components/PageHeader';
import { StatCard } from '../components/StatCard';
import { Badge, type BadgeTone } from '../components/Badge';
import { ProgressBar } from '../components/ProgressBar';
import { Sparkline } from '../components/Sparkline';
import { Modal } from '../components/Modal';
import { FormField } from '../components/FormField';
import { SubmitError } from '../components/SubmitError';
import { ErrorState, LoadingState } from '../components/states';
import { useT } from '../lib/i18n';

export function Dashboard() {
  const { t } = useT();
  const { open } = useWindows();
  const { sample, history, status } = useSystemWs();

  const systemQ = useQuery({
    queryKey: ['system'],
    queryFn: () => api.get<System>('/system'),
    staleTime: 60_000,
  });

  const zfsQ = useQuery({
    queryKey: ['storage', 'zfs'],
    queryFn: () => api.get<ZfsPool[]>('/storage/zfs'),
  });

  const selfTestQ = useQuery({
    queryKey: ['storage', 'selftest'],
    queryFn: () => api.get<SmartTestStatus[]>('/storage/selftest'),
  });

  const failedSelfTests = (selfTestQ.data ?? []).filter(
    (d) => d.lastResult && !d.lastResult.passed,
  );

  const backupsQ = useQuery({
    queryKey: ['backups'],
    queryFn: () => api.get<BackupJob[]>('/backups'),
  });
  const failedBackups = (backupsQ.data ?? []).filter((b) => b.lastRun && !b.lastRun.ok);

  const system = systemQ.data;

  // Prefer live mem from the websocket, fall back to /api/system.
  const memUsedKb = sample?.mem.usedKb ?? system?.mem.usedKb ?? 0;
  const memTotalKb = sample?.mem.totalKb ?? system?.mem.totalKb ?? 0;
  const memPct = memTotalKb > 0 ? (memUsedKb / memTotalKb) * 100 : 0;

  const cpuPct = sample?.cpuPct ?? 0;
  const cpuHistory = useMemo(() => history.map((h) => h.cpuPct), [history]);

  // Sum net across interfaces for the headline rate.
  const totalRx = sample ? sample.net.reduce((a, n) => a + n.rxBps, 0) : 0;
  const totalTx = sample ? sample.net.reduce((a, n) => a + n.txBps, 0) : 0;

  const loadAvg = sample?.load ?? system?.cpu.loadAvg ?? [];

  if (systemQ.isLoading) return <LoadingState label={t('dashboard.loadingSystem')} />;
  if (systemQ.isError) return <ErrorState error={systemQ.error} onRetry={() => systemQ.refetch()} />;

  return (
    <div>
      <PageHeader
        title={t('dashboard.title')}
        description={t('dashboard.description')}
        actions={
          <Badge tone={status === 'open' ? 'success' : status === 'connecting' ? 'warning' : 'danger'}>
            <Activity className="h-3 w-3" />
            {status === 'open'
              ? t('dashboard.statusLive')
              : status === 'connecting'
                ? t('dashboard.statusConnecting')
                : t('dashboard.statusOffline')}
          </Badge>
        }
      />

      {/* Host summary */}
      <div className="card mb-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="rounded-xl bg-accent-50 p-3 text-accent-600 dark:bg-accent-500/10 dark:text-accent-400">
            <HardDrive className="h-6 w-6" />
          </div>
          <div>
            <p className="text-lg font-semibold text-slate-900 dark:text-slate-50">
              {system?.hostname}
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {system?.os} · {system?.kernel}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {system?.isProxmox ? (
            <Badge tone="accent">Proxmox{system.pveVersion ? ` ${system.pveVersion}` : ''}</Badge>
          ) : (
            <Badge tone="neutral">{t('dashboard.standaloneLinux')}</Badge>
          )}
          <Badge tone="info">
            <Clock className="h-3 w-3" /> {t('dashboard.up', { uptime: formatUptime(system?.uptimeSec) })}
          </Badge>
        </div>
      </div>

      {/* Live stat cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          title="CPU"
          icon={Cpu}
          value={`${cpuPct.toFixed(0)}%`}
          subtitle={system?.cpu.model}
          footer={
            <div className="text-accent-500">
              <Sparkline values={cpuHistory} />
            </div>
          }
        />

        <StatCard
          title={t('dashboard.memory')}
          icon={MemoryStick}
          value={`${memPct.toFixed(0)}%`}
          subtitle={`${formatBytesFromKb(memUsedKb)} / ${formatBytesFromKb(memTotalKb)}`}
          footer={<ProgressBar value={memPct} autoTone />}
        />

        <StatCard
          title={t('dashboard.network')}
          icon={Network}
          value={
            <span className="flex items-center gap-3 text-base">
              <span className="flex items-center gap-1 text-emerald-500">
                <ArrowDownToLine className="h-4 w-4" /> {formatBitrate(totalRx)}
              </span>
              <span className="flex items-center gap-1 text-sky-500">
                <ArrowUpFromLine className="h-4 w-4" /> {formatBitrate(totalTx)}
              </span>
            </span>
          }
          subtitle={
            sample?.net.length
              ? t('dashboard.interfaces', { count: sample.net.length })
              : t('dashboard.awaitingData')
          }
        />

        <StatCard
          title={t('dashboard.loadAverage')}
          icon={Activity}
          value={
            <span className="tabular-nums">
              {loadAvg.length === 3
                ? loadAvg.map((n) => n.toFixed(2)).join('  ')
                : '—'}
            </span>
          }
          subtitle={t('dashboard.coresLoad', { cores: system?.cpu.cores ?? '—' })}
        />
      </div>

      {/* UPS (hidden when no UPS / NUT is present) */}
      <UpsCard />

      {/* SMART self-test failures */}
      {failedSelfTests.length > 0 && (
        <div className="card mt-6 flex items-center gap-3 border-l-2 border-rose-500 p-4 text-sm">
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-500" aria-hidden />
          <span className="text-slate-700 dark:text-slate-200">
            {t('dashboard.smartFailed')}{' '}
            <span className="font-medium text-rose-500">
              {failedSelfTests.map((d) => d.disk).join(', ')}
            </span>
          </span>
        </div>
      )}

      {/* Backup failures */}
      {failedBackups.length > 0 && (
        <div className="card mt-6 flex items-center gap-3 border-l-2 border-rose-500 p-4 text-sm">
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-500" aria-hidden />
          <span className="text-slate-700 dark:text-slate-200">
            {t('dashboard.backupFailed')}{' '}
            <span className="font-medium text-rose-500">
              {failedBackups.map((b) => b.name).join(', ')}
            </span>
          </span>
        </div>
      )}

      {/* Metrics history */}
      <MetricsHistoryCard />

      {/* Storage usage summary */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="card p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
              <Database className="h-4 w-4 text-slate-400" /> {t('dashboard.zfsPools')}
            </h2>
            <button
              type="button"
              onClick={() => open('storage', { w: 960, h: 660 })}
              className="text-sm font-medium text-accent-400 hover:underline"
            >
              {t('dashboard.viewStorage')}
            </button>
          </div>

          {zfsQ.isLoading ? (
            <LoadingState label={t('dashboard.loadingPools')} />
          ) : zfsQ.isError ? (
            <ErrorState error={zfsQ.error} onRetry={() => zfsQ.refetch()} />
          ) : zfsQ.data && zfsQ.data.length > 0 ? (
            <div className="space-y-4">
              {zfsQ.data.map((p) => (
                <div key={p.pool}>
                  <div className="mb-1 flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{p.pool}</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {formatBytes(p.allocBytes)} / {formatBytes(p.sizeBytes)} · {p.capPct}%
                    </span>
                  </div>
                  <ProgressBar value={p.capPct} autoTone />
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              {t('dashboard.noZfsPools')}
            </p>
          )}
        </div>

        <div className="card p-5">
          <h2 className="mb-4 font-semibold text-slate-900 dark:text-slate-50">{t('dashboard.quickLinks')}</h2>
          <div className="space-y-2">
            <QuickLink appKey="storage" w={960} h={660} icon={HardDrive} label={t('dashboard.linkStorage')} />
            <QuickLink appKey="shares" w={900} h={600} icon={Network} label={t('dashboard.linkShares')} />
            <QuickLink appKey="users" w={880} h={600} icon={Cpu} label={t('dashboard.linkUsers')} />
            <QuickLink appKey="files" w={1000} h={680} icon={Database} label={t('dashboard.linkFiles')} />
          </div>
        </div>
      </div>
    </div>
  );
}

const RANGES: { key: MetricsRange; label: string }[] = [
  { key: '1h', label: '1h' },
  { key: '24h', label: '24h' },
  { key: '7d', label: '7d' },
];

function HistoryChart({
  label,
  values,
  color,
  caption,
}: {
  label: string;
  values: number[];
  color: string;
  caption: string;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{label}</span>
        <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{caption}</span>
      </div>
      <div className={color}>
        <Sparkline values={values} />
      </div>
    </div>
  );
}

function MetricsHistoryCard() {
  const { t } = useT();
  const [range, setRange] = useState<MetricsRange>('1h');
  const historyQ = useQuery({
    queryKey: ['system', 'metrics', range],
    queryFn: () => api.get<MetricsHistory>(`/system/metrics?range=${range}`),
    refetchInterval: 60_000,
  });

  const points = historyQ.data?.points ?? [];
  const cpu = points.map((p) => p.cpu);
  const mem = points.map((p) => p.memPct);
  const net = points.map((p) => p.rxBps + p.txBps);
  const peakCpu = cpu.length ? Math.max(...cpu) : 0;
  const peakMem = mem.length ? Math.max(...mem) : 0;
  const peakNet = net.length ? Math.max(...net) : 0;

  return (
    <div className="card mt-6 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <LineChart className="h-4 w-4 text-slate-400" /> {t('dashboard.history')}
        </h2>
        <div className="flex overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
          {RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => setRange(r.key)}
              className={cx(
                'px-3 py-1 text-xs font-medium transition-colors',
                range === r.key
                  ? 'bg-accent-500 text-white'
                  : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800',
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {historyQ.isLoading ? (
        <LoadingState label={t('dashboard.loadingHistory')} />
      ) : points.length < 2 ? (
        <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('dashboard.collectingData')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          <HistoryChart
            label="CPU"
            values={cpu}
            color="text-accent-500"
            caption={t('dashboard.peak', { value: `${peakCpu.toFixed(0)}%` })}
          />
          <HistoryChart
            label={t('dashboard.memory')}
            values={mem}
            color="text-violet-500"
            caption={t('dashboard.peak', { value: `${peakMem.toFixed(0)}%` })}
          />
          <HistoryChart
            label={t('dashboard.network')}
            values={net}
            color="text-emerald-500"
            caption={t('dashboard.peak', { value: formatBitrate(peakNet) })}
          />
        </div>
      )}
    </div>
  );
}

function QuickLink({
  appKey,
  w,
  h,
  icon: Icon,
  label,
}: {
  appKey: string;
  w: number;
  h: number;
  icon: typeof HardDrive;
  label: string;
}) {
  const { open } = useWindows();
  return (
    <button
      type="button"
      onClick={() => open(appKey, { w, h })}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-accent-500/10 hover:text-accent-300"
    >
      <Icon className="h-4 w-4 text-zinc-400" />
      {label}
    </button>
  );
}

function upsBadge(ups: UpsStatus, t: (key: string) => string): { tone: BadgeTone; label: string } {
  if (ups.lowBattery) return { tone: 'danger', label: t('dashboard.upsLowBattery') };
  if (ups.onBattery) return { tone: 'warning', label: t('dashboard.upsOnBattery') };
  if (ups.online) return { tone: 'success', label: t('dashboard.upsOnline') };
  return { tone: 'neutral', label: ups.status ?? t('dashboard.upsUnknown') };
}

function UpsMetric({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: typeof HardDrive;
}) {
  return (
    <div>
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-slate-400">
        <Icon className="h-3 w-3" aria-hidden /> {label}
      </p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
        {value}
      </p>
    </div>
  );
}

function UpsCard() {
  const { t } = useT();
  const { open } = useWindows();
  const [editing, setEditing] = useState(false);
  const upsQ = useQuery({
    queryKey: ['system', 'ups'],
    queryFn: () => api.get<UpsStatus>('/system/ups'),
    refetchInterval: 10_000,
  });

  const ups = upsQ.data;
  // Hidden entirely when there is no UPS / NUT is not installed.
  if (!ups?.available) return null;

  const badge = upsBadge(ups, t);

  return (
    <div className="card mt-6 p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <BatteryCharging className="h-4 w-4 text-slate-400" /> UPS
          {ups.model && (
            <span className="text-sm font-normal text-slate-500 dark:text-slate-400">
              · {ups.model}
            </span>
          )}
        </h2>
        <div className="flex items-center gap-2">
          <Badge tone={badge.tone}>{badge.label}</Badge>
          <button
            type="button"
            className="btn-ghost h-8 gap-1.5 px-2 text-sm"
            // proxsyno's policy only drives NUT; apcupsd enforces its own
            // config, so send the user to its editor in the UPS settings app.
            onClick={() =>
              ups.provider === 'nut' ? setEditing(true) : open('ups', { w: 760, h: 640 })
            }
          >
            <Settings className="h-4 w-4" aria-hidden /> {t('dashboard.shutdownPolicy')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4">
        <UpsMetric
          label={t('dashboard.upsBattery')}
          icon={BatteryCharging}
          value={ups.batteryPct !== undefined ? `${ups.batteryPct}%` : '—'}
        />
        <UpsMetric
          label={t('dashboard.upsLoad')}
          icon={Gauge}
          value={ups.loadPct !== undefined ? `${ups.loadPct}%` : '—'}
        />
        <UpsMetric
          label={t('dashboard.upsRuntime')}
          icon={Timer}
          value={ups.runtimeSec !== undefined ? formatUptime(ups.runtimeSec) : '—'}
        />
      </div>

      {ups.batteryPct !== undefined && (
        <div className="mt-4">
          {/* Charge: low is bad, so the tone runs opposite to a usage bar. */}
          <ProgressBar
            value={ups.batteryPct}
            tone={ups.batteryPct < 25 ? 'danger' : ups.batteryPct < 50 ? 'warning' : 'success'}
          />
        </div>
      )}

      {editing && <UpsPolicyModal onClose={() => setEditing(false)} />}
    </div>
  );
}

function UpsPolicyModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const policyQ = useQuery({
    queryKey: ['system', 'ups', 'policy'],
    queryFn: () => api.get<UpsPolicy>('/system/ups/policy'),
  });

  const [enabled, setEnabled] = useState(false);
  const [onBatterySeconds, setOnBatterySeconds] = useState(300);
  const [minBatteryPct, setMinBatteryPct] = useState(20);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Seed the form once from the fetched policy.
  if (policyQ.data && !loaded) {
    setEnabled(policyQ.data.enabled);
    setOnBatterySeconds(policyQ.data.onBatterySeconds);
    setMinBatteryPct(policyQ.data.minBatteryPct);
    setLoaded(true);
  }

  const mut = useMutation({
    mutationFn: () =>
      api.put<UpsPolicy>('/system/ups/policy', {
        enabled,
        onBatterySeconds,
        minBatteryPct,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system', 'ups', 'policy'] });
      onClose();
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      busy={mut.isPending}
      title={
        <span className="flex items-center gap-2">
          <Plug className="h-4 w-4" aria-hidden /> {t('dashboard.upsShutdownPolicy')}
        </span>
      }
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={mut.isPending}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setError(null);
              mut.mutate();
            }}
            disabled={mut.isPending || !loaded}
          >
            <Settings className="h-4 w-4" aria-hidden /> {mut.isPending ? t('common.saving') : t('dashboard.savePolicy')}
          </button>
        </>
      }
    >
      {error && <SubmitError message={error} />}

      <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-accent-600 focus:ring-accent-500"
        />
        {t('dashboard.enableAutoShutdown')}
      </label>

      <FormField label={t('dashboard.shutdownAfterSeconds')}>
        <input
          type="number"
          min={0}
          max={86400}
          className="input"
          value={onBatterySeconds}
          onChange={(e) => setOnBatterySeconds(e.target.valueAsNumber || 0)}
        />
      </FormField>

      <FormField label={t('dashboard.shutdownBelowPct')}>
        <input
          type="number"
          min={0}
          max={100}
          className="input"
          value={minBatteryPct}
          onChange={(e) => setMinBatteryPct(e.target.valueAsNumber || 0)}
        />
      </FormField>

      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        {t('dashboard.policyNote')}
      </p>
    </Modal>
  );
}
