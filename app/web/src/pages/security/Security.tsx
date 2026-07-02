import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Monitor,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { api } from '../../api/client';
import type { AuditEntry, SessionInfo } from '../../lib/types';
import { cx, formatDate, formatUnix } from '../../lib/format';
import { PageHeader } from '../../components/PageHeader';
import { DataTable, type Column } from '../../components/DataTable';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import { IconBtn } from '../../components/IconBtn';

interface TabDef {
  key: string;
  label: string;
  icon: LucideIcon;
  render: () => JSX.Element;
}

const TABS: TabDef[] = [
  { key: 'sessions', label: 'Sessions', icon: Monitor, render: () => <SessionsTab /> },
  { key: 'audit', label: 'Audit log', icon: ScrollText, render: () => <AuditTab /> },
];

export function Security() {
  const [active, setActive] = useState(TABS[0].key);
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

export default Security;
