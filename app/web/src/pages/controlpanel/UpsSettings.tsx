import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BatteryCharging, Gauge, Plug, Power, RotateCcw, Save, Timer } from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type { UpsPolicy, UpsStatus } from '../../lib/types';
import { PageHeader } from '../../components/PageHeader';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ProgressBar } from '../../components/ProgressBar';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { cx, formatUptime } from '../../lib/format';

function upsBadge(ups: UpsStatus): { tone: BadgeTone; label: string } {
  if (ups.lowBattery) return { tone: 'danger', label: 'Low battery' };
  if (ups.onBattery) return { tone: 'warning', label: 'On battery' };
  if (ups.online) return { tone: 'success', label: 'Online' };
  return { tone: 'neutral', label: ups.status ?? 'Unknown' };
}

function Metric({ label, icon: Icon, value }: { label: string; icon: typeof Gauge; value: string }) {
  return (
    <div>
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
        <Icon className="h-3 w-3" aria-hidden /> {label}
      </p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-zinc-100">{value}</p>
    </div>
  );
}

// Always-visible UPS surface for the Control Panel. Unlike the Dashboard card
// (which hides itself when no UPS is present), this shows a clear "not detected"
// state and always exposes the shutdown policy so it can be pre-configured.
export function UpsSettings() {
  const qc = useQueryClient();
  const upsQ = useQuery({
    queryKey: ['system', 'ups'],
    queryFn: () => api.get<UpsStatus>('/system/ups'),
    refetchInterval: 10_000,
  });
  const policyQ = useQuery({
    queryKey: ['system', 'ups', 'policy'],
    queryFn: () => api.get<UpsPolicy>('/system/ups/policy'),
  });

  const [enabled, setEnabled] = useState(false);
  const [onBatterySeconds, setOnBatterySeconds] = useState(300);
  const [minBatteryPct, setMinBatteryPct] = useState(20);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [powerAction, setPowerAction] = useState<null | 'reboot' | 'shutdown'>(null);
  const [powerMsg, setPowerMsg] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  const powerMut = useMutation({
    mutationFn: (a: 'reboot' | 'shutdown') => api.post(`/system/power/${a}`, undefined),
    onSuccess: (_d, a) => {
      setPowerAction(null);
      setPowerMsg({
        tone: 'info',
        text:
          a === 'reboot'
            ? 'The host is restarting — this connection will drop shortly.'
            : 'The host is shutting down — this connection will drop shortly.',
      });
    },
    onError: (e) => {
      setPowerAction(null);
      setPowerMsg({ tone: 'error', text: errMsg(e) });
    },
  });

  // Seed the form once from the fetched policy.
  if (policyQ.data && !loaded) {
    setEnabled(policyQ.data.enabled);
    setOnBatterySeconds(policyQ.data.onBatterySeconds);
    setMinBatteryPct(policyQ.data.minBatteryPct);
    setLoaded(true);
  }

  const mut = useMutation({
    mutationFn: () =>
      api.put<UpsPolicy>('/system/ups/policy', { enabled, onBatterySeconds, minBatteryPct }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system', 'ups', 'policy'] });
      setSaved(true);
    },
    onError: (e) => setError(errMsg(e)),
  });

  const ups = upsQ.data;
  const badge = ups?.available ? upsBadge(ups) : null;

  return (
    <div className="max-w-2xl">
      <PageHeader title="Power & UPS" description="Uninterruptible power supply status and shutdown policy" />

      <div className="card mb-4 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <BatteryCharging className="h-4 w-4 text-zinc-400" aria-hidden /> Status
            {ups?.model && <span className="text-sm font-normal text-zinc-400">· {ups.model}</span>}
          </h3>
          {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
        </div>

        {!ups ? (
          <p className="text-sm text-zinc-400">Checking…</p>
        ) : !ups.available ? (
          <p className="text-sm text-zinc-400">
            No UPS detected. Connect a USB UPS and install NUT (Network UPS Tools) on the host; it
            will appear here automatically. You can still set the shutdown policy below.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-4">
              <Metric
                label="Battery"
                icon={BatteryCharging}
                value={ups.batteryPct !== undefined ? `${ups.batteryPct}%` : '—'}
              />
              <Metric
                label="Load"
                icon={Gauge}
                value={ups.loadPct !== undefined ? `${ups.loadPct}%` : '—'}
              />
              <Metric
                label="Runtime"
                icon={Timer}
                value={ups.runtimeSec !== undefined ? formatUptime(ups.runtimeSec) : '—'}
              />
            </div>
            {ups.batteryPct !== undefined && (
              <div className="mt-4">
                <ProgressBar value={ups.batteryPct} autoTone />
              </div>
            )}
          </>
        )}
      </div>

      <div className="card p-5">
        <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Plug className="h-4 w-4 text-zinc-400" aria-hidden /> Shutdown policy
        </h3>

        {error && <SubmitError message={error} />}

        <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-zinc-200">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              setSaved(false);
            }}
            className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-accent-500 focus:ring-accent-500"
          />
          Enable automatic host shutdown
        </label>

        <FormField label="Shut down after seconds on battery">
          <input
            type="number"
            min={0}
            max={86400}
            className="input"
            value={onBatterySeconds}
            onChange={(e) => {
              setOnBatterySeconds(e.target.valueAsNumber || 0);
              setSaved(false);
            }}
          />
        </FormField>

        <FormField label="Or when battery drops below (%)">
          <input
            type="number"
            min={0}
            max={100}
            className="input"
            value={minBatteryPct}
            onChange={(e) => {
              setMinBatteryPct(e.target.valueAsNumber || 0);
              setSaved(false);
            }}
          />
        </FormField>

        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setError(null);
              mut.mutate();
            }}
            disabled={mut.isPending || !loaded}
          >
            <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? 'Saving…' : 'Save policy'}
          </button>
          {saved && !mut.isPending && <span className="text-sm text-emerald-400">Saved.</span>}
        </div>

        <p className="mt-3 text-xs text-zinc-500">
          The policy is saved now; automatic shutdown enforcement is not yet active.
        </p>
      </div>

      <div className="card mt-4 p-5">
        <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Power className="h-4 w-4 text-zinc-400" aria-hidden /> Host power
        </h3>
        <p className="mb-4 text-sm text-zinc-400">
          Restart or shut down the physical host. All running VMs and containers will be stopped.
        </p>

        {powerMsg && (
          <p
            className={cx(
              'mb-3 rounded-lg px-3 py-2 text-sm',
              powerMsg.tone === 'error' ? 'bg-rose-500/10 text-rose-300' : 'bg-zinc-800/60 text-zinc-300',
            )}
          >
            {powerMsg.text}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setPowerAction('reboot')}
            disabled={powerMut.isPending}
          >
            <RotateCcw className="h-4 w-4" aria-hidden /> Restart
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={() => setPowerAction('shutdown')}
            disabled={powerMut.isPending}
          >
            <Power className="h-4 w-4" aria-hidden /> Shut down
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={powerAction !== null}
        destructive
        title={powerAction === 'shutdown' ? 'Shut down host' : 'Restart host'}
        message={
          powerAction === 'shutdown'
            ? 'Power off the physical host now? All VMs and containers will be stopped and the machine will need to be powered back on manually.'
            : 'Restart the physical host now? All VMs and containers will be stopped and this connection will drop until it comes back up.'
        }
        confirmLabel={powerAction === 'shutdown' ? 'Shut down' : 'Restart'}
        busy={powerMut.isPending}
        onCancel={() => setPowerAction(null)}
        onConfirm={() => powerAction && powerMut.mutate(powerAction)}
      />
    </div>
  );
}
