import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BatteryCharging, Gauge, Plug, Save, Timer } from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type { ApcupsdConfig, UpsPolicy, UpsStatus } from '../../lib/types';
import { PageHeader } from '../../components/PageHeader';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ProgressBar } from '../../components/ProgressBar';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { formatUptime } from '../../lib/format';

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
// state and always exposes the shutdown policy so it can be configured.
export function UpsSettings() {
  const upsQ = useQuery({
    queryKey: ['system', 'ups'],
    queryFn: () => api.get<UpsStatus>('/system/ups'),
    refetchInterval: 10_000,
  });

  const ups = upsQ.data;
  const badge = ups?.available ? upsBadge(ups) : null;
  const providerLabel = ups?.provider === 'apcupsd' ? 'apcupsd' : ups?.provider === 'nut' ? 'NUT' : null;

  return (
    <div className="max-w-2xl">
      <PageHeader title="Power & UPS" description="Uninterruptible power supply status and shutdown policy" />

      <div className="card mb-4 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <BatteryCharging className="h-4 w-4 text-zinc-400" aria-hidden /> Status
            {ups?.model && <span className="text-sm font-normal text-zinc-400">· {ups.model}</span>}
            {providerLabel && (
              <span className="text-xs font-normal text-zinc-500">· via {providerLabel}</span>
            )}
          </h3>
          {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
        </div>

        {!ups ? (
          <p className="text-sm text-zinc-400">Checking…</p>
        ) : !ups.available ? (
          <p className="text-sm text-zinc-400">
            No UPS detected. Connect a USB UPS and install NUT (Network UPS Tools) or apcupsd on the
            host; it will appear here automatically. You can still set the shutdown policy below.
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

      {/* apcupsd enforces its own thresholds — edit its real config. Everything
          else (NUT / none) uses proxsyno's own persisted policy. */}
      {ups?.provider === 'apcupsd' ? <ApcupsdPolicyCard /> : <NutPolicyCard />}
    </div>
  );
}

// proxsyno-persisted policy (used with NUT or when no UPS is present yet).
function NutPolicyCard() {
  const qc = useQueryClient();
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

  return (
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
        When enabled and a NUT UPS is present, proxsyno powers the host off once it has been on
        battery past the time limit, the charge drops below the percentage, or the UPS signals low
        battery.
      </p>
    </div>
  );
}

// apcupsd's real thresholds (TIMEOUT / BATTERYLEVEL / MINUTES), read and written
// straight to /etc/apcupsd/apcupsd.conf and applied by restarting apcupsd.
function ApcupsdPolicyCard() {
  const qc = useQueryClient();
  const cfgQ = useQuery({
    queryKey: ['system', 'ups', 'apcupsd'],
    queryFn: () => api.get<ApcupsdConfig>('/system/ups/apcupsd'),
  });

  const [timeoutSeconds, setTimeoutSeconds] = useState(0);
  const [batteryLevelPct, setBatteryLevelPct] = useState(5);
  const [minutes, setMinutes] = useState(3);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (cfgQ.data && !loaded) {
    setTimeoutSeconds(cfgQ.data.timeoutSeconds);
    setBatteryLevelPct(cfgQ.data.batteryLevelPct);
    setMinutes(cfgQ.data.minutes);
    setLoaded(true);
  }

  const mut = useMutation({
    mutationFn: () =>
      api.put<ApcupsdConfig>('/system/ups/apcupsd', { timeoutSeconds, batteryLevelPct, minutes }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system', 'ups', 'apcupsd'] });
      setSaved(true);
    },
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <div className="card p-5">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-zinc-100">
        <Plug className="h-4 w-4 text-zinc-400" aria-hidden /> Shutdown policy
        <Badge tone="accent">apcupsd</Badge>
      </h3>
      <p className="mb-4 text-sm text-zinc-400">
        These thresholds are apcupsd's own — the daemon powers the host down when any is reached.
      </p>

      {error && <SubmitError message={error} />}

      <FormField label="Shut down after seconds on battery (TIMEOUT, 0 = off)">
        <input
          type="number"
          min={0}
          max={86400}
          className="input"
          value={timeoutSeconds}
          onChange={(e) => {
            setTimeoutSeconds(e.target.valueAsNumber || 0);
            setSaved(false);
          }}
        />
      </FormField>

      <FormField label="Or when battery drops below (%) (BATTERYLEVEL)">
        <input
          type="number"
          min={0}
          max={100}
          className="input"
          value={batteryLevelPct}
          onChange={(e) => {
            setBatteryLevelPct(e.target.valueAsNumber || 0);
            setSaved(false);
          }}
        />
      </FormField>

      <FormField label="Or when runtime drops below (minutes) (MINUTES)">
        <input
          type="number"
          min={0}
          max={1440}
          className="input"
          value={minutes}
          onChange={(e) => {
            setMinutes(e.target.valueAsNumber || 0);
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
          <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? 'Saving…' : 'Save & apply'}
        </button>
        {saved && !mut.isPending && <span className="text-sm text-emerald-400">Saved & applied.</span>}
      </div>

      <p className="mt-3 text-xs text-zinc-500">
        Written to <code className="text-zinc-400">/etc/apcupsd/apcupsd.conf</code> and applied by
        restarting apcupsd.
      </p>
    </div>
  );
}
