import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Camera,
  Container,
  Cpu,
  Gauge,
  HardDrive,
  LineChart,
  ListChecks,
  MemoryStick,
  MonitorPlay,
  Play,
  Power,
  RotateCcw,
  Sliders,
  Square,
  TerminalSquare,
} from 'lucide-react';
import { api, pve } from '../../api/client';
import type { Guest, GuestAction, PveStatusCurrent, RrdPoint, RrdTimeframe } from '../../lib/types';
import { Badge } from '../../components/Badge';
import { ProgressBar } from '../../components/ProgressBar';
import { Sparkline } from '../../components/Sparkline';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import { cx, formatBitrate, formatBytes, formatUptime } from '../../lib/format';
import { guestBase, guestKey } from './util';
import { HardwareTab, OptionsTab } from './GuestConfigTabs';
import { GuestSnapshotsTab } from './GuestSnapshotsTab';
import { GuestBackupTab } from './GuestBackupTab';
import { GuestTasksTab } from './GuestTasksTab';
import { GuestConsole } from './GuestConsole';
import { useT } from '../../lib/i18n';

type TFn = (key: string, vars?: Record<string, string | number>) => string;

const ACTION_KEYS: Record<string, string> = {
  start: 'actionStart',
  stop: 'actionStop',
  reboot: 'actionReboot',
  shutdown: 'actionShutdown',
};

function actionVerb(t: TFn, a: GuestAction): string {
  return t(`guest.${ACTION_KEYS[a] ?? 'actionStart'}`);
}

const STATUS_KEYS: Record<string, string> = {
  running: 'statusRunning',
  stopped: 'statusStopped',
  paused: 'statusPaused',
  unknown: 'statusUnknown',
};

function statusLabel(t: TFn, status: string): string {
  return STATUS_KEYS[status] ? t(`guest.${STATUS_KEYS[status]}`) : status;
}

export type TabId =
  | 'summary'
  | 'metrics'
  | 'hardware'
  | 'options'
  | 'snapshots'
  | 'backup'
  | 'tasks'
  | 'console';

const CONFIRM_ACTIONS: GuestAction[] = ['stop', 'reboot', 'shutdown'];

export function GuestDetail({ guest, initialTab = 'summary' }: { guest: Guest; initialTab?: TabId }) {
  const { t } = useT();
  const isQemu = guest.type === 'qemu';
  const [tab, setTab] = useState<TabId>(initialTab);

  const tabs: { id: TabId; label: string; icon: typeof Gauge }[] = [
    { id: 'summary', label: t('guest.tabSummary'), icon: Gauge },
    { id: 'metrics', label: t('guest.tabMetrics'), icon: LineChart },
    { id: 'hardware', label: isQemu ? t('guest.tabHardware') : t('guest.tabResources'), icon: isQemu ? Cpu : Container },
    { id: 'options', label: t('guest.tabOptions'), icon: Sliders },
    { id: 'snapshots', label: t('guest.tabSnapshots'), icon: Camera },
    { id: 'backup', label: t('guest.tabBackup'), icon: Archive },
    { id: 'tasks', label: t('guest.tabTasks'), icon: ListChecks },
    { id: 'console', label: t('guest.tabConsole'), icon: TerminalSquare },
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800">
        {tabs.map((t) => (
          <TabButton key={t.id} active={tab === t.id} onClick={() => setTab(t.id)} icon={t.icon} label={t.label} />
        ))}
      </div>

      {tab === 'summary' && <SummaryTab guest={guest} />}
      {tab === 'metrics' && <MetricsTab guest={guest} />}
      {tab === 'hardware' && <HardwareTab guest={guest} />}
      {tab === 'options' && <OptionsTab guest={guest} />}
      {tab === 'snapshots' && <GuestSnapshotsTab guest={guest} />}
      {tab === 'backup' && <GuestBackupTab guest={guest} />}
      {tab === 'tasks' && <GuestTasksTab guest={guest} />}
      {tab === 'console' && <GuestConsole guest={guest} />}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Gauge;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        '-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
        active
          ? 'border-accent-500 text-accent-600 dark:text-accent-400'
          : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
      )}
    >
      <Icon className="h-4 w-4" aria-hidden />
      {label}
    </button>
  );
}

/* -------------------------------- summary -------------------------------- */

function SummaryTab({ guest }: { guest: Guest }) {
  const { t } = useT();
  const qc = useQueryClient();
  const statusQ = useQuery({
    queryKey: guestKey(guest, 'status'),
    queryFn: () => pve.get<PveStatusCurrent>(`${guestBase(guest)}/status/current`),
    refetchInterval: 5000,
  });

  const [pending, setPending] = useState<GuestAction | null>(null);

  const actionMut = useMutation({
    mutationFn: (action: GuestAction) => pve.post(`${guestBase(guest)}/status/${action}`),
    onSettled: () => qc.invalidateQueries({ queryKey: guestKey(guest, 'status') }),
  });

  const runAction = (action: GuestAction) => {
    if (CONFIRM_ACTIONS.includes(action)) setPending(action);
    else actionMut.mutate(action);
  };

  if (statusQ.isLoading) return <LoadingState label={t('guest.loadingStatus')} />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;

  const st = statusQ.data ?? {};
  const status = (st.status as string) ?? guest.status;
  const running = status === 'running';
  const cpuPct = (st.cpu ?? guest.cpu ?? 0) * 100;
  const mem = st.mem ?? guest.mem;
  const maxmem = st.maxmem ?? guest.maxmem;
  const disk = st.disk ?? guest.disk;
  const maxdisk = st.maxdisk ?? guest.maxdisk;
  const uptime = st.uptime ?? guest.uptimeSec;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="flex items-center gap-3">
          {guest.type === 'qemu' ? (
            <MonitorPlay className="h-5 w-5 text-slate-400" aria-hidden />
          ) : (
            <Container className="h-5 w-5 text-slate-400" aria-hidden />
          )}
          <div>
            <p className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {guest.name || `guest-${guest.vmid}`}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('guest.summarySubtitle', {
                kind: guest.type === 'qemu' ? 'VM' : 'LXC',
                vmid: guest.vmid,
                node: guest.node,
                uptime: running ? formatUptime(uptime) : '—',
              })}
            </p>
          </div>
          <StatusBadge status={status} />
        </div>
        <div className="flex gap-2">
          {running ? (
            <>
              <button className="btn-secondary" disabled={actionMut.isPending} onClick={() => runAction('reboot')}>
                <RotateCcw className="h-4 w-4" /> {t('guest.actionReboot')}
              </button>
              <button className="btn-secondary" disabled={actionMut.isPending} onClick={() => runAction('shutdown')}>
                <Power className="h-4 w-4" /> {t('guest.actionShutdown')}
              </button>
              <button className="btn-danger" disabled={actionMut.isPending} onClick={() => runAction('stop')}>
                <Square className="h-4 w-4" /> {t('guest.actionStop')}
              </button>
            </>
          ) : (
            <button className="btn-primary" disabled={actionMut.isPending} onClick={() => runAction('start')}>
              <Play className="h-4 w-4" /> {t('guest.actionStart')}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <MetricCard icon={Cpu} label="CPU" detail={`${cpuPct.toFixed(1)}%`}>
          <ProgressBar value={cpuPct} autoTone />
        </MetricCard>
        <MetricCard
          icon={MemoryStick}
          label={t('guest.memory')}
          detail={`${formatBytes(mem)} / ${formatBytes(maxmem)}`}
        >
          <ProgressBar value={maxmem ? (mem / maxmem) * 100 : 0} autoTone />
        </MetricCard>
        <MetricCard
          icon={HardDrive}
          label={t('guest.disk')}
          detail={`${formatBytes(disk)} / ${formatBytes(maxdisk)}`}
        >
          <ProgressBar value={maxdisk ? (disk / maxdisk) * 100 : 0} autoTone />
        </MetricCard>
      </div>

      <ConfirmDialog
        open={!!pending}
        title={pending ? t('guest.actionGuestTitle', { action: actionVerb(t, pending) }) : ''}
        message={
          pending ? (
            <>
              {actionVerb(t, pending)} <strong>{guest.name}</strong> ({guest.type === 'qemu' ? 'VM' : 'LXC'}{' '}
              {guest.vmid})?
            </>
          ) : (
            ''
          )
        }
        confirmLabel={pending ? actionVerb(t, pending) : t('common.confirm')}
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

function MetricCard({
  icon: Icon,
  label,
  detail,
  children,
}: {
  icon: typeof Cpu;
  label: string;
  detail: string;
  children: ReactNode;
}) {
  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
          <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
        </span>
        <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{detail}</span>
      </div>
      {children}
    </div>
  );
}

/* -------------------------------- metrics -------------------------------- */

const TIMEFRAMES: { key: RrdTimeframe; labelKey: string }[] = [
  { key: 'hour', labelKey: 'guest.timeframeHour' },
  { key: 'day', labelKey: 'guest.timeframeDay' },
  { key: 'week', labelKey: 'guest.timeframeWeek' },
];

function MetricsTab({ guest }: { guest: Guest }) {
  const { t } = useT();
  const [timeframe, setTimeframe] = useState<RrdTimeframe>('hour');
  const rrdQ = useQuery({
    queryKey: guestKey(guest, 'rrddata', timeframe),
    queryFn: () =>
      api.get<RrdPoint[]>(
        `/proxmox/${guest.node}/${guest.type}/${guest.vmid}/rrddata?timeframe=${timeframe}`,
      ),
    refetchInterval: 60_000,
  });

  const points = rrdQ.data ?? [];
  const cpu = points.map((p) => p.cpuPct);
  const mem = points.map((p) => p.memUsed);
  const net = points.map((p) => p.netinBps + p.netoutBps);
  const memTotal = points.reduce((m, p) => Math.max(m, p.memTotal), 0);
  const peakCpu = cpu.length ? Math.max(...cpu) : 0;
  const peakMem = mem.length ? Math.max(...mem) : 0;
  const peakNet = net.length ? Math.max(...net) : 0;

  return (
    <div className="card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <LineChart className="h-4 w-4 text-slate-400" /> {t('guest.metricsHistory')}
        </h2>
        <div className="flex overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.key}
              type="button"
              onClick={() => setTimeframe(tf.key)}
              className={cx(
                'px-3 py-1 text-xs font-medium transition-colors',
                timeframe === tf.key
                  ? 'bg-accent-500 text-white'
                  : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800',
              )}
            >
              {t(tf.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {rrdQ.isLoading ? (
        <LoadingState label={t('guest.loadingMetrics')} />
      ) : rrdQ.isError ? (
        <ErrorState error={rrdQ.error} onRetry={() => rrdQ.refetch()} />
      ) : points.length < 2 ? (
        <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('guest.noMetrics')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          <HistoryChart
            label="CPU"
            values={cpu}
            color="text-accent-500"
            caption={t('guest.peak', { value: `${peakCpu.toFixed(0)}%` })}
          />
          <HistoryChart
            label={t('guest.memory')}
            values={mem}
            color="text-violet-500"
            caption={t('guest.peak', {
              value: `${formatBytes(peakMem)}${memTotal ? ` / ${formatBytes(memTotal)}` : ''}`,
            })}
          />
          <HistoryChart
            label={t('guest.networkInOut')}
            values={net}
            color="text-emerald-500"
            caption={t('guest.peak', { value: formatBitrate(peakNet) })}
          />
        </div>
      )}
    </div>
  );
}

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

function StatusBadge({ status }: { status: string }) {
  const { t } = useT();
  const tone =
    status === 'running'
      ? 'success'
      : status === 'paused'
        ? 'warning'
        : status === 'stopped'
          ? 'neutral'
          : 'danger';
  return <Badge tone={tone}>{statusLabel(t, status)}</Badge>;
}
