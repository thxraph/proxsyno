import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fan, Plus, Save, Search, Thermometer, Trash2 } from 'lucide-react';
import { api, errMsg } from '../../api/client';
import type {
  CoolingConfig,
  CoolingStatus,
  CurvePoint,
  FanControl,
  FanControllerDetection,
  FanMode,
  PwmChannel,
  TempSensor,
} from '../../lib/types';
import { PageHeader } from '../../components/PageHeader';
import { Badge } from '../../components/Badge';
import { FormField } from '../../components/FormField';
import { SubmitError } from '../../components/SubmitError';
import { ErrorState, LoadingState } from '../../components/states';
import { cx } from '../../lib/format';
import { useT } from '../../lib/i18n';

const MAX_POINTS = 8;

const DEFAULT_CURVE: CurvePoint[] = [
  { tempC: 35, percent: 30 },
  { tempC: 55, percent: 60 },
  { tempC: 75, percent: 100 },
];

// Mirrors the server's curvePercent (services/cooling.ts) so the editor can show
// what a curve would do right now without a round-trip.
function curvePercent(points: CurvePoint[], tempC: number): number {
  const pts = [...points].sort((a, b) => a.tempC - b.tempC);
  if (pts.length === 0) return 100;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (tempC <= first.tempC) return Math.round(first.percent);
  if (tempC >= last.tempC) return Math.round(last.percent);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (tempC <= b.tempC) {
      const span = b.tempC - a.tempC;
      const f = span <= 0 ? 1 : (tempC - a.tempC) / span;
      return Math.round(a.percent + f * (b.percent - a.percent));
    }
  }
  return Math.round(last.percent);
}

/** Cool → warm → hot, keyed off the sensor's own critical point when it has one. */
function tempTone(tempC: number, critC?: number): string {
  const hot = critC ?? 85;
  if (tempC >= hot - 5) return 'text-rose-400';
  if (tempC >= hot * 0.75) return 'text-amber-400';
  return 'text-zinc-100';
}

export function CoolingSettings() {
  const { t } = useT();
  const qc = useQueryClient();

  const statusQ = useQuery({
    queryKey: ['system', 'cooling'],
    queryFn: () => api.get<CoolingStatus>('/system/cooling'),
    refetchInterval: 5_000,
  });
  const configQ = useQuery({
    queryKey: ['system', 'cooling', 'config'],
    queryFn: () => api.get<CoolingConfig>('/system/cooling/config'),
  });

  // Editable copy, keyed by PWM channel. Seeded once both queries have landed;
  // channels with no stored control default to "auto" (firmware in charge).
  const [draft, setDraft] = useState<Record<string, FanControl> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const channels = useMemo(
    () => (statusQ.data?.chips ?? []).flatMap((c) => c.pwms),
    [statusQ.data],
  );
  const sensors = useMemo(
    () =>
      (statusQ.data?.chips ?? []).flatMap((c) =>
        c.temps.map((s) => ({ ...s, chip: c.name } as TempSensor & { chip: string })),
      ),
    [statusQ.data],
  );
  // Only a real temperature source may drive a curve — the server enforces the
  // same rule, so offering the others here would just produce a 400 on save.
  const curveSensors = useMemo(() => sensors.filter((s) => s.curveSource), [sensors]);

  if (statusQ.data && configQ.data && draft === null) {
    const stored = new Map(configQ.data.controls.map((c) => [c.pwmId, c]));
    const seeded: Record<string, FanControl> = {};
    for (const ch of channels) {
      seeded[ch.id] = stored.get(ch.id) ?? {
        pwmId: ch.id,
        mode: 'auto',
        percent: ch.percent,
        sensorId: curveSensors[0]?.id ?? '',
        points: DEFAULT_CURVE,
      };
    }
    setDraft(seeded);
  }

  const mut = useMutation({
    mutationFn: (controls: FanControl[]) =>
      api.put<CoolingConfig>('/system/cooling/config', { controls }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['system', 'cooling'] });
      setError(null);
    },
    onError: (e) => setError(errMsg(e)),
  });

  // Loading a driver changes what the host exposes, so a hit re-reads the scan.
  const detect = useMutation({
    mutationFn: () => api.post<FanControllerDetection>('/system/cooling/detect', {}),
    onSuccess: (r) => {
      if (r.status !== 'none') qc.invalidateQueries({ queryKey: ['system', 'cooling'] });
      setError(null);
    },
    onError: (e) => setError(errMsg(e)),
  });

  // Absence from the file means "firmware in charge", so `auto` channels are not
  // persisted — a channel dropped from the list is released on the next apply.
  // That also makes a pristine page (every channel defaulted to auto) compare
  // equal to a config that has never been written.
  const controls = draft
    ? channels.map((ch) => draft[ch.id]).filter((c): c is FanControl => !!c && c.mode !== 'auto')
    : [];
  const serialize = (list: FanControl[]) =>
    JSON.stringify([...list].sort((a, b) => a.pwmId.localeCompare(b.pwmId)));
  const dirty = configQ.data !== undefined && serialize(controls) !== serialize(configQ.data.controls);

  const update = (pwmId: string, patch: Partial<FanControl>) =>
    setDraft((d) => (d ? { ...d, [pwmId]: { ...d[pwmId]!, ...patch } } : d));

  if (statusQ.isLoading || configQ.isLoading) return <LoadingState label={t('common.loading')} />;
  if (statusQ.isError) return <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />;
  if (configQ.isError) return <ErrorState error={configQ.error} onRetry={() => configQ.refetch()} />;

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={t('controlpanel.coolingTitle')}
        description={t('controlpanel.coolingDescription')}
        actions={
          channels.length > 0 ? (
            <button
              type="button"
              className="btn-primary"
              disabled={!dirty || mut.isPending}
              onClick={() => {
                setError(null);
                mut.mutate(controls);
              }}
            >
              <Save className="h-4 w-4" aria-hidden />
              {mut.isPending ? t('common.saving') : t('common.save')}
            </button>
          ) : undefined
        }
      />

      {error && <SubmitError message={error} />}

      {/* Temperatures */}
      <div className="card mb-4 p-5">
        <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Thermometer className="h-4 w-4 text-zinc-400" aria-hidden />
          {t('controlpanel.coolingTemperatures')}
        </h3>
        {sensors.length === 0 ? (
          <p className="text-sm text-zinc-400">{t('controlpanel.coolingNoSensors')}</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {sensors.map((s) => (
              <div key={s.id}>
                <p className="truncate text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                  {s.label}
                </p>
                <p
                  className={cx(
                    'mt-0.5 text-xl font-semibold tabular-nums',
                    s.reliable ? tempTone(s.tempC, s.critC) : 'text-zinc-500',
                  )}
                >
                  {s.tempC.toFixed(1)}°C
                </p>
                {s.reliable ? (
                  <p className="truncate text-[11px] text-zinc-500">
                    {s.chip}
                    {s.critC !== undefined ? ` · ${t('controlpanel.coolingCrit', { temp: s.critC })}` : ''}
                  </p>
                ) : (
                  <p className="truncate text-[11px] text-zinc-500">
                    {s.chip}
                    <Badge tone="warning" className="ml-1.5">
                      {t('controlpanel.coolingSensorUnreliable')}
                    </Badge>
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Fans */}
      <div className="card p-5">
        <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <Fan className="h-4 w-4 text-zinc-400" aria-hidden />
          {t('controlpanel.coolingFans')}
        </h3>

        {channels.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm text-zinc-400">{t('controlpanel.coolingNoFans')}</p>
            {/* Most boards hide their fan chip behind a driver the kernel does
                not autoload, so "no fans" is usually one modprobe away. */}
            <button
              type="button"
              className="btn-secondary"
              disabled={detect.isPending}
              onClick={() => detect.mutate()}
            >
              <Search className="h-4 w-4" aria-hidden />
              {detect.isPending
                ? t('controlpanel.coolingDetecting')
                : t('controlpanel.coolingDetect')}
            </button>
            {detect.data && (
              <p
                className={cx(
                  'text-sm',
                  detect.data.status === 'none' ? 'text-amber-400' : 'text-emerald-400',
                )}
              >
                {detect.data.status === 'none'
                  ? t('controlpanel.coolingDetectNone')
                  : t('controlpanel.coolingDetectFound', {
                      module: detect.data.module ?? '',
                      chip: detect.data.chip ?? '',
                    })}
                {detect.data.status === 'detected' && !detect.data.persisted
                  ? ` ${t('controlpanel.coolingDetectNotPersisted')}`
                  : ''}
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-px overflow-hidden rounded-lg bg-zinc-800">
            {channels.map((ch) => (
              <FanRow
                key={ch.id}
                channel={ch}
                control={draft?.[ch.id]}
                sensors={curveSensors}
                onChange={(patch) => update(ch.id, patch)}
              />
            ))}
          </div>
        )}

        <p className="mt-4 text-xs text-zinc-500">{t('controlpanel.coolingNote')}</p>
      </div>
    </div>
  );
}

const MODES: FanMode[] = ['auto', 'manual', 'curve'];

function FanRow({
  channel,
  control,
  sensors,
  onChange,
}: {
  channel: PwmChannel;
  control?: FanControl;
  sensors: (TempSensor & { chip: string })[];
  onChange: (patch: Partial<FanControl>) => void;
}) {
  const { t } = useT();
  if (!control) return null;

  const sensor = sensors.find((s) => s.id === control.sensorId);
  const modeLabel: Record<FanMode, string> = {
    auto: t('controlpanel.coolingModeAuto'),
    manual: t('controlpanel.coolingModeManual'),
    curve: t('controlpanel.coolingModeCurve'),
  };

  const setPoint = (i: number, patch: Partial<CurvePoint>) =>
    onChange({ points: control.points.map((p, idx) => (idx === i ? { ...p, ...patch } : p)) });

  return (
    <div className="bg-zinc-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-medium text-zinc-100">
            {channel.label}
            <Badge tone={channel.controlled ? 'accent' : 'neutral'}>
              {channel.controlled
                ? t('controlpanel.coolingDriverProxsyno')
                : channel.mode === 'manual'
                  ? t('controlpanel.coolingDriverManual')
                  : channel.mode === 'full'
                    ? t('controlpanel.coolingDriverFull')
                    : t('controlpanel.coolingDriverFirmware')}
            </Badge>
          </p>
          <p className="text-[11px] text-zinc-500">
            {t('controlpanel.coolingDuty', { percent: channel.percent })}
            {channel.rpm !== undefined
              ? ` · ${channel.rpm > 0 ? t('controlpanel.coolingRpm', { rpm: channel.rpm }) : t('controlpanel.coolingNotSpinning')}`
              : ''}
          </p>
        </div>

        <div className="flex overflow-hidden rounded-lg border border-zinc-700">
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChange({ mode: m })}
              className={cx(
                'px-3 py-1 text-xs font-medium transition-colors',
                control.mode === m
                  ? 'bg-orange-500 text-white'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200',
              )}
            >
              {modeLabel[m]}
            </button>
          ))}
        </div>
      </div>

      {control.mode === 'manual' && (
        <div className="mt-4 flex items-center gap-3">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={control.percent}
            onChange={(e) => onChange({ percent: e.target.valueAsNumber })}
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-zinc-700 accent-orange-500"
            aria-label={t('controlpanel.coolingManualSpeed')}
          />
          <span className="w-12 text-right text-sm font-semibold tabular-nums text-zinc-100">
            {control.percent}%
          </span>
        </div>
      )}

      {control.mode === 'curve' && (
        <div className="mt-4 space-y-4">
          <FormField label={t('controlpanel.coolingSensor')}>
            <select
              className="input"
              value={control.sensorId}
              onChange={(e) => onChange({ sensorId: e.target.value })}
            >
              {sensors.length === 0 && <option value="">—</option>}
              {sensors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.chip})
                  {s.reliable ? '' : ` — ${t('controlpanel.coolingSensorUnreliable')}`}
                </option>
              ))}
            </select>
          </FormField>

          <CurveChart points={control.points} nowTempC={sensor?.tempC} />

          <div className="space-y-2">
            {control.points.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                  {t('controlpanel.coolingTemp')}
                  <input
                    type="number"
                    min={0}
                    max={120}
                    className="input h-8 w-20"
                    value={p.tempC}
                    onChange={(e) => setPoint(i, { tempC: e.target.valueAsNumber || 0 })}
                  />
                </label>
                <span className="text-zinc-600">→</span>
                <label className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                  {t('controlpanel.coolingSpeed')}
                  <input
                    type="number"
                    min={0}
                    max={100}
                    className="input h-8 w-20"
                    value={p.percent}
                    onChange={(e) => setPoint(i, { percent: e.target.valueAsNumber || 0 })}
                  />
                </label>
                <button
                  type="button"
                  aria-label={t('controlpanel.coolingRemovePoint')}
                  disabled={control.points.length <= 2}
                  onClick={() => onChange({ points: control.points.filter((_, idx) => idx !== i) })}
                  className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-rose-400 disabled:pointer-events-none disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              className="btn-ghost h-8 gap-1.5 px-2 text-sm"
              disabled={control.points.length >= MAX_POINTS}
              onClick={() => {
                const last = control.points[control.points.length - 1];
                onChange({
                  points: [
                    ...control.points,
                    {
                      tempC: Math.min(120, (last?.tempC ?? 40) + 10),
                      percent: Math.min(100, (last?.percent ?? 50) + 10),
                    },
                  ],
                });
              }}
            >
              <Plus className="h-4 w-4" aria-hidden /> {t('controlpanel.coolingAddPoint')}
            </button>
            {sensor && (
              <p className="text-xs text-zinc-500">
                {t('controlpanel.coolingNow', {
                  temp: sensor.tempC.toFixed(1),
                  percent: curvePercent(control.points, sensor.tempC),
                })}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Ramp preview: 0-120 °C on x, 0-100% duty on y, with the live reading marked. */
function CurveChart({ points, nowTempC }: { points: CurvePoint[]; nowTempC?: number }) {
  const w = 300;
  const h = 90;
  const x = (tempC: number) => (Math.max(0, Math.min(120, tempC)) / 120) * w;
  const y = (percent: number) => h - (Math.max(0, Math.min(100, percent)) / 100) * h;

  const pts = [...points].sort((a, b) => a.tempC - b.tempC);
  if (pts.length === 0) return null;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  // Flat before the first and after the last point, matching the controller.
  const path = [
    `${0},${y(first.percent)}`,
    ...pts.map((p) => `${x(p.tempC)},${y(p.percent)}`),
    `${w},${y(last.percent)}`,
  ].join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full rounded-lg bg-zinc-950" role="presentation">
      {[25, 50, 75].map((g) => (
        <line key={g} x1={0} x2={w} y1={y(g)} y2={y(g)} stroke="currentColor" className="text-zinc-800" strokeWidth={1} />
      ))}
      <polyline points={path} fill="none" stroke="currentColor" className="text-orange-500" strokeWidth={2} />
      {pts.map((p, i) => (
        <circle key={i} cx={x(p.tempC)} cy={y(p.percent)} r={3} className="fill-orange-400" />
      ))}
      {nowTempC !== undefined && (
        <line
          x1={x(nowTempC)}
          x2={x(nowTempC)}
          y1={0}
          y2={h}
          stroke="currentColor"
          className="text-zinc-500"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
      )}
    </svg>
  );
}
