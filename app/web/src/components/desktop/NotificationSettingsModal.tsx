import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Save, Send } from 'lucide-react';
import type {
  NotificationSettings,
  ReportConfig,
  ReportFrequency,
  Severity,
} from '../../lib/types';
import { api, errMsg } from '../../api/client';
import { useT } from '../../lib/i18n';
import { Modal } from '../Modal';
import { FormField } from '../FormField';
import { SubmitError } from '../SubmitError';
import { Toggle } from '../../pages/Shares';
import { cx } from '../../lib/format';

const SEVERITIES: Severity[] = ['info', 'warning', 'critical'];
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const pad2 = (n: number) => String(n).padStart(2, '0');

interface TestResult {
  sink: string;
  ok: boolean;
  error?: string;
}

export function NotificationSettingsModal({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications', 'settings'],
    queryFn: () => api.get<NotificationSettings>('/notifications/settings'),
  });

  const [form, setForm] = useState<NotificationSettings | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [results, setResults] = useState<TestResult[] | null>(null);

  // Prefill local state once settings load.
  useEffect(() => {
    if (q.data && !form) setForm(structuredClone(q.data));
  }, [q.data, form]);

  const save = useMutation({
    mutationFn: (payload: NotificationSettings) =>
      api.put<NotificationSettings>('/notifications/settings', payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] });
      onClose();
    },
    onError: (e) => setSubmitError(errMsg(e, t('shell.errSaveSettings'))),
  });

  const test = useMutation({
    mutationFn: () => api.post<{ results: TestResult[] }>('/notifications/test'),
    onSuccess: (r) => setResults(r.results),
    onError: (e) => setSubmitError(errMsg(e, t('shell.errSendTest'))),
  });

  const busy = save.isPending;

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <Save className="h-4 w-4 text-orange-400" aria-hidden />
          {t('shell.notificationSettings')}
        </span>
      }
      busy={busy}
      footer={
        <>
          <button className="btn-secondary" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary"
            onClick={() => {
              setSubmitError(null);
              if (form) save.mutate(form);
            }}
            disabled={busy || !form}
          >
            <Save className="h-4 w-4" aria-hidden />
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      {q.isLoading && <p className="text-sm text-zinc-400">{t('shell.loadingSettings')}</p>}
      {q.isError && <SubmitError message={errMsg(q.error, t('shell.errLoadSettings'))} />}

      {form && (
        <>
          {submitError && <SubmitError message={submitError} />}

          <FormField
            label={t('shell.minSeverity')}
            hint={t('shell.minSeverityHint')}
          >
            <select
              className="input"
              value={form.minSeverity}
              onChange={(e) =>
                setForm({ ...form, minSeverity: e.target.value as Severity })
              }
            >
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {t(`shell.sev${s.charAt(0).toUpperCase()}${s.slice(1)}`)}
                </option>
              ))}
            </select>
          </FormField>

          <div className="flex gap-3">
            <FormField label={t('shell.diskUsageAlert')} className="flex-1">
              <input
                className="input"
                type="number"
                min={1}
                max={100}
                value={form.thresholds.diskPct}
                onChange={(e) =>
                  setForm({
                    ...form,
                    thresholds: { ...form.thresholds, diskPct: Number(e.target.value) },
                  })
                }
              />
            </FormField>
            <FormField label={t('shell.tempAlert')} className="flex-1">
              <input
                className="input"
                type="number"
                min={20}
                max={120}
                value={form.thresholds.tempC}
                onChange={(e) =>
                  setForm({
                    ...form,
                    thresholds: { ...form.thresholds, tempC: Number(e.target.value) },
                  })
                }
              />
            </FormField>
          </div>

          {/* ntfy */}
          <SinkSection
            title="ntfy"
            enabled={form.sinks.ntfy.enabled}
            onToggle={(v) =>
              setForm({ ...form, sinks: { ...form.sinks, ntfy: { ...form.sinks.ntfy, enabled: v } } })
            }
          >
            <FormField label={t('shell.serverUrl')}>
              <input
                className="input"
                value={form.sinks.ntfy.url}
                placeholder="https://ntfy.sh"
                onChange={(e) =>
                  setForm({ ...form, sinks: { ...form.sinks, ntfy: { ...form.sinks.ntfy, url: e.target.value } } })
                }
              />
            </FormField>
            <FormField label={t('shell.topic')} className="mb-0">
              <input
                className="input"
                value={form.sinks.ntfy.topic}
                placeholder="proxsyno-alerts"
                onChange={(e) =>
                  setForm({ ...form, sinks: { ...form.sinks, ntfy: { ...form.sinks.ntfy, topic: e.target.value } } })
                }
              />
            </FormField>
          </SinkSection>

          {/* webhook */}
          <SinkSection
            title="Webhook"
            enabled={form.sinks.webhook.enabled}
            onToggle={(v) =>
              setForm({ ...form, sinks: { ...form.sinks, webhook: { ...form.sinks.webhook, enabled: v } } })
            }
          >
            <FormField label={t('shell.postUrl')} className="mb-0">
              <input
                className="input"
                value={form.sinks.webhook.url}
                placeholder="https://example.com/hook"
                onChange={(e) =>
                  setForm({ ...form, sinks: { ...form.sinks, webhook: { ...form.sinks.webhook, url: e.target.value } } })
                }
              />
            </FormField>
          </SinkSection>

          {/* telegram */}
          <SinkSection
            title="Telegram"
            enabled={form.sinks.telegram.enabled}
            onToggle={(v) =>
              setForm({ ...form, sinks: { ...form.sinks, telegram: { ...form.sinks.telegram, enabled: v } } })
            }
          >
            <FormField label={t('shell.botToken')}>
              <input
                className="input"
                value={form.sinks.telegram.botToken}
                onChange={(e) =>
                  setForm({ ...form, sinks: { ...form.sinks, telegram: { ...form.sinks.telegram, botToken: e.target.value } } })
                }
              />
            </FormField>
            <FormField label={t('shell.chatId')} className="mb-0">
              <input
                className="input"
                value={form.sinks.telegram.chatId}
                onChange={(e) =>
                  setForm({ ...form, sinks: { ...form.sinks, telegram: { ...form.sinks.telegram, chatId: e.target.value } } })
                }
              />
            </FormField>
          </SinkSection>

          {/* Test */}
          <div className="mt-4 border-t border-zinc-800 pt-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setSubmitError(null);
                  setResults(null);
                  test.mutate();
                }}
                disabled={test.isPending || busy}
              >
                <Send className="h-4 w-4" aria-hidden />
                {test.isPending ? t('shell.sending') : t('shell.sendTest')}
              </button>
              {results && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {results.length === 0 ? (
                    <span className="text-zinc-400">{t('shell.noSinksEnabled')}</span>
                  ) : (
                    results.map((r) => (
                      <span
                        key={r.sink}
                        className={cx(r.ok ? 'text-emerald-400' : 'text-rose-400')}
                      >
                        {r.sink} {r.ok ? '✓' : `✗ ${r.error ?? ''}`}
                      </span>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          <ReportSection />
        </>
      )}
    </Modal>
  );
}

function ReportSection() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications', 'report'],
    queryFn: () => api.get<ReportConfig>('/notifications/report'),
  });

  const [form, setForm] = useState<ReportConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<TestResult[] | null>(null);

  useEffect(() => {
    if (q.data && !form) setForm(structuredClone(q.data));
  }, [q.data, form]);

  const save = useMutation({
    mutationFn: (payload: ReportConfig) => api.put<ReportConfig>('/notifications/report', payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications', 'report'] }),
    onError: (e) => setError(errMsg(e, t('shell.errSaveReport'))),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ results: TestResult[] }>('/notifications/report/test'),
    onSuccess: (r) => setResults(r.results),
    onError: (e) => setError(errMsg(e, t('shell.errSendReport'))),
  });

  if (!form) return null;
  const set = (patch: Partial<ReportConfig>) => setForm({ ...form, ...patch });
  const weekdays = [
    t('shell.weekdaySun'),
    t('shell.weekdayMon'),
    t('shell.weekdayTue'),
    t('shell.weekdayWed'),
    t('shell.weekdayThu'),
    t('shell.weekdayFri'),
    t('shell.weekdaySat'),
  ];
  const minuteOpts = MINUTES.includes(form.minute)
    ? MINUTES
    : [...MINUTES, form.minute].sort((a, b) => a - b);

  return (
    <div className="mt-4 border-t border-zinc-800 pt-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium text-zinc-200">
          <CalendarClock className="h-4 w-4 text-zinc-400" aria-hidden /> {t('shell.scheduledReport')}
        </span>
        <Toggle label="" checked={form.enabled} onChange={(v) => set({ enabled: v })} />
      </div>
      <p className="mb-3 text-xs text-zinc-400">{t('shell.reportDesc')}</p>

      {error && <SubmitError message={error} />}

      {form.enabled && (
        <>
          <FormField label={t('shell.frequency')}>
            <select
              className="input"
              value={form.frequency}
              onChange={(e) => set({ frequency: e.target.value as ReportFrequency })}
            >
              <option value="weekly">{t('shell.weekly')}</option>
              <option value="monthly">{t('shell.monthly')}</option>
            </select>
          </FormField>

          {form.frequency === 'weekly' && (
            <FormField label={t('shell.weekday')}>
              <select
                className="input"
                value={form.weekday}
                onChange={(e) => set({ weekday: Number(e.target.value) })}
              >
                {weekdays.map((w, i) => (
                  <option key={w} value={i}>
                    {w}
                  </option>
                ))}
              </select>
            </FormField>
          )}

          {form.frequency === 'monthly' && (
            <FormField label={t('shell.dayOfMonth')}>
              <select
                className="input"
                value={form.day}
                onChange={(e) => set({ day: Number(e.target.value) })}
              >
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </FormField>
          )}

          <div className="grid grid-cols-2 gap-3">
            <FormField label={t('shell.hour')}>
              <select
                className="input"
                value={form.hour}
                onChange={(e) => set({ hour: Number(e.target.value) })}
              >
                {Array.from({ length: 24 }, (_, i) => i).map((h) => (
                  <option key={h} value={h}>
                    {pad2(h)}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label={t('shell.minute')}>
              <select
                className="input"
                value={form.minute}
                onChange={(e) => set({ minute: Number(e.target.value) })}
              >
                {minuteOpts.map((m) => (
                  <option key={m} value={m}>
                    {pad2(m)}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <FormField
            label={t('shell.recipient')}
            hint={t('shell.recipientHint')}
            className="mb-0"
          >
            <input
              className="input"
              value={form.recipient ?? ''}
              placeholder="ops@example.com"
              onChange={(e) => set({ recipient: e.target.value })}
            />
          </FormField>
        </>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setError(null);
            save.mutate(form);
          }}
          disabled={save.isPending}
        >
          <Save className="h-4 w-4" aria-hidden /> {save.isPending ? t('common.saving') : t('shell.saveSchedule')}
        </button>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setError(null);
            setResults(null);
            test.mutate();
          }}
          disabled={test.isPending}
        >
          <Send className="h-4 w-4" aria-hidden /> {test.isPending ? t('shell.sending') : t('shell.sendTest')}
        </button>
        {results && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {results.length === 0 ? (
              <span className="text-zinc-400">{t('shell.noSinksEnabled')}</span>
            ) : (
              results.map((r) => (
                <span key={r.sink} className={cx(r.ok ? 'text-emerald-400' : 'text-rose-400')}>
                  {r.sink} {r.ok ? '✓' : `✗ ${r.error ?? ''}`}
                </span>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SinkSection({
  title,
  enabled,
  onToggle,
  children,
}: {
  title: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4 rounded-lg bg-zinc-950 p-3">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-medium text-zinc-200">{title}</span>
        <Toggle label="" checked={enabled} onChange={onToggle} />
      </div>
      {enabled && <div className="space-y-3">{children}</div>}
    </div>
  );
}
