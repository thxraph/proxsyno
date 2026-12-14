import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Box,
  Boxes,
  CalendarClock,
  Database,
  HardDrive,
  Layers,
  Play,
  Plus,
  PowerOff,
  RefreshCw,
  Save,
  ShieldCheck,
  Square,
  Thermometer,
  Wrench,
  X,
} from 'lucide-react';
import { api, errMsg } from '../api/client';
import type {
  BtrfsFilesystem,
  DistroChecks,
  Disk,
  RaidArray,
  RaidMember,
  ScrubFrequency,
  ScrubSchedule,
  ScrubStatus,
  Smart,
  SmartHistory,
  SmartHistoryRange,
  SmartTestFrequency,
  SmartTestSchedule,
  SmartTestStatus,
  SmartTestType,
  ZfsPool,
  ZfsScrub,
} from '../lib/types';
import { cx, formatBytes, formatDate } from '../lib/format';
import { PageHeader } from '../components/PageHeader';
import { DataTable, type Column } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Sparkline } from '../components/Sparkline';
import { ProgressBar } from '../components/ProgressBar';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormField } from '../components/FormField';
import { SubmitError } from '../components/SubmitError';
import { ErrorState, LoadingState } from '../components/states';
import { useT } from '../lib/i18n';

type TFn = (key: string, vars?: Record<string, string | number>) => string;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_KEYS = [
  'weekdaySun',
  'weekdayMon',
  'weekdayTue',
  'weekdayWed',
  'weekdayThu',
  'weekdayFri',
  'weekdaySat',
];
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

function weekdayLabel(t: TFn, i: number): string {
  return t(`storage.${WEEKDAY_KEYS[i]}`);
}

function scheduleSummary(t: TFn, s: ScrubSchedule): string {
  if (s.frequency === 'disabled') return t('storage.notScheduled');
  const time = `${pad2(s.hour)}:${pad2(s.minute)}`;
  if (s.frequency === 'weekly')
    return t('storage.scrubWeeklySummary', { day: weekdayLabel(t, s.weekday), time });
  return t('storage.scrubMonthlySummary', { day: s.day, time });
}

// Flatten the disk tree into rows with a depth marker for indentation.
interface FlatDisk extends Disk {
  _depth: number;
  _id: string;
}

function flatten(disks: Disk[], depth = 0, prefix = ''): FlatDisk[] {
  const out: FlatDisk[] = [];
  for (const d of disks) {
    const id = `${prefix}${d.name}`;
    out.push({ ...d, _depth: depth, _id: id });
    if (d.children && d.children.length) {
      out.push(...flatten(d.children, depth + 1, `${id}/`));
    }
  }
  return out;
}

const TYPE_TONE: Record<Disk['type'], Parameters<typeof Badge>[0]['tone']> = {
  disk: 'accent',
  part: 'neutral',
  raid: 'info',
  lvm: 'warning',
  crypt: 'danger',
};

function SmartBadge({ disk }: { disk: string }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['storage', 'smart', disk],
    queryFn: () => api.get<Smart>(`/storage/smart/${encodeURIComponent(disk)}`),
    retry: false,
    staleTime: 60_000,
  });

  if (q.isLoading) return <span className="text-xs text-slate-400">{t('storage.checking')}</span>;
  if (q.isError || !q.data) return <Badge tone="neutral">N/A</Badge>;

  const s = q.data;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Badge tone={s.healthy === null ? 'neutral' : s.healthy ? 'success' : 'danger'}>
        <ShieldCheck className="h-3 w-3" />
        {s.healthy === null ? t('storage.healthUnknown') : s.healthy ? t('storage.healthy') : t('storage.failing')}
      </Badge>
      {typeof s.temperatureC === 'number' && (
        <span className="inline-flex items-center gap-0.5 text-xs text-slate-500 dark:text-slate-400">
          <Thermometer className="h-3 w-3" />
          {s.temperatureC}°C
        </span>
      )}
    </span>
  );
}

const SMART_RANGES: { key: SmartHistoryRange }[] = [{ key: '7d' }, { key: '30d' }];

const lastDefined = <K extends 'tempC' | 'realloc'>(
  points: SmartHistory['disks'][number]['points'],
  field: K,
): number | undefined => {
  for (let i = points.length - 1; i >= 0; i--) {
    const v = points[i]![field];
    if (v != null) return v;
  }
  return undefined;
};

function SmartHistorySection() {
  const { t } = useT();
  const [range, setRange] = useState<SmartHistoryRange>('7d');
  const q = useQuery({
    queryKey: ['storage', 'smart', 'history', range],
    queryFn: () => api.get<SmartHistory>(`/storage/smart/history?range=${range}`),
    refetchInterval: 5 * 60_000,
  });
  const disks = q.data?.disks ?? [];
  const collecting = disks.length === 0 || disks.every((d) => d.points.length < 2);

  return (
    <section className="mb-8">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t('storage.smartHistory')}
        </h2>
        <div className="flex overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700">
          {SMART_RANGES.map((r) => (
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
              {t(`storage.range${r.key}`)}
            </button>
          ))}
        </div>
      </div>

      {q.isLoading ? (
        <LoadingState label={t('storage.loadingSmartHistory')} />
      ) : collecting ? (
        <p className="card p-6 text-center text-sm text-slate-500 dark:text-slate-400">
          {t('storage.collectingData')}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {disks.map((d) => {
            const temps = d.points.map((p) => p.tempC ?? 0);
            const reallocs = d.points.map((p) => p.realloc ?? 0);
            const lastTemp = lastDefined(d.points, 'tempC');
            const lastRealloc = lastDefined(d.points, 'realloc');
            const peakTemp = temps.length ? Math.max(...temps) : 0;
            return (
              <div key={d.id ?? d.disk} className="card p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span
                    className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100"
                    title={d.id}
                  >
                    <HardDrive className="h-4 w-4 text-slate-400" aria-hidden /> {d.disk}
                    {!d.present && <Badge tone="neutral">{t('storage.diskAbsent')}</Badge>}
                  </span>
                  {lastRealloc != null && (
                    <Badge tone={lastRealloc > 0 ? 'danger' : 'neutral'}>
                      {t('storage.reallocBadge', { count: lastRealloc })}
                    </Badge>
                  )}
                </div>

                <div className="mb-1 flex items-baseline justify-between">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                    {t('storage.temperature')}
                  </span>
                  <span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {lastTemp != null ? `${lastTemp}°C` : '—'}
                    {peakTemp ? ` · ${t('storage.peak', { temp: peakTemp })}` : ''}
                  </span>
                </div>
                <div className="text-orange-500">
                  <Sparkline values={temps} />
                </div>

                <div className="mb-1 mt-2 text-[10px] font-medium uppercase tracking-wide text-slate-400">
                  {t('storage.reallocatedSectors')}
                </div>
                <div className={lastRealloc && lastRealloc > 0 ? 'text-rose-500' : 'text-emerald-500'}>
                  <Sparkline values={reallocs} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function Storage() {
  const { t } = useT();
  const disksQ = useQuery({
    queryKey: ['storage', 'disks'],
    queryFn: () => api.get<Disk[]>('/storage/disks'),
  });
  const raidQ = useQuery({
    queryKey: ['storage', 'raid'],
    queryFn: () => api.get<RaidArray[]>('/storage/raid'),
  });
  const zfsQ = useQuery({
    queryKey: ['storage', 'zfs'],
    queryFn: () => api.get<ZfsPool[]>('/storage/zfs'),
    // Poll faster while a scrub/resilver is running so the progress bar advances.
    refetchInterval: (query) =>
      query.state.data?.some((p) => p.scrub?.state === 'scrubbing' || p.scrub?.state === 'resilvering')
        ? 5000
        : false,
  });
  const btrfsQ = useQuery({
    queryKey: ['storage', 'btrfs'],
    queryFn: () => api.get<BtrfsFilesystem[]>('/storage/btrfs'),
    refetchInterval: (query) =>
      query.state.data?.some((f) => f.scrub?.state === 'running') ? 5000 : false,
  });

  const flatDisks = disksQ.data ? flatten(disksQ.data) : [];

  const diskColumns: Column<FlatDisk>[] = [
    {
      key: 'name',
      header: t('storage.colDevice'),
      render: (d) => (
        <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-slate-100">
          {d._depth === 0 ? (
            <HardDrive className="h-4 w-4 text-slate-400" />
          ) : (
            <Box className="h-3.5 w-3.5 text-slate-400" />
          )}
          {d.name}
        </span>
      ),
    },
    {
      key: 'type',
      header: t('storage.colType'),
      render: (d) => <Badge tone={TYPE_TONE[d.type]}>{d.type}</Badge>,
    },
    {
      key: 'size',
      header: t('storage.colSize'),
      align: 'right',
      render: (d) => <span className="tabular-nums">{formatBytes(d.sizeBytes)}</span>,
    },
    { key: 'fstype', header: t('storage.colFilesystem'), render: (d) => d.fstype ?? '—' },
    {
      key: 'mount',
      header: t('storage.colMountPoint'),
      render: (d) => (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          {d.mountpoint ?? '—'}
        </span>
      ),
    },
    { key: 'model', header: t('storage.colModel'), render: (d) => d.model ?? '—' },
    {
      key: 'smart',
      header: 'SMART',
      render: (d) => (d.type === 'disk' ? <SmartBadge disk={d.name} /> : <span>—</span>),
    },
  ];

  const raidColumns: Column<RaidArray>[] = [
    {
      key: 'device',
      header: t('storage.colArray'),
      render: (r) => (
        <span className="flex items-center gap-2 font-medium">
          <Layers className="h-4 w-4 text-slate-400" />
          {r.device}
        </span>
      ),
    },
    { key: 'level', header: t('storage.colLevel'), render: (r) => <Badge tone="info">{r.level}</Badge> },
    {
      key: 'state',
      header: t('storage.colState'),
      render: (r) => (
        <Badge tone={/active|clean/i.test(r.state) ? 'success' : 'warning'}>{r.state}</Badge>
      ),
    },
    {
      key: 'members',
      header: t('storage.colMembers'),
      align: 'right',
      render: (r) => (
        <span className="tabular-nums">
          {r.active}/{r.total}
        </span>
      ),
    },
    {
      key: 'size',
      header: t('storage.colSize'),
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatBytes(r.sizeBytes)}</span>,
    },
    {
      key: 'spares',
      header: t('storage.colSpares'),
      render: (r) => <RaidSpares array={r} />,
    },
    {
      key: 'sync',
      header: t('storage.colSync'),
      render: (r) =>
        typeof r.syncPct === 'number' ? (
          <ProgressBar value={r.syncPct} tone="warning" showLabel className="w-40" />
        ) : (
          <span className="text-xs text-emerald-600 dark:text-emerald-400">{t('storage.inSync')}</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) => <ReplaceDiskButton array={r} />,
    },
  ];

  const zfsColumns: Column<ZfsPool>[] = [
    {
      key: 'pool',
      header: t('storage.colPool'),
      render: (p) => (
        <span className="flex items-center gap-2 font-medium">
          <Database className="h-4 w-4 text-slate-400" />
          {p.pool}
        </span>
      ),
    },
    {
      key: 'health',
      header: t('storage.colHealth'),
      render: (p) => (
        <Badge tone={/online/i.test(p.health) ? 'success' : 'danger'}>{p.health}</Badge>
      ),
    },
    {
      key: 'usage',
      header: t('storage.colUsage'),
      render: (p) => (
        <div className="w-48">
          <ProgressBar value={p.capPct} autoTone showLabel />
        </div>
      ),
    },
    {
      key: 'alloc',
      header: t('storage.colAllocated'),
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatBytes(p.allocBytes)}</span>,
    },
    {
      key: 'free',
      header: t('storage.colFree'),
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatBytes(p.freeBytes)}</span>,
    },
    {
      key: 'size',
      header: t('storage.colSize'),
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatBytes(p.sizeBytes)}</span>,
    },
    {
      key: 'scrub',
      header: t('storage.colScrub'),
      render: (p) => <ZfsScrubCell scrub={p.scrub} />,
    },
  ];

  const btrfsColumns: Column<BtrfsFilesystem>[] = [
    {
      key: 'fs',
      header: t('storage.colFilesystem'),
      render: (f) => (
        <span className="flex items-center gap-2 font-medium">
          <Boxes className="h-4 w-4 text-slate-400" />
          <span className="flex flex-col">
            <span>{f.label ?? f.mountpoint ?? f.uuid}</span>
            <span className="font-mono text-[10px] text-slate-400">{f.uuid}</span>
          </span>
        </span>
      ),
    },
    {
      key: 'mount',
      header: t('storage.colMountPoint'),
      render: (f) => (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          {f.mountpoint ?? '—'}
        </span>
      ),
    },
    {
      key: 'usage',
      header: t('storage.colUsage'),
      render: (f) => (
        <div className="w-48">
          <ProgressBar
            value={f.sizeBytes > 0 ? Math.round((f.usedBytes / f.sizeBytes) * 100) : 0}
            autoTone
            showLabel
          />
        </div>
      ),
    },
    {
      key: 'used',
      header: t('storage.colUsed'),
      align: 'right',
      render: (f) => <span className="tabular-nums">{formatBytes(f.usedBytes)}</span>,
    },
    {
      key: 'size',
      header: t('storage.colSize'),
      align: 'right',
      render: (f) => <span className="tabular-nums">{formatBytes(f.sizeBytes)}</span>,
    },
    {
      key: 'devices',
      header: t('storage.colDevices'),
      align: 'right',
      render: (f) => <span className="tabular-nums">{f.devices.length}</span>,
    },
    {
      key: 'scrub',
      header: t('storage.colScrub'),
      render: (f) => <BtrfsScrubCell scrub={f.scrub} />,
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('storage.title')}
        description={t('storage.description')}
        actions={
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              disksQ.refetch();
              raidQ.refetch();
              zfsQ.refetch();
              btrfsQ.refetch();
            }}
          >
            <RefreshCw className="h-4 w-4" /> {t('common.refresh')}
          </button>
        }
      />

      {/* Disks */}
      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t('storage.blockDevices')}
        </h2>
        {disksQ.isLoading ? (
          <LoadingState label={t('storage.readingBlockDevices')} />
        ) : disksQ.isError ? (
          <ErrorState error={disksQ.error} onRetry={() => disksQ.refetch()} />
        ) : (
          <DataTable
            columns={diskColumns}
            rows={flatDisks}
            rowKey={(d) => d._id}
            rowDepth={(d) => d._depth}
            emptyMessage={t('storage.noBlockDevices')}
          />
        )}
      </section>

      {/* SMART temperature / reallocated-sector history */}
      <SmartHistorySection />

      {/* RAID */}
      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t('storage.raidArrays')}
        </h2>
        {raidQ.isLoading ? (
          <LoadingState label={t('storage.readingMdstat')} />
        ) : raidQ.isError ? (
          <ErrorState error={raidQ.error} onRetry={() => raidQ.refetch()} />
        ) : (
          <DataTable
            columns={raidColumns}
            rows={raidQ.data ?? []}
            rowKey={(r) => r.device}
            emptyMessage={t('storage.noRaidArrays')}
          />
        )}
      </section>

      {/* RAID scrub */}
      <ScrubSection />

      {/* SMART self-tests */}
      <SelfTestSection />

      {/* ZFS */}
      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t('storage.zfsPools')}
        </h2>
        {zfsQ.isLoading ? (
          <LoadingState label={t('storage.readingZpools')} />
        ) : zfsQ.isError ? (
          <ErrorState error={zfsQ.error} onRetry={() => zfsQ.refetch()} />
        ) : (
          <DataTable
            columns={zfsColumns}
            rows={zfsQ.data ?? []}
            rowKey={(p) => p.pool}
            emptyMessage={t('storage.noZfsPools')}
          />
        )}
      </section>

      {/* btrfs */}
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {t('storage.btrfsFilesystems')}
        </h2>
        {btrfsQ.isLoading ? (
          <LoadingState label={t('storage.readingBtrfs')} />
        ) : btrfsQ.isError ? (
          <ErrorState error={btrfsQ.error} onRetry={() => btrfsQ.refetch()} />
        ) : (
          <DataTable
            columns={btrfsColumns}
            rows={btrfsQ.data ?? []}
            rowKey={(f) => f.uuid}
            emptyMessage={t('storage.noBtrfs')}
          />
        )}
      </section>
    </div>
  );
}

function ZfsScrubCell({ scrub }: { scrub?: ZfsScrub }) {
  const { t } = useT();
  if (!scrub || scrub.state === 'none')
    return <span className="text-xs text-slate-400">{t('storage.neverScrubbed')}</span>;

  if (scrub.state === 'scrubbing' || scrub.state === 'resilvering')
    return (
      <div className="flex items-center gap-2">
        <Badge tone="warning">
          {scrub.state === 'resilvering' ? t('storage.resilvering') : t('storage.scrubbing')}
        </Badge>
        <ProgressBar value={scrub.progressPct ?? 0} tone="warning" showLabel className="w-32" />
      </div>
    );

  const hasErrors = (scrub.errors ?? 0) > 0;
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      <span className={hasErrors ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}>
        {t('storage.errors', { count: scrub.errors ?? 0 })}
      </span>
      {scrub.completedMs != null && (
        <span className="text-slate-500 dark:text-slate-400">{formatDate(scrub.completedMs)}</span>
      )}
    </div>
  );
}

function BtrfsScrubCell({ scrub }: { scrub?: BtrfsFilesystem['scrub'] }) {
  const { t } = useT();
  if (!scrub || scrub.state === 'never' || scrub.state === 'unknown')
    return <span className="text-xs text-slate-400">{t('storage.neverScrubbed')}</span>;

  if (scrub.state === 'running')
    return <Badge tone="warning">{t('storage.scrubbing')}</Badge>;

  return (
    <div className="flex flex-col gap-0.5 text-xs">
      <span className={scrub.hasErrors ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}>
        {scrub.errorSummary ?? scrub.state}
      </span>
      {scrub.startedMs != null && (
        <span className="text-slate-500 dark:text-slate-400">{formatDate(scrub.startedMs)}</span>
      )}
    </div>
  );
}

function RaidSpares({ array }: { array: RaidArray }) {
  const { t } = useT();
  const qc = useQueryClient();
  const name = array.device.replace(/^\/dev\//, '');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const removeMut = useMutation({
    mutationFn: (device: string) =>
      api.del(`/storage/raid/${name}/spare/${encodeURIComponent(device)}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['storage', 'raid'] });
      qc.invalidateQueries({ queryKey: ['storage', 'disks'] });
      setRemoving(null);
    },
  });

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {array.spares.length === 0 ? (
        <span className="text-xs text-slate-400">{t('storage.none')}</span>
      ) : (
        array.spares.map((s) => (
          <Badge key={s} tone="neutral">
            <HardDrive className="h-3 w-3" aria-hidden />
            {s}
            <button
              type="button"
              className="ml-0.5 text-slate-400 hover:text-rose-500"
              onClick={() => setRemoving(s)}
              aria-label={t('storage.removeSpareAria', { device: s })}
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))
      )}
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-orange-500 hover:bg-orange-500/10"
        onClick={() => setAdding(true)}
      >
        <Plus className="h-3 w-3" aria-hidden /> {t('common.add')}
      </button>

      {adding && <AddSpareModal array={array} onClose={() => setAdding(false)} />}

      <ConfirmDialog
        open={removing !== null}
        title={t('storage.removeSpareTitle')}
        destructive
        busy={removeMut.isPending}
        confirmLabel={t('common.remove')}
        message={t('storage.removeSpareMessage', { device: removing ?? '', array: name })}
        onConfirm={() => removing && removeMut.mutate(removing)}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

function AddSpareModal({ array, onClose }: { array: RaidArray; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const name = array.device.replace(/^\/dev\//, '');
  const disksQ = useQuery({
    queryKey: ['storage', 'disks'],
    queryFn: () => api.get<Disk[]>('/storage/disks'),
  });
  const [device, setDevice] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Candidates: physical disks not already a spare of this array.
  const candidates = (disksQ.data ?? []).filter(
    (d) => d.type === 'disk' && !array.spares.includes(d.name),
  );

  const mut = useMutation({
    mutationFn: () => api.post<RaidArray>(`/storage/raid/${name}/spare`, { device }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['storage', 'raid'] });
      qc.invalidateQueries({ queryKey: ['storage', 'disks'] });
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
          <Plus className="h-4 w-4" aria-hidden /> {t('storage.addSpareTitle', { array: name })}
        </span>
      }
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            disabled={mut.isPending}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setError(null);
              mut.mutate();
            }}
            disabled={mut.isPending || !device}
          >
            <Plus className="h-4 w-4" aria-hidden />{' '}
            {mut.isPending ? t('storage.adding') : t('storage.addSpare')}
          </button>
        </>
      }
    >
      {error && <SubmitError message={error} />}

      <FormField label={t('storage.device')}>
        <select className="input" value={device} onChange={(e) => setDevice(e.target.value)}>
          <option value="">{t('storage.selectDisk')}</option>
          {candidates.map((d) => (
            <option key={d.name} value={d.name}>
              {d.name}
              {d.model ? ` · ${d.model}` : ''} · {formatBytes(d.sizeBytes)}
            </option>
          ))}
        </select>
      </FormField>
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        {t('storage.addSpareHintPre', { array: name })}{' '}
        <span className="font-mono">mdadm --add</span>
        {t('storage.addSpareHintPost')}
      </p>
    </Modal>
  );
}

// Filesystems that mean a disk is already in use and must not be handed to mdadm.
const IN_USE_FSTYPES = new Set(['LVM2_member', 'zfs_member', 'swap', 'crypto_LUKS']);

function diskInUse(d: Disk): boolean {
  const nodes: Disk[] = [];
  const walk = (n: Disk) => {
    nodes.push(n);
    n.children?.forEach(walk);
  };
  walk(d);
  return nodes.some((n) => n.mountpoint || (n.fstype && IN_USE_FSTYPES.has(n.fstype)));
}

function memberTone(m: RaidMember): Parameters<typeof Badge>[0]['tone'] {
  if (m.faulty) return 'danger';
  if (m.state === 'removed') return 'warning';
  if (/spare/i.test(m.state)) return 'neutral';
  return 'success';
}

function ReplaceDiskButton({ array }: { array: RaidArray }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const name = array.device.replace(/^\/dev\//, '');
  return (
    <>
      <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>
        <Wrench className="h-4 w-4" aria-hidden /> {t('storage.replaceDisk')}
      </button>
      {open && <ReplaceDiskModal arrayName={name} onClose={() => setOpen(false)} />}
    </>
  );
}

type ReplaceStep = 'select' | 'offline' | 'add' | 'rebuild';

const REPLACE_STEPS: { key: ReplaceStep }[] = [
  { key: 'select' },
  { key: 'offline' },
  { key: 'add' },
  { key: 'rebuild' },
];

// Guided fail → remove → add. Reads live array state (polled) and confirms each
// destructive step by typing the exact device name.
function ReplaceDiskModal({ arrayName, onClose }: { arrayName: string; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const raidQ = useQuery({
    queryKey: ['storage', 'raid'],
    queryFn: () => api.get<RaidArray[]>('/storage/raid'),
    refetchInterval: 3000,
  });
  const disksQ = useQuery({
    queryKey: ['storage', 'disks'],
    queryFn: () => api.get<Disk[]>('/storage/disks'),
  });

  const array = (raidQ.data ?? []).find((a) => a.device === `/dev/${arrayName}`);
  const [step, setStep] = useState<ReplaceStep>('select');
  const [target, setTarget] = useState('');
  const [newDevice, setNewDevice] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['storage', 'raid'] });
    qc.invalidateQueries({ queryKey: ['storage', 'disks'] });
  };

  const targetMember = array?.members.find((m) => m.device === target);

  const offlineMut = useMutation({
    mutationFn: async () => {
      // Fail an active member first; a faulty/removed one goes straight to remove.
      if (targetMember && !targetMember.faulty && targetMember.state !== 'removed') {
        await api.post(`/storage/raid/${arrayName}/fail`, { device: target });
      }
      await api.post(`/storage/raid/${arrayName}/remove`, { device: target });
    },
    onSuccess: () => {
      invalidate();
      setConfirmText('');
      setError(null);
      setStep('add');
    },
    onError: (e) => setError(errMsg(e)),
  });

  const addMut = useMutation({
    mutationFn: () =>
      api.post(`/storage/raid/${arrayName}/replace`, { device: newDevice, confirm: true }),
    onSuccess: () => {
      invalidate();
      setConfirmText('');
      setError(null);
      setStep('rebuild');
    },
    onError: (e) => setError(errMsg(e)),
  });

  const busy = offlineMut.isPending || addMut.isPending;
  const redundant = array ? /raid(1|4|5|6|10)\b/i.test(array.level) : false;
  const rebuilding = typeof array?.syncPct === 'number';
  const inSync = !!array && array.active === array.total && !array.members.some((m) => m.faulty);

  // Candidate replacement disks: whole disks, not members/spares, not in use, big enough.
  const memberNames = new Set((array?.members ?? []).flatMap((m) => (m.device ? [m.device] : [])));
  const spareNames = new Set(array?.spares ?? []);
  const candidates = (disksQ.data ?? []).filter(
    (d) =>
      d.type === 'disk' &&
      !memberNames.has(d.name) &&
      !spareNames.has(d.name) &&
      !diskInUse(d) &&
      d.sizeBytes >= (array?.usedDevSizeBytes ?? 0),
  );

  const currentStepIdx = REPLACE_STEPS.findIndex((s) => s.key === step);

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      title={
        <span className="flex items-center gap-2">
          <Wrench className="h-4 w-4" aria-hidden /> {t('storage.replaceDiskTitle', { array: arrayName })}
        </span>
      }
      footer={
        <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
          {step === 'rebuild' ? t('common.close') : t('common.cancel')}
        </button>
      }
    >
      {/* Step indicator */}
      <div className="mb-4 flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide">
        {REPLACE_STEPS.map((s, i) => (
          <span
            key={s.key}
            className={cx(
              'rounded px-2 py-1',
              i === currentStepIdx
                ? 'bg-accent-500 text-white'
                : i < currentStepIdx
                  ? 'bg-emerald-500/15 text-emerald-500'
                  : 'bg-slate-100 text-slate-400 dark:bg-slate-800',
            )}
          >
            {t(`storage.step_${s.key}`)}
          </span>
        ))}
      </div>

      {error && <SubmitError message={error} />}

      {!array ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('storage.arrayNotFound')}</p>
      ) : !redundant ? (
        <p className="text-sm text-rose-500 dark:text-rose-400">
          {t('storage.noRedundancy', { level: array.level })}
        </p>
      ) : step === 'select' ? (
        <div className="space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('storage.chooseMemberPre')}{' '}
            <span className="text-rose-500">{t('storage.faulty')}</span>{' '}
            {t('storage.or')}{' '}
            <span className="text-amber-500">{t('storage.removed')}</span>
            {t('storage.chooseMemberPost')}
          </p>
          <div className="flex flex-col gap-px">
            {array.members
              .filter((m) => m.device || m.state === 'removed')
              .map((m) => {
                const disabled = !m.device; // an empty removed slot has nothing to fail/remove
                const selected = target === m.device;
                return (
                  <button
                    key={`${m.slot}:${m.device ?? 'removed'}`}
                    type="button"
                    disabled={disabled}
                    onClick={() => m.device && setTarget(m.device)}
                    className={cx(
                      'card flex items-center justify-between p-3 text-left',
                      selected && 'ring-2 ring-accent-500',
                      disabled && 'opacity-50',
                    )}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <HardDrive className="h-4 w-4 text-slate-400" aria-hidden />
                      {m.device ?? t('storage.slot', { slot: m.slot })}
                    </span>
                    <Badge tone={memberTone(m)}>{m.state}</Badge>
                  </button>
                );
              })}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              className="btn-primary"
              disabled={!target}
              onClick={() => {
                setError(null);
                setStep('offline');
              }}
            >
              {t('common.next')}
            </button>
          </div>
        </div>
      ) : step === 'offline' ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {targetMember && !targetMember.faulty && targetMember.state !== 'removed' ? (
              <>
                <span className="font-mono">{target}</span> {t('storage.offlineWillBeMarked')}{' '}
                <span className="text-rose-500">{t('storage.offlineFailed')}</span>{' '}
                {t('storage.offlineAndRemoved', { array: arrayName })}{' '}
                <span className="font-semibold">{t('storage.offlineDegraded')}</span>{' '}
                {t('storage.offlineUntilRebuilt')}
              </>
            ) : (
              <>
                <span className="font-mono">{target}</span>{' '}
                {t('storage.offlineAlreadyFailed', { array: arrayName })}{' '}
                <span className="font-mono">mdadm --remove</span>
                {t('storage.offlinePeriod')}
              </>
            )}
          </p>
          <FormField label={t('storage.typeToConfirm', { name: target })}>
            <input
              className="input font-mono"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={target}
              autoFocus
            />
          </FormField>
          <div className="flex justify-between">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setStep('select')}
              disabled={busy}
            >
              {t('common.back')}
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={busy || confirmText !== target}
              onClick={() => offlineMut.mutate()}
            >
              <Wrench className="h-4 w-4" aria-hidden />
              {busy ? t('storage.working') : t('storage.failAndRemove')}
            </button>
          </div>
        </div>
      ) : step === 'add' ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('storage.addPickPre', { array: arrayName })}{' '}
            <span className="font-semibold text-rose-500">{t('storage.erased')}</span>
            {t('storage.addPickPost')}
          </p>
          <FormField label={t('storage.replacementDisk')}>
            <select
              className="input"
              value={newDevice}
              onChange={(e) => {
                setNewDevice(e.target.value);
                setConfirmText('');
              }}
            >
              <option value="">{t('storage.selectDisk')}</option>
              {candidates.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                  {d.model ? ` · ${d.model}` : ''} · {formatBytes(d.sizeBytes)}
                </option>
              ))}
            </select>
          </FormField>
          {candidates.length === 0 && (
            <p className="text-xs text-amber-500">{t('storage.noEligibleDisks')}</p>
          )}
          {newDevice && (
            <FormField label={t('storage.typeToConfirmErase', { name: newDevice })}>
              <input
                className="input font-mono"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={newDevice}
                autoFocus
              />
            </FormField>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              className="btn-danger"
              disabled={busy || !newDevice || confirmText !== newDevice}
              onClick={() => addMut.mutate()}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {busy ? t('storage.adding') : t('storage.eraseAndAdd')}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {rebuilding ? (
            <>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t('storage.rebuildingMessage', { array: arrayName })}
              </p>
              <ProgressBar value={array.syncPct ?? 0} tone="warning" showLabel />
            </>
          ) : inSync ? (
            <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-4 w-4" aria-hidden /> {t('storage.rebuiltInSync', { array: arrayName })}
            </p>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">{t('storage.waitingForRebuild')}</p>
          )}
        </div>
      )}
    </Modal>
  );
}

function ScrubSection() {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['storage', 'scrub'],
    queryFn: () => api.get<ScrubStatus[]>('/storage/scrub'),
    refetchInterval: (query) => {
      const running = query.state.data?.some((s) => s.syncAction !== 'idle');
      return running ? 3000 : 30000;
    },
  });

  const arrays = q.data ?? [];
  const distro = arrays[0]?.distroChecks;
  const duplicate =
    !!distro &&
    (distro.timers.length > 0 || distro.cron) &&
    arrays.some((s) => s.schedule.frequency !== 'disabled');

  return (
    <section className="mb-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {t('storage.raidScrub')}
      </h2>
      {duplicate && <DistroChecksWarning checks={distro} />}
      {q.isLoading ? (
        <LoadingState label={t('storage.readingScrubStatus')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : arrays.length === 0 ? (
        <div className="card p-5 text-sm text-slate-500 dark:text-slate-400">
          {t('storage.noSoftwareRaid')}
        </div>
      ) : (
        <div className="flex flex-col gap-px">
          {arrays.map((s) => (
            <ScrubCard key={s.array} status={s} />
          ))}
        </div>
      )}
    </section>
  );
}

function DistroChecksWarning({ checks }: { checks: DistroChecks }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const mut = useMutation({
    mutationFn: () => api.post<DistroChecks>('/storage/scrub/distro-checks/disable', {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['storage', 'scrub'] });
      setConfirm(false);
    },
  });

  return (
    <div className="card mb-px flex items-start justify-between gap-4 p-4">
      <div className="min-w-0 space-y-1 text-sm text-amber-300">
        <p className="flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> {t('storage.distroChecksTitle')}
        </p>
        {checks.timers.length > 0 && (
          <p className="text-xs">{t('storage.distroChecksTimers', { units: checks.timers.join(', ') })}</p>
        )}
        {checks.cron && <p className="text-xs">{t('storage.distroChecksCron')}</p>}
        {mut.isError && <SubmitError message={errMsg(mut.error)} />}
      </div>
      {checks.timers.length > 0 && (
        <button
          type="button"
          className="btn-secondary shrink-0"
          onClick={() => setConfirm(true)}
          disabled={mut.isPending}
        >
          <PowerOff className="h-4 w-4" aria-hidden /> {t('storage.disableDistroChecks')}
        </button>
      )}
      <ConfirmDialog
        open={confirm}
        title={t('storage.disableDistroChecks')}
        destructive={false}
        busy={mut.isPending}
        confirmLabel={t('storage.disableDistroChecksConfirm')}
        message={t('storage.disableDistroChecksMessage', { units: checks.timers.join(', ') })}
        onConfirm={() => mut.mutate()}
        onCancel={() => setConfirm(false)}
      />
    </div>
  );
}

function ScrubCard({ status }: { status: ScrubStatus }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['storage', 'scrub'] });

  const startMut = useMutation({
    mutationFn: () => api.post(`/storage/scrub/${status.array}/start`),
    onSuccess: invalidate,
  });
  const cancelMut = useMutation({
    mutationFn: () => api.post(`/storage/scrub/${status.array}/cancel`),
    onSuccess: () => {
      invalidate();
      setConfirmCancel(false);
    },
  });

  const idle = status.syncAction === 'idle';
  const running = status.syncAction === 'check' || status.syncAction === 'repair';

  return (
    <div className="card p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex items-center gap-2 font-medium">
            <Layers className="h-4 w-4 text-slate-400" aria-hidden />
            {status.array}
          </div>

          {idle ? (
            <Badge tone="success">{t('storage.idle')}</Badge>
          ) : (
            <div className="flex items-center gap-3">
              <Badge tone="warning">{status.syncAction}</Badge>
              <ProgressBar
                value={status.progressPct ?? 0}
                tone="warning"
                showLabel
                className="w-40"
              />
            </div>
          )}

          <div className="text-xs">
            {status.mismatchCnt > 0 ? (
              <span className="text-rose-500 dark:text-rose-400">
                {t('storage.mismatches', { count: status.mismatchCnt })}
              </span>
            ) : (
              <span className="text-emerald-600 dark:text-emerald-400">
                {t('storage.mismatches', { count: 0 })}
              </span>
            )}
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400">
            {scheduleSummary(t, status.schedule)}
            {status.lastRunMs != null && (
              <> · {t('storage.last')}: {formatDate(status.lastRunMs)}</>
            )}
            {status.nextRunMs != null && (
              <> · {t('storage.next')}: {formatDate(status.nextRunMs)}</>
            )}
          </div>
        </div>

        <div className="flex shrink-0 gap-2">
          {idle ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => startMut.mutate()}
              disabled={startMut.isPending}
            >
              <Play className="h-4 w-4" aria-hidden /> {t('storage.scrubNow')}
            </button>
          ) : running ? (
            <button
              type="button"
              className="btn-danger"
              onClick={() => setConfirmCancel(true)}
              disabled={cancelMut.isPending}
            >
              <Square className="h-4 w-4" aria-hidden /> {t('common.cancel')}
            </button>
          ) : null}
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            <CalendarClock className="h-4 w-4" aria-hidden /> {t('storage.editSchedule')}
          </button>
        </div>
      </div>

      {editing && (
        <ScheduleModal
          array={status.array}
          initial={status.schedule}
          onClose={() => setEditing(false)}
        />
      )}

      <ConfirmDialog
        open={confirmCancel}
        title={t('storage.cancelScrubTitle')}
        destructive
        busy={cancelMut.isPending}
        confirmLabel={t('storage.cancelScrubConfirm')}
        cancelLabel={t('storage.keepRunning')}
        message={t('storage.cancelScrubMessage', { action: status.syncAction, array: status.array })}
        onConfirm={() => cancelMut.mutate()}
        onCancel={() => setConfirmCancel(false)}
      />
    </div>
  );
}

function ScheduleModal({
  array,
  initial,
  onClose,
}: {
  array: string;
  initial: ScrubSchedule;
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [frequency, setFrequency] = useState<ScrubFrequency>(initial.frequency);
  const [weekday, setWeekday] = useState(initial.weekday);
  const [day, setDay] = useState(initial.day);
  const [hour, setHour] = useState(initial.hour);
  const [minute, setMinute] = useState(initial.minute);
  const [error, setError] = useState<string | null>(null);

  const minuteOpts = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);

  const mut = useMutation({
    mutationFn: () =>
      api.put<ScrubStatus>(`/storage/scrub/${array}`, {
        frequency,
        weekday,
        day,
        hour,
        minute,
      } satisfies ScrubSchedule),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['storage', 'scrub'] });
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
          <CalendarClock className="h-4 w-4" aria-hidden /> {t('storage.scrubScheduleTitle', { array })}
        </span>
      }
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            disabled={mut.isPending}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setError(null);
              mut.mutate();
            }}
            disabled={mut.isPending}
          >
            <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      {error && <SubmitError message={error} />}

      <FormField label={t('storage.frequency')}>
        <select
          className="input"
          value={frequency}
          onChange={(e) => setFrequency(e.target.value as ScrubFrequency)}
        >
          <option value="disabled">{t('common.disabled')}</option>
          <option value="weekly">{t('storage.weekly')}</option>
          <option value="monthly">{t('storage.monthly')}</option>
        </select>
      </FormField>

      {frequency === 'weekly' && (
        <FormField label={t('storage.weekday')}>
          <select
            className="input"
            value={weekday}
            onChange={(e) => setWeekday(Number(e.target.value))}
          >
            {WEEKDAYS.map((w, i) => (
              <option key={w} value={i}>
                {weekdayLabel(t, i)}
              </option>
            ))}
          </select>
        </FormField>
      )}

      {frequency === 'monthly' && (
        <FormField label={t('storage.dayOfMonth')}>
          <select className="input" value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </FormField>
      )}

      {frequency !== 'disabled' && (
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t('storage.hour')}>
            <select
              className="input"
              value={hour}
              onChange={(e) => setHour(Number(e.target.value))}
            >
              {Array.from({ length: 24 }, (_, i) => i).map((h) => (
                <option key={h} value={h}>
                  {pad2(h)}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t('storage.minute')}>
            <select
              className="input"
              value={minute}
              onChange={(e) => setMinute(Number(e.target.value))}
            >
              {minuteOpts.map((m) => (
                <option key={m} value={m}>
                  {pad2(m)}
                </option>
              ))}
            </select>
          </FormField>
        </div>
      )}
    </Modal>
  );
}

function selfTestScheduleSummary(t: TFn, s: SmartTestSchedule): string {
  if (s.frequency === 'disabled') return t('storage.notScheduled');
  const type = s.type === 'short' ? t('storage.typeShort') : t('storage.typeLong');
  const time = `${pad2(s.hour)}:${pad2(s.minute)}`;
  if (s.frequency === 'weekly')
    return t('storage.selfTestWeeklySummary', { type, day: weekdayLabel(t, s.weekday), time });
  return t('storage.selfTestMonthlySummary', { type, day: s.day, time });
}

function SelfTestSection() {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['storage', 'selftest'],
    queryFn: () => api.get<SmartTestStatus[]>('/storage/selftest'),
    refetchInterval: (query) => {
      const running = query.state.data?.some((s) => s.running);
      return running ? 5000 : 30000;
    },
  });

  const disks = q.data ?? [];

  return (
    <section className="mb-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {t('storage.smartSelfTests')}
      </h2>
      {q.isLoading ? (
        <LoadingState label={t('storage.readingSelfTestStatus')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : disks.length === 0 ? (
        <div className="card p-5 text-sm text-slate-500 dark:text-slate-400">{t('storage.noDisksFound')}</div>
      ) : (
        <div className="flex flex-col gap-px">
          {disks.map((s) => (
            <SelfTestCard key={s.id ?? s.disk} status={s} />
          ))}
        </div>
      )}
    </section>
  );
}

function SelfTestCard({ status }: { status: SmartTestStatus }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmLong, setConfirmLong] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['storage', 'selftest'] });

  const startMut = useMutation({
    mutationFn: (type: SmartTestType) =>
      api.post(`/storage/selftest/${status.disk}/start`, { type }),
    onSuccess: () => {
      invalidate();
      setConfirmLong(false);
    },
  });
  const cancelMut = useMutation({
    mutationFn: () => api.post(`/storage/selftest/${status.disk}/cancel`),
    onSuccess: () => {
      invalidate();
      setConfirmCancel(false);
    },
  });

  const running = status.running;
  const last = status.lastResult;

  return (
    <div className="card p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex items-center gap-2 font-medium">
            <HardDrive className="h-4 w-4 text-slate-400" aria-hidden />
            {status.disk}
            {status.id && (
              <span className="truncate font-mono text-xs font-normal text-slate-400">{status.id}</span>
            )}
          </div>

          {running ? (
            <div className="flex items-center gap-3">
              <Badge tone="warning">{t('storage.testing')}</Badge>
              <ProgressBar
                value={100 - running.remainingPct}
                tone="warning"
                showLabel
                className="w-40"
              />
            </div>
          ) : last ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge tone={last.passed ? 'success' : 'danger'}>
                {last.passed ? t('storage.passed') : t('storage.failed')}
              </Badge>
              <span className="text-slate-500 dark:text-slate-400">{last.status}</span>
              {typeof last.lifetimeHours === 'number' && (
                <span className="text-slate-500 dark:text-slate-400">
                  {t('storage.atHours', { hours: last.lifetimeHours })}
                </span>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-500 dark:text-slate-400">{t('storage.noSelfTestsLogged')}</div>
          )}

          <div className="text-xs text-slate-500 dark:text-slate-400">
            {selfTestScheduleSummary(t, status.schedule)}
            {status.lastRunMs != null && (
              <> · {t('storage.last')}: {formatDate(status.lastRunMs)}</>
            )}
            {status.nextRunMs != null && (
              <> · {t('storage.next')}: {formatDate(status.nextRunMs)}</>
            )}
            {status.history.length > 0 && (
              <> · {t('storage.testsLogged', { count: status.history.length })}</>
            )}
          </div>
        </div>

        <div className="flex shrink-0 gap-2">
          {running ? (
            <button
              type="button"
              className="btn-danger"
              onClick={() => setConfirmCancel(true)}
              disabled={cancelMut.isPending}
            >
              <Square className="h-4 w-4" aria-hidden /> {t('common.cancel')}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => startMut.mutate('short')}
                disabled={startMut.isPending}
              >
                <Play className="h-4 w-4" aria-hidden /> {t('storage.runShort')}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConfirmLong(true)}
                disabled={startMut.isPending}
              >
                <Play className="h-4 w-4" aria-hidden /> {t('storage.runLong')}
              </button>
            </>
          )}
          <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
            <CalendarClock className="h-4 w-4" aria-hidden /> {t('storage.editSchedule')}
          </button>
        </div>
      </div>

      {editing && (
        <SelfTestScheduleModal
          disk={status.disk}
          initial={status.schedule}
          onClose={() => setEditing(false)}
        />
      )}

      <ConfirmDialog
        open={confirmLong}
        title={t('storage.runLongTitle')}
        busy={startMut.isPending}
        confirmLabel={t('storage.runLongConfirm')}
        cancelLabel={t('common.cancel')}
        message={t('storage.runLongMessage', { disk: status.disk })}
        onConfirm={() => startMut.mutate('long')}
        onCancel={() => setConfirmLong(false)}
      />

      <ConfirmDialog
        open={confirmCancel}
        title={t('storage.cancelSelfTestTitle')}
        destructive
        busy={cancelMut.isPending}
        confirmLabel={t('storage.cancelSelfTestConfirm')}
        cancelLabel={t('storage.keepRunning')}
        message={t('storage.cancelSelfTestMessage', { disk: status.disk })}
        onConfirm={() => cancelMut.mutate()}
        onCancel={() => setConfirmCancel(false)}
      />
    </div>
  );
}

function SelfTestScheduleModal({
  disk,
  initial,
  onClose,
}: {
  disk: string;
  initial: SmartTestSchedule;
  onClose: () => void;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [frequency, setFrequency] = useState<SmartTestFrequency>(initial.frequency);
  const [type, setType] = useState<SmartTestType>(initial.type);
  const [weekday, setWeekday] = useState(initial.weekday);
  const [day, setDay] = useState(initial.day);
  const [hour, setHour] = useState(initial.hour);
  const [minute, setMinute] = useState(initial.minute);
  const [error, setError] = useState<string | null>(null);

  const minuteOpts = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);

  const mut = useMutation({
    mutationFn: () =>
      api.put<SmartTestStatus>(`/storage/selftest/${disk}`, {
        frequency,
        type,
        weekday,
        day,
        hour,
        minute,
      } satisfies SmartTestSchedule),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['storage', 'selftest'] });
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
          <CalendarClock className="h-4 w-4" aria-hidden /> {t('storage.selfTestScheduleTitle', { disk })}
        </span>
      }
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
            disabled={mut.isPending}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setError(null);
              mut.mutate();
            }}
            disabled={mut.isPending}
          >
            <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      {error && <SubmitError message={error} />}

      <FormField label={t('storage.frequency')}>
        <select
          className="input"
          value={frequency}
          onChange={(e) => setFrequency(e.target.value as SmartTestFrequency)}
        >
          <option value="disabled">{t('common.disabled')}</option>
          <option value="weekly">{t('storage.weekly')}</option>
          <option value="monthly">{t('storage.monthly')}</option>
        </select>
      </FormField>

      {frequency !== 'disabled' && (
        <FormField label={t('storage.testType')}>
          <select
            className="input"
            value={type}
            onChange={(e) => setType(e.target.value as SmartTestType)}
          >
            <option value="short">{t('storage.typeShort')}</option>
            <option value="long">{t('storage.typeLong')}</option>
          </select>
        </FormField>
      )}

      {frequency === 'weekly' && (
        <FormField label={t('storage.weekday')}>
          <select
            className="input"
            value={weekday}
            onChange={(e) => setWeekday(Number(e.target.value))}
          >
            {WEEKDAYS.map((w, i) => (
              <option key={w} value={i}>
                {weekdayLabel(t, i)}
              </option>
            ))}
          </select>
        </FormField>
      )}

      {frequency === 'monthly' && (
        <FormField label={t('storage.dayOfMonth')}>
          <select className="input" value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </FormField>
      )}

      {frequency !== 'disabled' && (
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t('storage.hour')}>
            <select
              className="input"
              value={hour}
              onChange={(e) => setHour(Number(e.target.value))}
            >
              {Array.from({ length: 24 }, (_, i) => i).map((h) => (
                <option key={h} value={h}>
                  {pad2(h)}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label={t('storage.minute')}>
            <select
              className="input"
              value={minute}
              onChange={(e) => setMinute(Number(e.target.value))}
            >
              {minuteOpts.map((m) => (
                <option key={m} value={m}>
                  {pad2(m)}
                </option>
              ))}
            </select>
          </FormField>
        </div>
      )}
    </Modal>
  );
}
