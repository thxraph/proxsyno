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

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number) => String(n).padStart(2, '0');

function scheduleSummary(s: BackupSchedule): string {
  const t = `${pad(s.hour)}:${pad(s.minute)}`;
  if (s.frequency === 'daily') return `Daily at ${t}`;
  if (s.frequency === 'weekly') return `Weekly on ${WEEKDAYS[s.weekday]} at ${t}`;
  if (s.frequency === 'monthly') return `Monthly on day ${s.day} at ${t}`;
  return 'Manual only';
}

function RunBadge({ run }: { run?: BackupRun }) {
  if (!run)
    return (
      <Badge tone="neutral">
        <CircleDashed className="h-3 w-3" /> Never run
      </Badge>
    );
  return run.ok ? (
    <Badge tone="success">
      <CheckCircle2 className="h-3 w-3" /> OK
    </Badge>
  ) : (
    <Badge tone="danger">
      <XCircle className="h-3 w-3" /> Failed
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
        title="Backups"
        description="Scheduled rsync jobs — source folder to a local target"
        actions={
          <button
            type="button"
            className="btn-primary"
            onClick={() => setEditing({ mode: 'create' })}
          >
            <Plus className="h-4 w-4" aria-hidden /> New job
          </button>
        }
      />

      {jobsQ.isLoading ? (
        <LoadingState label="Loading backup jobs…" />
      ) : jobsQ.isError ? (
        <ErrorState error={jobsQ.error} onRetry={() => jobsQ.refetch()} />
      ) : jobs.length === 0 ? (
        <EmptyState
          icon={Archive}
          title="No backup jobs yet"
          message="Create a job to rsync a folder to a local target on a schedule."
          action={
            <button type="button" className="btn-primary" onClick={() => setEditing({ mode: 'create' })}>
              <Plus className="h-4 w-4" aria-hidden /> New job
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
                    {job.mirror && <Badge tone="warning">Mirror</Badge>}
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
                        <Clock className="h-3.5 w-3.5" aria-hidden /> {scheduleSummary(job.schedule)}
                      </span>
                      {job.nextRunMs != null && <span>Next: {formatDate(job.nextRunMs)}</span>}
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
                    title="Run now"
                  >
                    <Play className="h-4 w-4" aria-hidden />
                    {runningName === job.name ? 'Running…' : 'Run now'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost h-9 w-9 rounded-lg p-0"
                    onClick={() => setEditing({ mode: 'edit', job })}
                    title="Edit"
                    aria-label="Edit"
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="btn-ghost h-9 w-9 rounded-lg p-0 text-rose-500"
                    onClick={() => setConfirmDelete(job)}
                    title="Delete"
                    aria-label="Delete"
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
          title={`Delete backup job “${confirmDelete.name}”?`}
          message="This removes the schedule and run history. Files already copied to the destination are left untouched."
          confirmLabel="Delete"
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
    onError: (e) => setError(errMsg(e, 'Failed to save job')),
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
          {mode === 'create' ? 'New backup job' : `Edit ${form.name}`}
        </span>
      }
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button
            className="btn-primary"
            disabled={save.isPending}
            onClick={() => {
              setError(null);
              save.mutate();
            }}
          >
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      {error && <SubmitError message={error} />}

      {mode === 'create' && (
        <FormField label="Name" hint="Letters, digits, _ and - (used as the job id).">
          <input
            className="input"
            value={form.name}
            placeholder="nightly-photos"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </FormField>
      )}

      <FormField label="Source folder" hint="Absolute path to back up.">
        <input
          className="input font-mono text-sm"
          value={form.source}
          placeholder="/mnt/data/photos"
          onChange={(e) => setForm({ ...form, source: e.target.value })}
        />
      </FormField>

      <FormField label="Destination folder" hint="Absolute path; created if missing.">
        <input
          className="input font-mono text-sm"
          value={form.dest}
          placeholder="/mnt/backup/photos"
          onChange={(e) => setForm({ ...form, dest: e.target.value })}
        />
      </FormField>

      <div className="mb-4">
        <Toggle
          label="Mirror (delete files at the destination that no longer exist at the source)"
          checked={form.mirror}
          onChange={(v) => setForm({ ...form, mirror: v })}
        />
      </div>

      <FormField label="Schedule">
        <select
          className="input"
          value={s.frequency}
          onChange={(e) => setSchedule({ frequency: e.target.value as BackupSchedule['frequency'] })}
        >
          <option value="disabled">Manual only</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
          <option value="monthly">Monthly</option>
        </select>
      </FormField>

      {s.frequency !== 'disabled' && (
        <div className="flex flex-wrap gap-3">
          {s.frequency === 'weekly' && (
            <FormField label="Day of week" className="flex-1">
              <select
                className="input"
                value={s.weekday}
                onChange={(e) => setSchedule({ weekday: Number(e.target.value) })}
              >
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </FormField>
          )}
          {s.frequency === 'monthly' && (
            <FormField label="Day of month (1–28)" className="flex-1">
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
          <FormField label="Time" className="flex-1">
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
