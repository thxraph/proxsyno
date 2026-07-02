import { useEffect, useRef, useState } from 'react';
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
import { PageHeader } from '../../components/PageHeader';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { ErrorState, LoadingState } from '../../components/states';
import { IconBtn } from '../../components/IconBtn';
import { consumePendingSecurityTab, onSecurityTab } from './securityNav';

interface TabDef {
  key: string;
  label: string;
  icon: LucideIcon;
  render: () => JSX.Element;
}

const TABS: TabDef[] = [
  { key: 'sessions', label: 'Sessions', icon: Monitor, render: () => <SessionsTab /> },
  { key: '2fa', label: 'Two-factor', icon: KeyRound, render: () => <TwoFactorTab /> },
  { key: 'audit', label: 'Audit log', icon: ScrollText, render: () => <AuditTab /> },
  { key: 'backup', label: 'Backup config', icon: Archive, render: () => <BackupTab /> },
  { key: 'update', label: 'Update', icon: DownloadCloud, render: () => <UpdateTab /> },
];

export function Security() {
  const [active, setActive] = useState(() => consumePendingSecurityTab() ?? TABS[0].key);
  useEffect(() => onSecurityTab(setActive), []);
  const activeTab = TABS.find((t) => t.key === active) ?? TABS[0];

  return (
    <div>
      <PageHeader title="Security" description="Active sessions and the admin audit log" />

      <div className="mb-4 flex flex-wrap gap-1 border-b border-zinc-800">
        {TABS.map((t) => {
          const Icon = t.icon;
          const isActive = t.key === active;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActive(t.key)}
              className={cx(
                '-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'border-orange-500 text-orange-400'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200',
              )}
            >
              <Icon className="h-4 w-4" aria-hidden /> {t.label}
            </button>
          );
        })}
      </div>

      {activeTab.render()}
    </div>
  );
}

function SessionsTab() {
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
      header: 'User',
      render: (s) => (
        <span className="flex items-center gap-2">
          <span className="font-medium text-zinc-100">{s.user}</span>
          {s.current && <Badge tone="accent">this session</Badge>}
        </span>
      ),
    },
    { key: 'ip', header: 'IP', render: (s) => <span className="font-mono text-xs text-zinc-400">{s.ip}</span> },
    {
      key: 'ua',
      header: 'Client',
      render: (s) => (
        <span className="block max-w-xs truncate text-xs text-zinc-400" title={s.userAgent}>
          {s.userAgent || '—'}
        </span>
      ),
    },
    {
      key: 'iat',
      header: 'Signed in',
      render: (s) => <span className="text-xs text-zinc-400">{formatUnix(s.iat)}</span>,
    },
    {
      key: 'exp',
      header: 'Expires',
      render: (s) => <span className="text-xs text-zinc-400">{formatUnix(s.exp)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (s) => (
        <IconBtn
          title={s.current ? 'Sign out (this session)' : 'Revoke'}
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
          <Monitor className="h-4 w-4 text-zinc-400" aria-hidden /> Active sessions
        </h3>
        <button className="btn-secondary" onClick={() => q.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden /> Refresh
        </button>
      </div>

      {q.isLoading ? (
        <LoadingState label="Loading sessions…" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={q.data?.sessions ?? []}
          rowKey={(s) => s.jti}
          emptyMessage="No active sessions."
        />
      )}

      <ConfirmDialog
        open={!!toRevoke}
        title={toRevoke?.current ? 'Sign out' : 'Revoke session'}
        message={
          toRevoke?.current ? (
            <>Sign out of this session? You will be returned to the login screen.</>
          ) : (
            <>
              Revoke <strong>{toRevoke?.user}</strong>'s session from{' '}
              <span className="font-mono">{toRevoke?.ip}</span>? That client will be signed out.
            </>
          )
        }
        confirmLabel={toRevoke?.current ? 'Sign out' : 'Revoke'}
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
    onError: (e) => setError(errMsg(e, 'Failed to start setup')),
  });
  const enableMut = useMutation({
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/2fa/enable', { code: code.trim() }),
    onSuccess: (d) => {
      setRecoveryCodes(d.recoveryCodes);
      reset();
      refresh();
    },
    onError: (e) => setError(errMsg(e, 'Incorrect code')),
  });
  const disableMut = useMutation({
    mutationFn: () => api.post<void>('/auth/2fa/disable', { code: code.trim() }),
    onSuccess: () => {
      reset();
      refresh();
    },
    onError: (e) => setError(errMsg(e, 'Incorrect code')),
  });

  if (statusQ.isLoading) return <LoadingState label="Loading two-factor status…" />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;
  const enabled = statusQ.data?.enabled ?? false;

  // One-time recovery-code screen after enabling.
  if (recoveryCodes) {
    return (
      <div className="card max-w-lg p-5">
        <h3 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <KeyRound className="h-4 w-4 text-accent-500" /> Save your recovery codes
        </h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Store these somewhere safe. Each can be used once if you lose your authenticator. They
          won&apos;t be shown again.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-4 font-mono text-sm dark:bg-slate-900/50">
          {recoveryCodes.map((c) => (
            <span key={c} className="text-slate-700 dark:text-slate-200">
              {c}
            </span>
          ))}
        </div>
        <button className="btn-primary mt-4" onClick={() => setRecoveryCodes(null)}>
          I&apos;ve saved them
        </button>
      </div>
    );
  }

  // Enrollment screen (QR + confirm code).
  if (setup) {
    return (
      <div className="card max-w-lg p-5">
        <h3 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-50">
          <KeyRound className="h-4 w-4 text-accent-500" /> Set up two-factor
        </h3>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Scan this with an authenticator app (Google Authenticator, Authy, 1Password…), then enter
          the 6-digit code to confirm.
        </p>
        <div className="mt-4 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <img
            src={setup.qrDataUrl}
            alt="Two-factor QR code"
            className="h-44 w-44 shrink-0 rounded bg-white p-2"
          />
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
              Or enter this key manually
            </p>
            <p className="mt-1 break-all font-mono text-xs text-slate-600 dark:text-slate-300">
              {setup.secret}
            </p>
          </div>
        </div>
        {error && <SubmitError message={error} />}
        <FormField label="Confirmation code" className="mt-4">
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
            Cancel
          </button>
          <button
            className="btn-primary"
            onClick={() => enableMut.mutate()}
            disabled={enableMut.isPending || !code}
          >
            {enableMut.isPending ? 'Enabling…' : 'Enable two-factor'}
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
          <KeyRound className="h-4 w-4 text-slate-400" /> Two-factor authentication
        </h3>
        <Badge tone={enabled ? 'success' : 'neutral'}>{enabled ? 'Enabled' : 'Disabled'}</Badge>
      </div>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
        {enabled
          ? 'A code from your authenticator app is required each time you sign in.'
          : 'Require a time-based code from an authenticator app in addition to your password.'}
      </p>

      {error && <SubmitError message={error} />}

      {enabled ? (
        disabling ? (
          <div className="mt-4">
            <FormField label="Enter a current code or a recovery code to disable">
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
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={() => disableMut.mutate()}
                disabled={disableMut.isPending || !code}
              >
                {disableMut.isPending ? 'Disabling…' : 'Disable two-factor'}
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
            Disable two-factor
          </button>
        )
      ) : (
        <button
          className="btn-primary mt-4"
          onClick={() => setupMut.mutate()}
          disabled={setupMut.isPending}
        >
          {setupMut.isPending ? 'Starting…' : 'Enable two-factor'}
        </button>
      )}
    </div>
  );
}

function AuditTab() {
  const q = useQuery({
    queryKey: ['audit'],
    queryFn: () => api.get<{ entries: AuditEntry[] }>('/audit?limit=200'),
  });

  const columns: Column<AuditEntry>[] = [
    {
      key: 'ts',
      header: 'Time',
      render: (e) => <span className="whitespace-nowrap text-xs text-zinc-400">{formatDate(e.ts)}</span>,
    },
    { key: 'user', header: 'User', render: (e) => <span className="text-zinc-200">{e.user}</span> },
    { key: 'ip', header: 'IP', render: (e) => <span className="font-mono text-xs text-zinc-500">{e.ip}</span> },
    {
      key: 'action',
      header: 'Action',
      render: (e) => (
        <span className="font-mono text-xs">
          <span className="text-orange-400">{e.method}</span>{' '}
          <span className="text-zinc-300">{e.path}</span>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      align: 'right',
      render: (e) => <Badge tone={statusTone(e.status)}>{e.status}</Badge>,
    },
  ];

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <ShieldCheck className="h-4 w-4 text-zinc-400" aria-hidden /> Recent admin actions
        </h3>
        <button className="btn-secondary" onClick={() => q.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden /> Refresh
        </button>
      </div>

      {q.isLoading ? (
        <LoadingState label="Loading audit log…" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <DataTable
          columns={columns}
          rows={q.data?.entries ?? []}
          rowKey={(e) => `${e.ts}-${e.path}-${e.status}`}
          emptyMessage="No recorded actions yet."
        />
      )}
    </div>
  );
}

function BackupTab() {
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
        let message = 'Import failed';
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
      setError(errMsg(e, 'Import failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div className="card p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <DownloadCloud className="h-4 w-4 text-zinc-400" aria-hidden /> Download config backup
        </h3>
        <p className="mt-2 text-sm text-zinc-400">
          Download a <span className="font-mono">.tar.gz</span> of proxsyno&apos;s configuration —
          all settings under <span className="font-mono">/etc/proxsyno</span> plus the managed
          Samba (<span className="font-mono">smb.conf</span>) and NFS
          (<span className="font-mono">/etc/exports</span>) entries. Keep it somewhere safe for
          disaster recovery. It contains secrets, so store it securely.
        </p>
        <a className="btn-primary mt-4 inline-flex" href="/api/system/config-export" download>
          <DownloadCloud className="h-4 w-4" aria-hidden /> Download backup
        </a>
      </div>

      <div className="card p-5">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Upload className="h-4 w-4 text-zinc-400" aria-hidden /> Import config backup
        </h3>
        <p className="mt-2 text-sm text-zinc-400">
          Restore a previously downloaded backup. This <strong className="text-rose-400">overwrites
          the current configuration</strong> in place. A service restart is required afterwards for
          the restored settings to take effect — proxsyno will not restart on its own.
        </p>

        {error && <SubmitError message={error} />}
        {result && (
          <div className="mt-3 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
            Restored {result.restored.length} item{result.restored.length === 1 ? '' : 's'}. Restart
            proxsyno (<span className="font-mono">systemctl restart proxsyno</span>) to apply.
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
            <Upload className="h-4 w-4" aria-hidden /> {busy ? 'Importing…' : 'Import & overwrite'}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        destructive
        title="Overwrite configuration"
        message={
          <>
            Restore from <strong>{file?.name}</strong>? This replaces the current proxsyno
            configuration (and the managed smb.conf / exports entries) with the archive&apos;s
            contents. A restart is required afterwards. This cannot be undone.
          </>
        }
        confirmLabel="Overwrite"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={doImport}
      />
    </div>
  );
}

type UpdatePhase = 'idle' | 'updating' | 'restarting';

function UpdateTab() {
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
  const logRef = useRef<HTMLPreElement>(null);

  // Resume the view if an update is already running (e.g. tab reopened).
  useEffect(() => {
    api
      .get<SelfUpdateStatus>('/system/self-update/status')
      .then((s) => {
        if (s.running) {
          setLog(s.log);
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

    const pollUpdating = async () => {
      try {
        const s = await api.get<SelfUpdateStatus>('/system/self-update/status', {
          noAuthRedirect: true,
        });
        if (cancelled) return;
        setLog(s.log);
        if (!s.running) {
          // Ended without a restart → it failed or was a no-op. Stop and show log.
          setPhase('idle');
          setNotice('Update finished. Review the log below.');
          return;
        }
        timer = window.setTimeout(pollUpdating, 1500);
      } catch {
        if (!cancelled) setPhase('restarting');
      }
    };

    const pollRestart = async () => {
      try {
        await api.get<HealthResponse>('/health', { noAuthRedirect: true });
        if (!cancelled) window.location.reload();
      } catch {
        if (!cancelled) timer = window.setTimeout(pollRestart, 1500);
      }
    };

    if (phase === 'updating') void pollUpdating();
    else void pollRestart();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase]);

  // Keep the log scrolled to the newest line.
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const start = async () => {
    setConfirmOpen(false);
    setStarting(true);
    setError(null);
    setNotice(null);
    setLog('');
    try {
      await api.post('/system/self-update');
      setPhase('updating');
    } catch (e) {
      setError(errMsg(e, 'Failed to start update'));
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
              <GitBranch className="h-4 w-4 text-zinc-400" aria-hidden /> Current version
            </h3>
            {versionQ.isLoading ? (
              <p className="mt-2 text-sm text-zinc-400">Checking…</p>
            ) : versionQ.isError ? (
              <p className="mt-2 text-sm text-zinc-400">Version info unavailable.</p>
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
                  {v?.dirty && <Badge tone="warning">local changes</Badge>}
                  {v?.checked ? (
                    v.updateAvailable ? (
                      <Badge tone="accent">
                        {v.behind} update{v.behind === 1 ? '' : 's'} available
                      </Badge>
                    ) : (
                      <Badge tone="success">up to date</Badge>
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
            <RefreshCw className="h-4 w-4" aria-hidden /> Check
          </button>
        </div>

        {v?.updateAvailable && v.changelog.length > 0 && (
          <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950 p-3">
            <p className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-zinc-500">
              <ScrollText className="h-3.5 w-3.5" aria-hidden /> What's new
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

        <p className="mt-4 text-sm text-zinc-400">
          Updating pulls the latest code, rebuilds the app, and restarts the service. The connection
          will drop briefly while proxsyno restarts — this page reconnects automatically.
        </p>

        {error && <SubmitError message={error} />}
        {notice && (
          <p className="mt-3 rounded-lg bg-zinc-800/60 px-3 py-2 text-sm text-zinc-300">{notice}</p>
        )}

        <button className="btn-primary mt-4" onClick={() => setConfirmOpen(true)} disabled={busy}>
          <DownloadCloud className="h-4 w-4" aria-hidden />
          {phase === 'updating'
            ? 'Updating…'
            : phase === 'restarting'
              ? 'Restarting…'
              : 'Update proxsyno'}
        </button>

        {(phase !== 'idle' || log) && (
          <div className="mt-4">
            {phase === 'restarting' && (
              <p className="mb-2 flex items-center gap-2 text-sm text-orange-400">
                <RefreshCw className="h-4 w-4 animate-spin" aria-hidden /> Restarting proxsyno —
                reconnecting…
              </p>
            )}
            <pre
              ref={logRef}
              className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-zinc-950 p-3 font-mono text-xs text-zinc-300"
            >
              {log || 'Waiting for output…'}
            </pre>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        destructive={false}
        title="Update proxsyno"
        message={
          <>
            Pull the latest code, rebuild, and restart the service now? proxsyno will be briefly
            unavailable while it restarts.
          </>
        }
        confirmLabel="Update now"
        busy={starting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={start}
      />
    </div>
  );
}

export default Security;
