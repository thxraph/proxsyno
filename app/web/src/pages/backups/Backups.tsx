import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  CheckCircle2,
  CircleDashed,
  Clock,
  FolderInput,
  FolderOutput,
  Pencil,
  Play,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type { BackupJob, BackupRun, BackupSchedule } from '../../lib/types';
import { PageHeader } from '../../components/PageHeader';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { LoadingState, ErrorState, EmptyState } from '../../components/states';
import { Toggle } from '../Shares';
import { formatBytes, formatDate } from '../../lib/format';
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

function scheduleSummary(t: TFn, s: BackupSchedule): string {
  const time = `${pad(s.hour)}:${pad(s.minute)}`;
  if (s.frequency === 'daily') return t('apps.scheduleDaily', { time });
  if (s.frequency === 'weekly')
    return t('apps.scheduleWeekly', { day: t(`apps.${WEEKDAY_KEYS[s.weekday]}`), time });
  if (s.frequency === 'monthly') return t('apps.scheduleMonthly', { day: s.day, time });
  return t('apps.manualOnly');
}

function RunBadge({ run }: { run?: BackupRun }) {
  const { t } = useT();
  if (!run)
    return (
      <Badge tone="neutral">
        <CircleDashed className="h-3 w-3" /> {t('apps.neverRun')}
      </Badge>
    );
  return run.ok ? (
    <Badge tone="success">
      <CheckCircle2 className="h-3 w-3" /> {t('apps.statusOk')}
    </Badge>
  ) : (
    <Badge tone="danger">
      <XCircle className="h-3 w-3" /> {t('apps.statusFailed')}
    </Badge>
  );
}

function RunLine({ run }: { run: BackupRun }) {
  const dur = Math.max(0, Math.round((run.endMs - run.startMs) / 1000));
  return (
    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
      {run.ok ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" aria-hidden />
      ) : (
        <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" aria-hidden />
      )}
      <span className="tabular-nums">{formatDate(run.startMs)}</span>
      <span>·</span>
      <span>{dur}s</span>
      {run.bytes != null && (
        <>
          <span>·</span>
          <span>{formatBytes(run.bytes)}</span>
        </>
      )}
      {!run.ok && run.message && (
        <span className="truncate text-rose-500" title={run.message}>
          · {run.message}
        </span>
      )}
    </div>
  );
}

interface FormState {
  name: string;
  source: string;
  dest: string;
  mirror: boolean;
  schedule: BackupSchedule;
}

const BLANK: FormState = {
  name: '',
  source: '',
  dest: '',
  mirror: false,
  schedule: { frequency: 'daily', weekday: 0, day: 1, hour: 2, minute: 0 },
};

export function Backups() {
  const { t } = useT();
  const qc = useQueryClient();
  const jobsQ = useQuery({ queryKey: ['backups'], queryFn: () => api.get<BackupJob[]>('/backups') });

  const [editing, setEditing] = useState<{ mode: 'create' | 'edit'; job?: BackupJob } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<BackupJob | null>(null);
  const [runningName, setRunningName] = useState<string | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['backups'] });

  const runMut = useMutation({
    mutationFn: (name: string) => api.post<BackupRun>(`/backups/${name}/run`),
    onSettled: () => {
      setRunningName(null);
      invalidate();
    },
  });

  const deleteMut = useMutation({
    mutationFn: (name: string) => api.del(`/backups/${name}`),
    onSuccess: () => {
      setConfirmDelete(null);
      invalidate();
    },
  });

  const jobs = jobsQ.data ?? [];

  return (
    <div>
      <PageHeader
        title={t('apps.backupsTitle')}
        description={t('apps.backupsDescription')}
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setEditing({ mode: 'create' })}
          >
            <Plus className="h-4 w-4" aria-hidden /> {t('apps.newJob')}
          </button>
        }
      />

      {jobsQ.isLoading ? (
        <LoadingState label={t('apps.loadingBackupJobs')} />
      ) : jobsQ.isError ? (
        <ErrorState error={jobsQ.error} onRetry={() => jobsQ.refetch()} />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={Archive}
          title={t('apps.noBackupJobsTitle')}
          message={t('apps.noBackupJobsMessage')}
          action={
            <button type="button" className="btn-primary" onClick={() => setEditing({ mode: 'create' })}>
              <Plus className="h-4 w-4" aria-hidden /> {t('apps.newJob')}
            </button>
          }
        />
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => (
            <div key={job.name} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Archive className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    <span className="font-semibold text-slate-900 dark:text-slate-50">{job.name}</span>
                    <RunBadge run={job.lastRun} />
                    {job.mirror && <Badge tone="warning">{t('apps.mirror')}</Badge>}
                  </div>
                  <div className="mt-2 space-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <div className="flex items-center gap-2">
                      <FolderInput className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                      <span className="truncate font-mono text-xs" title={job.source}>{job.source}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <FolderOutput className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
                      <span className="truncate font-mono text-xs" title={job.dest}>{job.dest}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" aria-hidden /> {scheduleSummary(t, job.schedule)}
                      </span>
                      {job.nextRunMs != null && <span>{t('apps.nextRun', { date: formatDate(job.nextRunMs) })}</span>}
                    </div>
                  </div>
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
                    title={t('apps.runNow')}
                  >
                    <Play className="h-4 w-4" aria-hidden />
                    {runningName === job.name ? t('apps.running') : t('apps.runNow')}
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

              {job.history.length > 0 && (
                <div className="mt-3 space-y-1 border-t border-slate-200 pt-3 dark:border-slate-800">
                  {job.history.slice(0, 3).map((r) => (
                    <RunLine key={r.startMs} run={r} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {editing && (
        <BackupJobModal
          mode={editing.mode}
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
          title={t('apps.deleteJobTitle', { name: confirmDelete.name })}
          message={t('apps.deleteJobMessage')}
          confirmLabel={t('common.delete')}
          busy={deleteMut.isPending}
          onConfirm={() => deleteMut.mutate(confirmDelete.name)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

function BackupJobModal({
  mode,
  job,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  job?: BackupJob;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useT();
  const [form, setForm] = useState<FormState>(
    job
      ? { name: job.name, source: job.source, dest: job.dest, mirror: job.mirror, schedule: job.schedule }
      : BLANK,
  );
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const body = { source: form.source, dest: form.dest, mirror: form.mirror, schedule: form.schedule };
      return mode === 'create'
        ? api.post<BackupJob>('/backups', { name: form.name, ...body })
        : api.put<BackupJob>(`/backups/${form.name}`, body);
    },
    onSuccess: onSaved,
    onError: (e) => setError(errMsg(e, t('apps.failedSaveJob'))),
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
          <Archive className="h-4 w-4 text-orange-400" aria-hidden />
          {mode === 'create' ? t('apps.newBackupJob') : t('apps.editJob', { name: form.name })}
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
        <FormField label={t('apps.fieldName')} hint={t('apps.jobNameHint')}>
          <input
            className="input"
            value={form.name}
            placeholder="nightly-photos"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </FormField>
      )}

      <FormField label={t('apps.sourceFolder')} hint={t('apps.sourceFolderHint')}>
        <input
          className="input font-mono text-sm"
          value={form.source}
          placeholder="/mnt/data/photos"
          onChange={(e) => setForm({ ...form, source: e.target.value })}
        />
      </FormField>

      <FormField label={t('apps.destFolder')} hint={t('apps.destFolderHint')}>
        <input
          className="input font-mono text-sm"
          value={form.dest}
          placeholder="/mnt/backup/photos"
          onChange={(e) => setForm({ ...form, dest: e.target.value })}
        />
      </FormField>

      <div className="mb-4">
        <Toggle
          label={t('apps.mirrorToggle')}
          checked={form.mirror}
          onChange={(v) => setForm({ ...form, mirror: v })}
        />
      </div>

      <FormField label={t('apps.schedule')}>
        <select
          className="input"
          value={s.frequency}
          onChange={(e) => setSchedule({ frequency: e.target.value as BackupSchedule['frequency'] })}
        >
          <option value="disabled">{t('apps.manualOnly')}</option>
          <option value="daily">{t('apps.freqDaily')}</option>
          <option value="weekly">{t('apps.freqWeekly')}</option>
          <option value="monthly">{t('apps.freqMonthly')}</option>
        </select>
      </FormField>

      {s.frequency !== 'disabled' && (
        <div className="flex flex-wrap gap-3">
          {s.frequency === 'weekly' && (
            <FormField label={t('apps.dayOfWeek')} className="flex-1">
              <select
                className="input"
                value={s.weekday}
                onChange={(e) => setSchedule({ weekday: Number(e.target.value) })}
              >
                {WEEKDAY_KEYS.map((key, i) => (
                  <option key={key} value={i}>
                    {t(`apps.${key}`)}
                  </option>
                ))}
              </select>
            </FormField>
          )}
          {s.frequency === 'monthly' && (
            <FormField label={t('apps.dayOfMonth')} className="flex-1">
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
          <FormField label={t('apps.time')} className="flex-1">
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
