import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  DownloadCloud,
  GitBranch,
  KeyRound,
  Monitor,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type {
  AuditEntry,
  ConfigImportResult,
  HealthResponse,
  SelfUpdateStatus,
  SessionInfo,
  TwoFactorSetup,
  TwoFactorStatus,
  VersionInfo,
} from '../../lib/types';
import { cx, formatDate, formatUnix } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { PageHeader } from '../../components/PageHeader';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ProgressBar } from '../../components/ProgressBar';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { ErrorState, LoadingState } from '../../components/states';
import { IconBtn } from '../../components/IconBtn';
import { consumePendingSecurityTab, onSecurityTab } from './securityNav';

interface TabDef {
  key: string;
  labelKey: string;
  icon: LucideIcon;
  render: () => JSX.Element;
}

const TABS: TabDef[] = [
  { key: 'sessions', labelKey: 'security.tabSessions', icon: Monitor, render: () => <SessionsTab /> },
  { key: '2fa', labelKey: 'security.tab2fa', icon: KeyRound, render: () => <TwoFactorTab /> },
  { key: 'audit', labelKey: 'security.tabAudit', icon: ScrollText, render: () => <AuditTab /> },
  { key: 'backup', labelKey: 'security.tabBackup', icon: Archive, render: () => <BackupTab /> },
  { key: 'update', labelKey: 'security.tabUpdate', icon: DownloadCloud, render: () => <UpdateTab /> },
];

// Interleave a translated template's `{0}`, `{1}` … slots with React nodes, so
// rich strings (bold / code spans) stay translatable and correctly ordered.
function fill(template: string, nodes: ReactNode[]): ReactNode {
  return template
    .split(/\{(\d+)\}/)
    .map((part, i) => (i % 2 === 1 ? <Fragment key={i}>{nodes[Number(part)]}</Fragment> : part));
}

export function Security() {
  const { t } = useT();
  const [active, setActive] = useState(() => consumePendingSecurityTab() ?? TABS[0].key);
  useEffect(() => onSecurityTab(setActive), []);
  const activeTab = TABS.find((tab) => tab.key === active) ?? TABS[0];

  return (
    <div>
      <PageHeader title={t('security.title')} description={t('security.description')} />

      <div className="mb-4 flex flex-wrap gap-1 border-b border-zinc-800">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = tab.key === active;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActive(tab.key)}
              className={cx(
                '-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'border-orange-500 text-orange-400'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden /> {t(tab.labelKey)}
            </button>
          );
        })}
      </div>

      {activeTab.render()}
    </div>
  );
}

function SessionsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: () => api.get<{ sessions: SessionInfo[] }>('/auth/sessions'),
  });
  const [toRevoke, setToRevoke] = useState<SessionInfo | null>(null);

  const revokeMut = useMutation({
    mutationFn: (jti: string) => api.del<void>(`/auth/sessions/${jti}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['auth', 'sessions'] }),
  });

  const columns: Column<SessionInfo>[] = [
    {
      key: 'user',
      header: t('security.colUser'),
      render: (s) => (
        <span className="flex items-center gap-2">
          <span className="font-medium text-zinc-100">{s.user}</span>
          {s.current && <Badge tone="accent">{t('security.thisSession')}</Badge>}
        </span>
      ),
    },
    { key: 'ip', header: 'IP', render: (s) => <span className="font-mono text-xs text-zinc-400">{s.ip}</span> },
    {
      key: 'ua',
      header: t('security.colClient'),
      render: (s) => (
        <span className="block max-w-xs truncate text-xs text-zinc-400" title={s.userAgent}>
          {s.userAgent || '—'}
        </span>
      ),
    },
    {
      key: 'iat',
      header: t('security.colSignedIn'),
      render: (s) => <span className="text-xs text-zinc-400">{formatUnix(s.iat)}</span>,
    },
    {
      key: 'exp',
      header: t('security.colExpires'),
      render: (s) => <span className="text-xs text-zinc-400">{formatUnix(s.exp)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) => (
        <IconBtn
          title={s.current ? t('security.signOutThis') : t('security.revoke')}
          icon={Trash2}
          danger
          disabled={revokeMut.isPending}
          onClick={() => setToRevoke(s)}
        />
      ),
    },
  ];

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Monitor className="h-4 w-4 text-zinc-400" aria-hidden /> {t('security.activeSessions')}
        </h3>
        <button className="btn-secondary" onClick={() => q.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden /> {t('common.refresh')}
        </button>
      </div>

      {q.isLoading ? (
        <LoadingState label={t('security.loadingSessions')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={q.data?.sessions ?? []}
          rowKey={(s) => s.jti}
          emptyMessage={t('security.noSessions')}
        />
      )}

      <ConfirmDialog
        open={!!toRevoke}
        title={toRevoke?.current ? t('security.signOut') : t('security.revokeSession')}
        message={
          toRevoke?.current
            ? t('security.signOutMsg')
            : fill(t('security.revokeMsg'), [
                <strong>{toRevoke?.user}</strong>,
                <span className="font-mono">{toRevoke?.ip}</span>,
              ])
        }
        confirmLabel={toRevoke?.current ? t('security.signOut') : t('security.revoke')}
        busy={revokeMut.isPending}
        onCancel={() => setToRevoke(null)}
        onConfirm={async () => {
          if (!toRevoke) return;
          await revokeMut.mutateAsync(toRevoke.jti);
          setToRevoke(null);
        }}
      />
    </div>
  );
}

function statusTone(status: number): BadgeTone {
  if (status >= 500) return 'danger';
  if (status >= 400) return 'warning';
  if (status >= 300) return 'info';
  return 'success';
}

function TwoFactorTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const statusQ = useQuery({
    queryKey: ['auth', '2fa'],
    queryFn: () => api.get<TwoFactorStatus>('/auth/2fa'),
  });
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['auth', '2fa'] });
  const reset = () => {
    setSetup(null);
    setCode('');
    setDisabling(false);
    setError(null);
  };

  const setupMut = useMutation({
    mutationFn: () => api.post<TwoFactorSetup>('/auth/2fa/setup'),
    onSuccess: (d) => {
      setSetup(d);
      setCode('');
      setError(null);
    },
    onError: (e) => setError(errMsg(e, t('security.errStartSetup'))),
  });
  const enableMut = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/2fa/enable', { code: code.trim() }),
    onSuccess: (d) => {
      setRecoveryCodes(d.recoveryCodes);
      reset();
      refresh();
    },
    onError: (e) => setError(errMsg(e, t('security.errIncorrectCode'))),
  });
  const disableMut = useMutation({
    mutationFn: () => api.post<void>('/auth/2fa/disable', { code: code.trim() }),
    onSuccess: () => {
      reset();
      refresh();
    },
    onError: (e) => setError(errMsg(e, t('security.errIncorrectCode'))),
  });

  if (statusQ.isLoading) return <LoadingState label={t('security.loading2fa')} />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;
  const enabled = statusQ.data?.enabled ?? false;

  // One-time recovery-code screen after enabling.
  if (recoveryCodes) {
    return (
      <div className="card max-w-lg p-5">
        <h3 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <KeyRound className="h-4 w-4 text-accent-500" /> {t('security.saveRecoveryTitle')}
        </h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {t('security.saveRecoveryDesc')}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-4 font-mono text-sm dark:bg-slate-900/50">
          {recoveryCodes.map((c) => (
            <span key={c} className="text-slate-700 dark:text-slate-200">
              {c}
            </span>
          ))}
        </div>
        <button className="btn-primary mt-4" onClick={() => setRecoveryCodes(null)}>
          {t('security.savedThem')}
        </button>
      </div>
    );
  }

  // Enrollment screen (QR + confirm code).
  if (setup) {
    return (
      <div className="card max-w-lg p-5">
        <h3 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <KeyRound className="h-4 w-4 text-accent-500" /> {t('security.setupTitle')}
        </h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {t('security.setupDesc')}
        </p>
        <div className="mt-4 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <img
            src={setup.qrDataUrl}
            alt={t('security.qrAlt')}
            className="h-44 w-44 shrink-0 rounded bg-white p-2"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
              {t('security.enterKeyManually')}
            </p>
            <p className="mt-1 break-all font-mono text-xs text-slate-600 dark:text-slate-300">
              {setup.secret}
            </p>
          </div>
        </div>
        {error && <SubmitError message={error} />}
        <FormField label={t('security.confirmationCode')} className="mt-4">
          <input
            className="input tracking-[0.3em]"
            inputMode="numeric"
            autoFocus
            value={code}
            placeholder="000000"
            onChange={(e) => setCode(e.target.value)}
          />
        </FormField>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={reset} disabled={enableMut.isPending}>
            {t('common.cancel')}
          </button>
          <button
            className="btn-primary"
            onClick={() => enableMut.mutate()}
            disabled={enableMut.isPending || !code}
          >
            {enableMut.isPending ? t('security.enabling') : t('security.enable2fa')}
          </button>
        </div>
      </div>
    );
  }

  // Idle: show status + enable/disable.
  return (
    <div className="card max-w-lg p-5">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <KeyRound className="h-4 w-4 text-slate-400" /> {t('security.twoFactorTitle')}
        </h3>
        <Badge tone={enabled ? 'success' : 'neutral'}>
          {enabled ? t('common.enabled') : t('common.disabled')}
        </Badge>
      </div>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
        {enabled ? t('security.enabledDesc') : t('security.disabledDesc')}
      </p>

      {error && <SubmitError message={error} />}

      {enabled ? (
        disabling ? (
          <div className="mt-4">
            <FormField label={t('security.disableCodeLabel')}>
              <input
                className="input tracking-[0.3em]"
                inputMode="numeric"
                autoFocus
                value={code}
                placeholder="000000"
                onChange={(e) => setCode(e.target.value)}
              />
            </FormField>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={reset} disabled={disableMut.isPending}>
                {t('common.cancel')}
              </button>
              <button
                className="btn-danger"
                onClick={() => disableMut.mutate()}
                disabled={disableMut.isPending || !code}
              >
                {disableMut.isPending ? t('security.disabling') : t('security.disable2fa')}
              </button>
            </div>
          </div>
        ) : (
          <button
            className="btn-danger mt-4"
            onClick={() => {
              setError(null);
              setDisabling(true);
            }}
          >
            {t('security.disable2fa')}
          </button>
        )
      ) : (
        <button
          className="btn-primary mt-4"
          onClick={() => setupMut.mutate()}
          disabled={setupMut.isPending}
        >
          {setupMut.isPending ? t('security.starting') : t('security.enable2fa')}
        </button>
      )}
    </div>
  );
}

function AuditTab() {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['audit'],
    queryFn: () => api.get<{ entries: AuditEntry[] }>('/audit?limit=200'),
  });

  const columns: Column<AuditEntry>[] = [
    {
      key: 'ts',
      header: t('security.colTime'),
      render: (e) => <span className="whitespace-nowrap text-xs text-zinc-400">{formatDate(e.ts)}</span>,
    },
    { key: 'user', header: t('security.colUser'), render: (e) => <span className="text-zinc-200">{e.user}</span> },
    { key: 'ip', header: 'IP', render: (e) => <span className="font-mono text-xs text-zinc-500">{e.ip}</span> },
    {
      key: 'action',
      header: t('security.colAction'),
      render: (e) => (
        <span className="font-mono text-xs">
          <span className="text-orange-400">{e.method}</span>{' '}
          <span className="text-zinc-300">{e.path}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('security.colStatus'),
      align: 'right',
      render: (e) => <Badge tone={statusTone(e.status)}>{e.status}</Badge>,
    },
  ];

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <ShieldCheck className="h-4 w-4 text-zinc-400" aria-hidden /> {t('security.recentActions')}
        </h3>
        <button className="btn-secondary" onClick={() => q.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden /> {t('common.refresh')}
        </button>
      </div>

      {q.isLoading ? (
        <LoadingState label={t('security.loadingAudit')} />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={q.data?.entries ?? []}
          rowKey={(e) => `${e.ts}-${e.path}-${e.status}`}
          emptyMessage={t('security.noActions')}
        />
      )}
    </div>
  );
}

function BackupTab() {
  const { t } = useT();
  const [file, setFile] = useState<File | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ConfigImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const doImport = async () => {
    if (!file) return;
    setConfirmOpen(false);
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/system/config-import?confirm=true', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      if (!res.ok) {
        let message = t('security.importFailed');
        try {
          const body = await res.json();
          message = body?.error?.message ?? message;
        } catch {
          /* non-JSON error body */
        }
        throw new Error(message);
      }
      setResult((await res.json()) as ConfigImportResult);
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
    } catch (e) {
      setError(errMsg(e, t('security.importFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div className="card p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <DownloadCloud className="h-4 w-4 text-zinc-400" aria-hidden /> {t('security.downloadTitle')}
        </h3>
        <p className="mt-2 text-sm text-zinc-400">
          {fill(t('security.downloadDesc'), [
            <span className="font-mono">.tar.gz</span>,
            <span className="font-mono">/etc/proxsyno</span>,
            <span className="font-mono">smb.conf</span>,
            <span className="font-mono">/etc/exports</span>,
          ])}
        </p>
        <a className="btn-primary mt-4 inline-flex" href="/api/system/config-export" download>
          <DownloadCloud className="h-4 w-4" aria-hidden /> {t('security.downloadBackup')}
        </a>
      </div>

      <div className="card p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Upload className="h-4 w-4 text-zinc-400" aria-hidden /> {t('security.importTitle')}
        </h3>
        <p className="mt-2 text-sm text-zinc-400">
          {fill(t('security.importDesc'), [
            <strong className="text-rose-400">{t('security.importOverwrites')}</strong>,
          ])}
        </p>

        {error && <SubmitError message={error} />}
        {result && (
          <div className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
            {fill(t('security.restored', { count: result.restored.length }), [
              <span className="font-mono">systemctl restart proxsyno</span>,
            ])}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input
            ref={fileRef}
            type="file"
            accept=".gz,.tgz,application/gzip"
            disabled={busy}
            onChange={(e) => {
              setError(null);
              setResult(null);
              setFile(e.target.files?.[0] ?? null);
            }}
            className="block max-w-xs text-sm text-zinc-400 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-sm file:text-zinc-200 hover:file:bg-zinc-700"
          />
          <button
            className="btn-danger"
            disabled={!file || busy}
            onClick={() => setConfirmOpen(true)}
          >
            <Upload className="h-4 w-4" aria-hidden />{' '}
            {busy ? t('security.importing') : t('security.importOverwriteBtn')}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        destructive
        title={t('security.overwriteTitle')}
        message={fill(t('security.overwriteMsg'), [<strong>{file?.name}</strong>])}
        confirmLabel={t('security.overwrite')}
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={doImport}
      />
    </div>
  );
}

type UpdatePhase = 'idle' | 'updating' | 'restarting' | 'done';

function UpdateTab() {
  const { t } = useT();
  const versionQ = useQuery({
    queryKey: ['system', 'version'],
    queryFn: () => api.get<VersionInfo>('/system/version?check=true'),
    retry: false,
    staleTime: 60_000,
  });

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [starting, setStarting] = useState(false);
  const [log, setLog] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The update has no true percentage, so we creep the bar forward while building
  // (capped), jump on restart, and finish at 100% when the server answers again.
  const [progress, setProgress] = useState(0);
  const [reloadOpen, setReloadOpen] = useState(false);
  // The update failed but the runner rolled back and restarted the service.
  const [rolledBack, setRolledBack] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  // Resume the view if an update is already running (e.g. tab reopened).
  useEffect(() => {
    api
      .get<SelfUpdateStatus>('/system/self-update/status')
      .then((s) => {
        if (s.running) {
          setLog(s.log);
          setProgress(40); // unknown how far along a resumed run is
          setPhase('updating');
        }
      })
      .catch(() => {});
  }, []);

  // Poll while an update runs. The server restarts itself at the end: the status
  // request then fails (server down) → we switch to polling /health and reload
  // once it answers again, picking up the freshly built code.
  useEffect(() => {
    if (phase === 'idle') return;
    let cancelled = false;
    let timer: number;

    // The runner has exited: read its outcome from the log markers.
    const finish = (out: string) => {
      if (out.includes('=== END (ok) ===')) {
        // Logged only once the restarted server answered its health check.
        setProgress(100);
        setPhase('done');
        setRolledBack(false);
        setReloadOpen(true);
        return;
      }
      setPhase('idle');
      setProgress(0);
      if (out.includes('=== END (error) ===')) {
        const rb = out.includes('=== ROLLED BACK');
        setError(t(rb ? 'security.updateRolledBack' : 'security.updateFailed'));
        // The service restarted on a bundle rebuilt from the old commit, so a
        // reload is harmless and reconnects cleanly.
        if (rb) {
          setRolledBack(true);
          setReloadOpen(true);
        }
        return;
      }
      setNotice(t('security.updateFinished'));
    };

    const pollUpdating = async () => {
      try {
        const s = await api.get<SelfUpdateStatus>('/system/self-update/status', {
          noAuthRedirect: true,
        });
        if (cancelled) return;
        setLog(s.log);
        if (!s.running) {
          finish(s.log);
          return;
        }
        // Creep the bar forward (no real %), capped so it never claims to finish.
        setProgress((p) => (p >= 85 ? p : Math.min(85, p + 7)));
        timer = window.setTimeout(pollUpdating, 1500);
      } catch {
        if (!cancelled) {
          setProgress(92);
          setPhase('restarting');
        }
      }
    };

    let statusFailures = 0;
    const pollRestart = async () => {
      try {
        await api.get<HealthResponse>('/health', { noAuthRedirect: true });
      } catch {
        if (!cancelled) timer = window.setTimeout(pollRestart, 1500);
        return;
      }
      if (cancelled) return;
      // The server answers again, but the runner may still be verifying it (or
      // rolling back a version that crashed) — wait for its outcome.
      try {
        const s = await api.get<SelfUpdateStatus>('/system/self-update/status', {
          noAuthRedirect: true,
        });
        if (cancelled) return;
        setLog(s.log);
        if (s.running) timer = window.setTimeout(pollRestart, 1500);
        else finish(s.log);
      } catch {
        // The server may be bouncing (a build that crashes after listening) —
        // retry a few times before giving up on reading the outcome.
        if (cancelled) return;
        if (++statusFailures < 5) {
          timer = window.setTimeout(pollRestart, 1500);
          return;
        }
        // Outcome unreadable (e.g. session gone): don't silently reload —
        // finish the bar and prompt the user to reload.
        setProgress(100);
        setPhase('done');
        setReloadOpen(true);
      }
    };

    if (phase === 'updating') void pollUpdating();
    else if (phase === 'restarting') void pollRestart();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase, t]);

  // Keep the log scrolled to the newest line.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const start = async () => {
    setConfirmOpen(false);
    setStarting(true);
    setError(null);
    setNotice(null);
    setRolledBack(false);
    setLog('');
    setProgress(8);
    try {
      await api.post('/system/self-update');
      setPhase('updating');
    } catch (e) {
      setError(errMsg(e, t('security.errStartUpdate')));
    } finally {
      setStarting(false);
    }
  };

  const v = versionQ.data;
  const busy = phase !== 'idle' || starting;

  return (
    <div className="max-w-2xl">
      <div className="card p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <GitBranch className="h-4 w-4 text-zinc-400" aria-hidden /> {t('security.currentVersion')}
            </h3>
            {versionQ.isLoading ? (
              <p className="mt-2 text-sm text-zinc-400">{t('security.checking')}</p>
            ) : versionQ.isError ? (
              <p className="mt-2 text-sm text-zinc-400">{t('security.versionUnavailable')}</p>
            ) : (
              <div className="mt-2 space-y-1 text-sm text-zinc-300">
                <p>
                  <span className="text-zinc-500">proxsyno</span> {v?.version}
                  {v?.commit && (
                    <>
                      {' · '}
                      <span className="font-mono text-xs text-zinc-400">{v.commit}</span>
                    </>
                  )}
                  {v?.branch && <span className="text-zinc-500"> ({v.branch})</span>}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {v?.dirty && <Badge tone="warning">{t('security.localChanges')}</Badge>}
                  {v?.checked ? (
                    v.updateAvailable ? (
                      <Badge tone="accent">
                        {t('security.updatesAvailable', { count: v.behind ?? 0 })}
                      </Badge>
                    ) : (
                      <Badge tone="success">{t('security.upToDate')}</Badge>
                    )
                  ) : null}
                </div>
              </div>
            )}
          </div>
          <button
            className="btn-secondary shrink-0"
            onClick={() => versionQ.refetch()}
            disabled={versionQ.isFetching || busy}
          >
            <RefreshCw className="h-4 w-4" aria-hidden /> {t('security.check')}
          </button>
        </div>

        {v?.updateAvailable && v.changelog.length > 0 && (
          <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              <ScrollText className="h-3.5 w-3.5" aria-hidden /> {t('security.whatsNew')}
            </p>
            <ul className="space-y-1 text-sm text-zinc-300">
              {v.changelog.map((line, i) => (
                <li key={i} className="flex gap-2">
                  <span className="select-none text-orange-400" aria-hidden>
                    ·
                  </span>
                  <span className="min-w-0">{line}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-4 text-sm text-zinc-400">{t('security.updateDesc')}</p>

        {error && <SubmitError message={error} />}
        {notice && (
          <p className="mt-3 rounded-lg bg-zinc-800/60 px-3 py-2 text-sm text-zinc-300">{notice}</p>
        )}

        <button className="btn-primary mt-4" onClick={() => setConfirmOpen(true)} disabled={busy}>
          <DownloadCloud className="h-4 w-4" aria-hidden />
          {phase === 'updating'
            ? t('security.updating')
            : phase === 'restarting'
              ? t('security.restarting')
              : t('security.updateProxsyno')}
        </button>

        {(phase !== 'idle' || log) && (
          <div className="mt-4">
            {phase !== 'idle' && (
              <div className="mb-3">
                <div className="mb-1.5 flex items-center gap-2 text-sm text-zinc-300">
                  {phase !== 'done' && (
                    <RefreshCw className="h-4 w-4 animate-spin text-orange-400" aria-hidden />
                  )}
                  <span>
                    {phase === 'updating'
                      ? t('security.updating')
                      : phase === 'restarting'
                        ? t('security.restartingReconnecting')
                        : t('security.updateComplete')}
                  </span>
                </div>
                <ProgressBar value={progress} tone="accent" showLabel />
              </div>
            )}
            <pre
              ref={logRef}
              className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-300"
            >
              {log || t('security.waitingOutput')}
            </pre>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={reloadOpen}
        destructive={false}
        title={t(rolledBack ? 'security.updateFailedTitle' : 'security.updateComplete')}
        message={t(rolledBack ? 'security.reloadAfterRollback' : 'security.reloadPrompt')}
        confirmLabel={t('security.reloadNow')}
        cancelLabel={t('security.later')}
        onCancel={() => setReloadOpen(false)}
        onConfirm={() => window.location.reload()}
      />

      <ConfirmDialog
        open={confirmOpen}
        destructive={false}
        title={t('security.updateProxsyno')}
        message={t('security.updateConfirmMsg')}
        confirmLabel={t('security.updateNow')}
        busy={starting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={start}
      />
    </div>
  );
}

export default Security;
