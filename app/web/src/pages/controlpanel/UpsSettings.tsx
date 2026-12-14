import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BatteryCharging, Gauge, Plug, Save, Timer } from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type { ApcupsdConfig, ApcupsdConnectionType, UpsPolicy, UpsStatus } from '../../lib/types';
import { PageHeader } from '../../components/PageHeader';
import { Badge, type BadgeTone } from '../../components/Badge';
import { ProgressBar } from '../../components/ProgressBar';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { formatUptime } from '../../lib/format';
import { useT } from '../../lib/i18n';

function upsBadge(ups: UpsStatus, t: (key: string) => string): { tone: BadgeTone; label: string } {
  if (ups.lowBattery) return { tone: 'danger', label: t('controlpanel.statusLowBattery') };
  if (ups.onBattery) return { tone: 'warning', label: t('controlpanel.statusOnBattery') };
  if (ups.online) return { tone: 'success', label: t('controlpanel.statusOnline') };
  return { tone: 'neutral', label: ups.status ?? t('controlpanel.statusUnknown') };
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
  const { t } = useT();
  const upsQ = useQuery({
    queryKey: ['system', 'ups'],
    queryFn: () => api.get<UpsStatus>('/system/ups'),
    refetchInterval: 10_000,
  });

  const ups = upsQ.data;
  const badge = ups?.available ? upsBadge(ups, t) : null;
  const providerLabel = ups?.provider === 'apcupsd' ? 'apcupsd' : ups?.provider === 'nut' ? 'NUT' : null;

  return (
    <div className="max-w-2xl">
      <PageHeader title={t('controlpanel.upsTitle')} description={t('controlpanel.upsDescription')} />

      <div className="card mb-4 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <BatteryCharging className="h-4 w-4 text-zinc-400" aria-hidden /> {t('controlpanel.statusHeading')}
            {ups?.model && <span className="text-sm font-normal text-zinc-400">· {ups.model}</span>}
            {providerLabel && (
              <span className="text-xs font-normal text-zinc-500">· {t('controlpanel.via')} {providerLabel}</span>
            )}
          </h3>
          {badge && <Badge tone={badge.tone}>{badge.label}</Badge>}
        </div>

        {!ups ? (
          <p className="text-sm text-zinc-400">{t('controlpanel.checking')}</p>
        ) : !ups.available ? (
          <p className="text-sm text-zinc-400">
            {t('controlpanel.noUpsDetected')}
          </p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-4">
              <Metric
                label={t('controlpanel.metricBattery')}
                icon={BatteryCharging}
                value={ups.batteryPct !== undefined ? `${ups.batteryPct}%` : '—'}
              />
              <Metric
                label={t('controlpanel.metricLoad')}
                icon={Gauge}
                value={ups.loadPct !== undefined ? `${ups.loadPct}%` : '—'}
              />
              <Metric
                label={t('controlpanel.metricRuntime')}
                icon={Timer}
                value={ups.runtimeSec !== undefined ? formatUptime(ups.runtimeSec) : '—'}
              />
            </div>
            {ups.batteryPct !== undefined && (
              <div className="mt-4">
                {/* Charge: low is bad, so the tone runs opposite to a usage bar. */}
                <ProgressBar
                  value={ups.batteryPct}
                  tone={ups.batteryPct < 25 ? 'danger' : ups.batteryPct < 50 ? 'warning' : 'success'}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* apcupsd is edited directly (its own config file). NUT / no-daemon use
          proxsyno's persisted policy. */}
      <PowerConfig provider={ups?.provider} />
    </div>
  );
}

// Picks the right config surface. When a NUT UPS is active it always uses the
// proxsyno policy. Otherwise, if apcupsd is installed (its config reads back),
// the full apcupsd editor is shown — reachable even before apcupsd is talking to
// a UPS, so a fresh USB/network connection can be set up here.
function PowerConfig({ provider }: { provider?: string }) {
  const apcQ = useQuery({
    queryKey: ['system', 'ups', 'apcupsd'],
    queryFn: () => api.get<ApcupsdConfig>('/system/ups/apcupsd'),
    retry: false,
  });
  if (provider === 'nut') return <NutPolicyCard />;
  if (apcQ.isLoading) return null;
  if (apcQ.isSuccess) return <ApcupsdConfigCard />;
  return <NutPolicyCard />;
}

// proxsyno-persisted policy (used with NUT or when no UPS is present yet).
function NutPolicyCard() {
  const { t } = useT();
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
        <Plug className="h-4 w-4 text-zinc-400" aria-hidden /> {t('controlpanel.shutdownPolicy')}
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
        {t('controlpanel.enableAutoShutdown')}
      </label>

      <FormField label={t('controlpanel.labelShutdownAfterSeconds')}>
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

      <FormField label={t('controlpanel.labelBatteryBelow')}>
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
          <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? t('common.saving') : t('controlpanel.savePolicy')}
        </button>
        {saved && !mut.isPending && <span className="text-sm text-emerald-400">{t('common.saved')}</span>}
      </div>

      <p className="mt-3 text-xs text-zinc-500">
        {t('controlpanel.nutPolicyNote')}
      </p>
    </div>
  );
}

// Small uppercase divider heading for a group of fields within the apcupsd card.
function Section({ label }: { label: string }) {
  return (
    <p className="mb-3 mt-6 border-t border-zinc-800 pt-4 text-[10px] font-medium uppercase tracking-wide text-zinc-500 first:mt-0 first:border-0 first:pt-0">
      {label}
    </p>
  );
}

// Cable default per connection type (USB uses the "usb" cable; net/SNMP use ether).
const CABLE_DEFAULT: Record<ApcupsdConnectionType, string> = {
  usb: 'usb',
  net: 'ether',
  snmp: 'ether',
};

// Full apcupsd editor: connection (USB / network / SNMP), the NIS server, and the
// shutdown thresholds — read from and written straight to /etc/apcupsd/apcupsd.conf,
// applied by restarting apcupsd.
function ApcupsdConfigCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const cfgQ = useQuery({
    queryKey: ['system', 'ups', 'apcupsd'],
    queryFn: () => api.get<ApcupsdConfig>('/system/ups/apcupsd'),
    retry: false,
  });

  const [upsName, setUpsName] = useState('');
  const [connectionType, setConnectionType] = useState<ApcupsdConnectionType>('usb');
  const [cable, setCable] = useState('usb');
  const [device, setDevice] = useState('');
  const [netServer, setNetServer] = useState(true);
  const [nisIp, setNisIp] = useState('0.0.0.0');
  const [nisPort, setNisPort] = useState(3551);
  const [timeoutSeconds, setTimeoutSeconds] = useState(0);
  const [batteryLevelPct, setBatteryLevelPct] = useState(5);
  const [minutes, setMinutes] = useState(3);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (cfgQ.data && !loaded) {
    setUpsName(cfgQ.data.upsName);
    setConnectionType(cfgQ.data.connectionType);
    setCable(cfgQ.data.cable);
    setDevice(cfgQ.data.device);
    setNetServer(cfgQ.data.netServer);
    setNisIp(cfgQ.data.nisIp);
    setNisPort(cfgQ.data.nisPort);
    setTimeoutSeconds(cfgQ.data.timeoutSeconds);
    setBatteryLevelPct(cfgQ.data.batteryLevelPct);
    setMinutes(cfgQ.data.minutes);
    setLoaded(true);
  }

  const dirty = () => setSaved(false);

  const mut = useMutation({
    mutationFn: () =>
      api.put<ApcupsdConfig>('/system/ups/apcupsd', {
        upsName,
        connectionType,
        cable,
        device,
        netServer,
        nisIp,
        nisPort,
        timeoutSeconds,
        batteryLevelPct,
        minutes,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system', 'ups'] });
      setSaved(true);
    },
    onError: (e) => setError(errMsg(e)),
  });

  const devicePlaceholder =
    connectionType === 'net'
      ? t('controlpanel.devicePlaceholderNet')
      : connectionType === 'snmp'
        ? t('controlpanel.devicePlaceholderSnmp')
        : '';

  return (
    <div className="card p-5">
      <h3 className="mb-1 flex items-center gap-2 text-sm font-semibold text-zinc-100">
        <Plug className="h-4 w-4 text-zinc-400" aria-hidden /> {t('controlpanel.apcConfigTitle')}
        <Badge tone="accent">apcupsd</Badge>
      </h3>
      <p className="mb-2 text-sm text-zinc-400">{t('controlpanel.apcConfigIntro')}</p>

      {error && <SubmitError message={error} />}

      <Section label={t('controlpanel.apcSectionConnection')} />

      <FormField label={t('controlpanel.labelConnectionType')}>
        <select
          className="input"
          value={connectionType}
          onChange={(e) => {
            const next = e.target.value as ApcupsdConnectionType;
            setConnectionType(next);
            setCable(CABLE_DEFAULT[next]);
            if (next === 'usb') setDevice('');
            dirty();
          }}
        >
          <option value="usb">{t('controlpanel.connUsb')}</option>
          <option value="net">{t('controlpanel.connNet')}</option>
          <option value="snmp">{t('controlpanel.connSnmp')}</option>
        </select>
      </FormField>

      <FormField label={t('controlpanel.labelUpsName')}>
        <input
          type="text"
          className="input"
          value={upsName}
          placeholder={t('controlpanel.upsNamePlaceholder')}
          onChange={(e) => {
            setUpsName(e.target.value);
            dirty();
          }}
        />
      </FormField>

      <FormField label={t('controlpanel.labelCable')}>
        <input
          type="text"
          className="input"
          value={cable}
          onChange={(e) => {
            setCable(e.target.value);
            dirty();
          }}
        />
      </FormField>

      {connectionType !== 'usb' && (
        <FormField label={t('controlpanel.labelDevice')}>
          <input
            type="text"
            className="input"
            value={device}
            placeholder={devicePlaceholder}
            onChange={(e) => {
              setDevice(e.target.value);
              dirty();
            }}
          />
        </FormField>
      )}

      <Section label={t('controlpanel.apcSectionServer')} />

      <label className="mb-4 flex cursor-pointer items-center gap-2 text-sm text-zinc-200">
        <input
          type="checkbox"
          checked={netServer}
          onChange={(e) => {
            setNetServer(e.target.checked);
            dirty();
          }}
          className="h-4 w-4 rounded border-zinc-700 bg-zinc-950 text-accent-500 focus:ring-accent-500"
        />
        {t('controlpanel.labelNetServer')}
      </label>

      {netServer && (
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t('controlpanel.labelNisIp')}>
            <input
              type="text"
              className="input"
              value={nisIp}
              onChange={(e) => {
                setNisIp(e.target.value);
                dirty();
              }}
            />
          </FormField>
          <FormField label={t('controlpanel.labelNisPort')}>
            <input
              type="number"
              min={1}
              max={65535}
              className="input"
              value={nisPort}
              onChange={(e) => {
                setNisPort(e.target.valueAsNumber || 0);
                dirty();
              }}
            />
          </FormField>
          <p className="col-span-2 -mt-1 text-xs text-zinc-500">{t('controlpanel.nisIpHint')}</p>
        </div>
      )}

      <Section label={t('controlpanel.apcSectionShutdown')} />

      <p className="mb-3 text-xs text-zinc-500">{t('controlpanel.apcupsdIntro')}</p>

      <FormField label={t('controlpanel.labelApcTimeout')}>
        <input
          type="number"
          min={0}
          max={86400}
          className="input"
          value={timeoutSeconds}
          onChange={(e) => {
            setTimeoutSeconds(e.target.valueAsNumber || 0);
            dirty();
          }}
        />
      </FormField>

      <FormField label={t('controlpanel.labelApcBatteryLevel')}>
        <input
          type="number"
          min={0}
          max={100}
          className="input"
          value={batteryLevelPct}
          onChange={(e) => {
            setBatteryLevelPct(e.target.valueAsNumber || 0);
            dirty();
          }}
        />
      </FormField>

      <FormField label={t('controlpanel.labelApcMinutes')}>
        <input
          type="number"
          min={0}
          max={1440}
          className="input"
          value={minutes}
          onChange={(e) => {
            setMinutes(e.target.valueAsNumber || 0);
            dirty();
          }}
        />
      </FormField>

      <div className="mt-5 flex items-center gap-3">
        <button
          type="button"
          className="btn-primary"
          onClick={() => {
            setError(null);
            mut.mutate();
          }}
          disabled={mut.isPending || !loaded}
        >
          <Save className="h-4 w-4" aria-hidden /> {mut.isPending ? t('common.saving') : t('controlpanel.saveApply')}
        </button>
        {saved && !mut.isPending && <span className="text-sm text-emerald-400">{t('controlpanel.savedApplied')}</span>}
      </div>

      <p className="mt-3 text-xs text-zinc-500">
        {t('controlpanel.apcupsdWrittenPrefix')}{' '}
        <code className="text-zinc-400">/etc/apcupsd/apcupsd.conf</code>{' '}
        {t('controlpanel.apcupsdWrittenSuffix')}
      </p>
    </div>
  );
}
