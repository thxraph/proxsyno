import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  Clock,
  Database,
  Pencil,
  Play,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, pve, errMsg } from '../../api/client';
import type {
  BackupSchedule,
  GuestBackupJob,
  GuestBackupRun,
  GuestRef,
  PveStorage,
  PveStorageContent,
} from '../../lib/types';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DataTable, type Column } from '../../components/DataTable';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { ErrorState, LoadingState } from '../../components/states';
import { formatBytes, formatDate, formatUnix } from '../../lib/format';
import { guestKey, cfgStr } from './util';
import { useT } from '../../lib/i18n';

type TFn = (key: string, vars?: Record<string, string | number>) => string;

const WEEKDAY_KEYS = [
  'weekdaySunday',
  'weekdayMonday',
  'weekdayTuesday',
  'weekdayWednesday',
  'weekdayThursday',
  'weekdayFriday',
  'weekdaySaturday',
];
const pad = (n: number) => String(n).padStart(2, '0');

function weekdayLabel(t: TFn, i: number): string {
  return t(`guest.${WEEKDAY_KEYS[i]}`);
}

function scheduleSummary(t: TFn, s: BackupSchedule): string {
  const time = `${pad(s.hour)}:${pad(s.minute)}`;
  if (s.frequency === 'daily') return t('guest.schedDaily', { time });
  if (s.frequency === 'weekly')
    return t('guest.schedWeekly', { day: weekdayLabel(t, s.weekday), time });
  if (s.frequency === 'monthly') return t('guest.schedMonthly', { day: s.day, time });
  return t('guest.manualOnly');
}

interface BackupListResult {
  storages: string[];
  backups: PveStorageContent[];
}

export function GuestBackupTab({ guest }: { guest: GuestRef }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [storage, setStorage] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const backupsQ = useQuery({
    queryKey: guestKey(guest, 'backups'),
    queryFn: async (): Promise<BackupListResult> => {
      const storages = await pve.get<PveStorage[]>(`/pve/nodes/${guest.node}/storage`);
      const backupStores = storages.filter((s) => (s.content ?? '').includes('backup'));
      const lists = await Promise.all(
        backupStores.map((s) =>
          pve
            .get<PveStorageContent[]>(
              `/pve/nodes/${guest.node}/storage/${s.storage}/content?content=backup`,
            )
            .catch(() => [] as PveStorageContent[]),
        ),
      );
      const backups = lists
        .flat()
        .filter((b) => Number(b.vmid) === guest.vmid)
        .sort((a, b) => (b.ctime ?? 0) - (a.ctime ?? 0));
      return { storages: backupStores.map((s) => s.storage), backups };
    },
  });

  const vzdumpMut = useMutation({
    mutationFn: () =>
      pve.post(`/pve/nodes/${guest.node}/vzdump`, { vmid: guest.vmid, storage }),
    onSuccess: () => {
      setNote(t('guest.backupStarted'));
      qc.invalidateQueries({ queryKey: guestKey(guest, 'backups') });
      qc.invalidateQueries({ queryKey: guestKey(guest, 'tasks') });
    },
    onError: (e) => setSubmitError(errMsg(e, t('guest.backupStartError'))),
  });

  const storages = backupsQ.data?.storages ?? [];
  const effectiveStorage = storage || storages[0] || '';

  const columns: Column<PveStorageContent>[] = [
    {
      key: 'volid',
      header: t('guest.colVolume'),
      render: (b) => (
        <span className="flex items-center gap-2 break-all font-mono text-xs text-slate-700 dark:text-slate-200">
          <Archive className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
          {b.volid}
        </span>
      ),
    },
    {
      key: 'size',
      header: t('guest.colSize'),
      align: 'right',
      render: (b) => <span className="tabular-nums text-xs">{formatBytes(b.size)}</span>,
    },
    {
      key: 'ctime',
      header: t('guest.colCreated'),
      render: (b) => <span className="text-xs tabular-nums text-slate-500">{formatUnix(b.ctime)}</span>,
    },
    {
      key: 'notes',
      header: t('guest.colNotes'),
      render: (b) => <span className="text-xs text-slate-500">{cfgStr(b.notes) || '—'}</span>,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
          <Database className="h-4 w-4 text-accent-500" aria-hidden /> {t('guest.backupNow')}
        </p>
        {submitError && (
          <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
            {submitError}
          </div>
        )}
        {note && (
          <div className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
            {note}
          </div>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <FormField label={t('guest.targetStorage')} className="mb-0 flex-1">
            <select
              className="input"
              value={effectiveStorage}
              onChange={(e) => setStorage(e.target.value)}
            >
              {storages.length === 0 && <option value="">{t('guest.noBackupStorage')}</option>}
              {storages.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </FormField>
          <button
            className="btn-primary"
            disabled={!effectiveStorage || vzdumpMut.isPending}
            onClick={() => {
              setSubmitError(null);
              setNote(null);
              vzdumpMut.mutate();
            }}
          >
            <Play className="h-4 w-4" />
            {vzdumpMut.isPending ? t('guest.starting') : t('guest.backupNow')}
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          {t('guest.backupHint')}
        </p>
      </div>

      <ScheduledBackups guest={guest} storages={storages} />

      {backupsQ.isLoading ? (
        <LoadingState label={t('guest.loadingBackups')} />
      ) : backupsQ.isError ? (
        <ErrorState error={backupsQ.error} onRetry={() => backupsQ.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={backupsQ.data?.backups ?? []}
          rowKey={(b) => b.volid}
          emptyMessage={t('guest.noBackups')}
        />
      )}
    </div>
  );
}

/* ---------------------------- scheduled backups --------------------------- */

function RunBadge({ run }: { run?: GuestBackupRun }) {
  const { t } = useT();
  if (!run)
    return (
      <Badge tone="neutral">
        <CircleDashed className="h-3 w-3" /> {t('guest.neverRun')}
      </Badge>
    );
  return run.ok ? (
    <Badge tone="success">
      <CheckCircle2 className="h-3 w-3" /> OK
    </Badge>
  ) : (
    <Badge tone="danger">
      <XCircle className="h-3 w-3" /> {t('guest.runFailed')}
    </Badge>
  );
}

function ScheduledBackups({ guest, storages }: { guest: GuestRef; storages: string[] }) {
  const { t } = useT();
  const qc = useQueryClient();
  const jobsQ = useQuery({
    queryKey: ['guest-backups'],
    queryFn: () => api.get<GuestBackupJob[]>('/guest-backups'),
  });

  const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; job?: GuestBackupJob } | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState<GuestBackupJob | null>(null);
  const [runningName, setRunningName] = useState<string | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['guest-backups'] });

  const runMut = useMutation({
    mutationFn: (name: string) => api.post<GuestBackupRun>(`/guest-backups/${name}/run`),
    onSettled: () => {
      setRunningName(null);
      invalidate();
    },
  });

  const deleteMut = useMutation({
    mutationFn: (name: string) => api.del(`/guest-backups/${name}`),
    onSuccess: () => {
      setConfirmDelete(null);
      invalidate();
    },
  });

  // Only schedules targeting this guest.
  const jobs = (jobsQ.data ?? []).filter((j) => j.vmid === guest.vmid);

  return (
    <div className="card p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
          <CalendarClock className="h-4 w-4 text-accent-500" aria-hidden /> {t('guest.scheduledBackups')}
        </p>
        <button type="button" className="btn-secondary" onClick={() => setEditing({ mode: 'create' })}>
          <Plus className="h-4 w-4" aria-hidden /> {t('guest.newSchedule')}
        </button>
      </div>

      {jobsQ.isLoading ? (
        <LoadingState label={t('guest.loadingSchedules')} />
      ) : jobsQ.isError ? (
        <ErrorState error={jobsQ.error} onRetry={() => jobsQ.refetch()} />
      ) : jobs.length === 0 ? (
        <p className="py-2 text-sm text-slate-500 dark:text-slate-400">
          {t('guest.noSchedules')}
        </p>
      ) : (
        <div className="space-y-2">
          {jobs.map((job) => (
            <div
              key={job.name}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-50">{job.name}</span>
                  <RunBadge run={job.lastRun} />
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden /> {scheduleSummary(t, job.schedule)}
                  </span>
                  <span>{t('guest.storagePrefix', { storage: job.storage })}</span>
                  <span>
                    {t('guest.keepPrefix', {
                      value: job.keep > 0 ? t('guest.keepLast', { count: job.keep }) : t('guest.keepAll'),
                    })}
                  </span>
                  {job.nextRunMs != null && <span>{t('guest.nextPrefix', { date: formatDate(job.nextRunMs) })}</span>}
                </div>
                {job.lastRun && (
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="tabular-nums">{formatDate(job.lastRun.startMs)}</span>
                    {!job.lastRun.ok && job.lastRun.message && (
                      <span className="truncate text-rose-500" title={job.lastRun.message}>
                        · {job.lastRun.message}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={runningName === job.name}
                  onClick={() => {
                    setRunningName(job.name);
                    runMut.mutate(job.name);
                  }}
                  title={t('guest.runNow')}
                >
                  <Play className="h-4 w-4" aria-hidden />
                  {runningName === job.name ? t('guest.runningEllipsis') : t('guest.runNow')}
                </button>
                <button
                  type="button"
                  className="btn-ghost h-9 w-9 rounded-lg p-0"
                  onClick={() => setEditing({ mode: 'edit', job })}
                  title={t('common.edit')}
                  aria-label={t('common.edit')}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
                <button
                  type="button"
                  className="btn-ghost h-9 w-9 rounded-lg p-0 text-rose-500"
                  onClick={() => setConfirmDelete(job)}
                  title={t('common.delete')}
                  aria-label={t('common.delete')}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <ScheduleModal
          mode={editing.mode}
          guest={guest}
          storages={storages}
          job={editing.job}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            invalidate();
          }}
        />
      )}

      {confirmDelete && (
        <ConfirmDialog
          open
          title={t('guest.deleteScheduleTitle', { name: confirmDelete.name })}
          message={t('guest.deleteScheduleMessage')}
          confirmLabel={t('common.delete')}
          busy={deleteMut.isPending}
          onConfirm={() => deleteMut.mutate(confirmDelete.name)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

interface FormState {
  name: string;
  storage: string;
  keep: number;
  schedule: BackupSchedule;
}

function ScheduleModal({
  mode,
  guest,
  storages,
  job,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  guest: GuestRef;
  storages: string[];
  job?: GuestBackupJob;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [form, setForm] = useState<FormState>(
    job
      ? { name: job.name, storage: job.storage, keep: job.keep, schedule: job.schedule }
      : {
          name: '',
          storage: storages[0] ?? '',
          keep: 3,
          schedule: { frequency: 'daily', weekday: 0, day: 1, hour: 2, minute: 0 },
        },
  );
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = {
        vmid: guest.vmid,
        storage: form.storage,
        keep: form.keep,
        schedule: form.schedule,
      };
      return mode === 'create'
        ? api.post<GuestBackupJob>('/guest-backups', { name: form.name, ...body })
        : api.put<GuestBackupJob>(`/guest-backups/${form.name}`, body);
    },
    onSuccess: onSaved,
    onError: (e) => setError(errMsg(e, t('guest.saveScheduleError'))),
  });

  const s = form.schedule;
  const setSchedule = (patch: Partial<BackupSchedule>) =>
    setForm({ ...form, schedule: { ...s, ...patch } });

  return (
    <Modal
      open
      onClose={onClose}
      busy={save.isPending}
      title={
        <span className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-accent-500" aria-hidden />
          {mode === 'create'
            ? t('guest.newScheduleTitle', { vmid: guest.vmid })
            : t('guest.editScheduleTitle', { name: form.name })}
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary"
            disabled={save.isPending}
            onClick={() => {
              setError(null);
              save.mutate();
            }}
          >
            {save.isPending ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      {error && <SubmitError message={error} />}

      {mode === 'create' && (
        <FormField label={t('guest.name')} hint={t('guest.scheduleNameHint')}>
          <input
            className="input"
            value={form.name}
            placeholder="nightly"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </FormField>
      )}

      <FormField label={t('guest.targetStorage')} hint={t('guest.targetStorageHint')}>
        <select
          className="input"
          value={form.storage}
          onChange={(e) => setForm({ ...form, storage: e.target.value })}
        >
          {storages.length === 0 && <option value="">{t('guest.noBackupStorage')}</option>}
          {storages.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </FormField>

      <FormField label={t('guest.keepRetention')} hint={t('guest.keepHint')}>
        <input
          className="input"
          type="number"
          min={0}
          max={1000}
          value={form.keep}
          onChange={(e) => setForm({ ...form, keep: Number(e.target.value) })}
        />
      </FormField>

      <FormField label={t('guest.scheduleLabel')}>
        <select
          className="input"
          value={s.frequency}
          onChange={(e) => setSchedule({ frequency: e.target.value as BackupSchedule['frequency'] })}
        >
          <option value="disabled">{t('guest.manualOnly')}</option>
          <option value="daily">{t('guest.daily')}</option>
          <option value="weekly">{t('guest.weekly')}</option>
          <option value="monthly">{t('guest.monthly')}</option>
        </select>
      </FormField>

      {s.frequency !== 'disabled' && (
        <div className="flex flex-wrap gap-3">
          {s.frequency === 'weekly' && (
            <FormField label={t('guest.dayOfWeek')} className="flex-1">
              <select
                className="input"
                value={s.weekday}
                onChange={(e) => setSchedule({ weekday: Number(e.target.value) })}
              >
                {WEEKDAY_KEYS.map((key, i) => (
                  <option key={key} value={i}>
                    {weekdayLabel(t, i)}
                  </option>
                ))}
              </select>
            </FormField>
          )}
          {s.frequency === 'monthly' && (
            <FormField label={t('guest.dayOfMonth')} className="flex-1">
              <input
                className="input"
                type="number"
                min={1}
                max={28}
                value={s.day}
                onChange={(e) => setSchedule({ day: Number(e.target.value) })}
              />
            </FormField>
          )}
          <FormField label={t('guest.time')} className="flex-1">
            <input
              className="input"
              type="time"
              value={`${pad(s.hour)}:${pad(s.minute)}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                setSchedule({ hour: h ?? 0, minute: m ?? 0 });
              }}
            />
          </FormField>
        </div>
      )}
    </Modal>
  );
}
