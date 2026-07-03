import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Film, ImageOff, Inbox } from 'lucide-react';
import { api } from '../../api/client';
import { Badge } from '../../components/Badge';
import { Modal } from '../../components/Modal';
import { EmptyState, ErrorState, LoadingState } from '../../components/states';
import { formatDate } from '../../lib/format';
import { useT } from '../../lib/i18n';
import type { SurveillanceEvent } from './types';

const EVENTS_REFETCH_MS = 10_000;

// Time-range filter → "after" cutoff in epoch seconds (null = no limit).
const RANGES: { labelKey: string; hours: number | null }[] = [
  { labelKey: 'media.rangeLastHour', hours: 1 },
  { labelKey: 'media.rangeLast6h', hours: 6 },
  { labelKey: 'media.rangeLast24h', hours: 24 },
  { labelKey: 'media.rangeLast7d', hours: 24 * 7 },
  { labelKey: 'media.rangeAllTime', hours: null },
];

function durationLabel(sec: number | null): string | null {
  if (sec === null) return null;
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s ? `${m}m ${s}s` : `${m}m`;
}

function EventThumb({ event }: { event: SurveillanceEvent }) {
  const { t } = useT();
  const [errored, setErrored] = useState(false);
  if (errored || !event.hasSnapshot) {
    return (
      <div className="flex aspect-video w-full items-center justify-center bg-zinc-950 text-zinc-600">
        <ImageOff className="h-6 w-6" aria-hidden />
      </div>
    );
  }
  return (
    <img
      src={`/api/surveillance/event/${encodeURIComponent(event.id)}/thumbnail.jpg`}
      alt={t('media.eventThumbAlt', { label: event.label, camera: event.camera })}
      className="aspect-video w-full bg-zinc-950 object-cover"
      onError={() => setErrored(true)}
    />
  );
}

export function EventsList({ cameras }: { cameras: string[] }) {
  const { t } = useT();
  const [camera, setCamera] = useState('');
  const [label, setLabel] = useState('');
  const [rangeIdx, setRangeIdx] = useState(2); // default: last 24 hours
  const [active, setActive] = useState<SurveillanceEvent | null>(null);

  // Object-type list for the filter — derived server-side from recent events.
  const labelsQ = useQuery({
    queryKey: ['surveillance', 'labels'],
    queryFn: () => api.get<string[]>('/surveillance/labels'),
    retry: false,
  });

  const query = useMemo(() => {
    const sp = new URLSearchParams();
    if (camera) sp.set('camera', camera);
    if (label) sp.set('label', label);
    const hours = RANGES[rangeIdx].hours;
    if (hours !== null) {
      sp.set('after', String(Math.floor(Date.now() / 1000) - hours * 3600));
    }
    sp.set('limit', '100');
    return sp.toString();
  }, [camera, label, rangeIdx]);

  const eventsQ = useQuery({
    queryKey: ['surveillance', 'events', query],
    queryFn: () => api.get<SurveillanceEvent[]>(`/surveillance/events?${query}`),
    refetchInterval: EVENTS_REFETCH_MS,
    retry: false,
  });

  const labels = labelsQ.data ?? [];

  const filters = (
    <div className="flex flex-wrap items-end gap-3 rounded-xl bg-zinc-900 p-3">
      <label className="flex flex-col gap-1">
        <span className="label">{t('media.cameraLabel')}</span>
        <select className="input" value={camera} onChange={(e) => setCamera(e.target.value)}>
          <option value="">{t('media.allCameras')}</option>
          {cameras.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">{t('media.objectLabel')}</span>
        <select className="input" value={label} onChange={(e) => setLabel(e.target.value)}>
          <option value="">{t('media.allObjects')}</option>
          {labels.map((l) => (
            <option key={l} value={l} className="capitalize">
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="label">{t('media.timeRange')}</span>
        <select
          className="input"
          value={rangeIdx}
          onChange={(e) => setRangeIdx(Number(e.target.value))}
        >
          {RANGES.map((r, i) => (
            <option key={r.labelKey} value={i}>
              {t(r.labelKey)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );

  const events = eventsQ.data ?? [];

  return (
    <div className="flex flex-col gap-3">
      {filters}

      {eventsQ.isLoading ? (
        <LoadingState label={t('media.loadingEvents')} />
      ) : eventsQ.isError ? (
        <ErrorState error={eventsQ.error} onRetry={() => eventsQ.refetch()} />
      ) : events.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={t('media.noEvents')}
          message={t('media.noEventsMsg')}
        />
      ) : (
        <ul className="grid gap-px sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {events.map((ev) => (
            <li key={ev.id}>
              <button
                type="button"
                onClick={() => setActive(ev)}
                className="group flex w-full flex-col overflow-hidden rounded-xl bg-zinc-900 text-left hover:bg-zinc-800/60"
              >
                <div className="relative">
                  <EventThumb event={ev} />
                  {ev.hasClip && (
                    <span className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-zinc-100">
                      <Film className="h-3 w-3 text-orange-400" aria-hidden /> {t('media.clip')}
                    </span>
                  )}
                  {durationLabel(ev.durationSec) && (
                    <span className="absolute bottom-1.5 right-1.5 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-zinc-100">
                      {durationLabel(ev.durationSec)}
                    </span>
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-1 p-2">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium capitalize text-zinc-100">
                      {ev.label}
                      {ev.subLabel ? ` · ${ev.subLabel}` : ''}
                    </span>
                    <Badge tone="neutral">{ev.camera}</Badge>
                  </div>
                  <p className="text-xs text-zinc-500">{formatDate(ev.startTime * 1000)}</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={active !== null}
        onClose={() => setActive(null)}
        size="lg"
        title={active ? `${active.label} · ${active.camera}` : ''}
      >
        {active && (
          <div className="flex flex-col gap-2">
            {active.hasClip ? (
              <video
                key={active.id}
                controls
                autoPlay
                className="w-full rounded-lg bg-zinc-950"
                poster={`/api/surveillance/event/${encodeURIComponent(active.id)}/thumbnail.jpg`}
                src={`/api/surveillance/event/${encodeURIComponent(active.id)}/clip.mp4`}
              />
            ) : active.hasSnapshot ? (
              <img
                src={`/api/surveillance/event/${encodeURIComponent(active.id)}/snapshot.jpg`}
                alt={t('media.eventSnapshotAlt', { label: active.label })}
                className="w-full rounded-lg bg-zinc-950 object-contain"
              />
            ) : (
              <div className="flex aspect-video w-full items-center justify-center rounded-lg bg-zinc-950 text-zinc-600">
                <ImageOff className="h-8 w-8" aria-hidden />
              </div>
            )}
            <p className="text-xs text-zinc-500">
              {formatDate(active.startTime * 1000)}
              {durationLabel(active.durationSec) ? ` · ${durationLabel(active.durationSec)}` : ''}
              {active.zones.length ? ` · ${active.zones.join(', ')}` : ''}
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
