import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Cctv, ExternalLink, ListVideo, RefreshCw, VideoOff } from 'lucide-react';
import { api } from '../../api/client';
import { PageHeader } from '../../components/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '../../components/states';
import { useT } from '../../lib/i18n';
import { CameraTile } from './CameraTile';
import { EventsList } from './EventsList';
import type { SurveillanceStatus } from './types';

const STATUS_REFETCH_MS = 15_000;
const CAMERA_REFRESH_MS = 1_500;

export function Surveillance() {
  const { t } = useT();
  const statusQ = useQuery({
    queryKey: ['surveillance', 'status'],
    queryFn: () => api.get<SurveillanceStatus>('/surveillance/status'),
    refetchInterval: STATUS_REFETCH_MS,
    retry: false,
  });

  // Shared clock that cache-busts every camera <img> on one interval.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), CAMERA_REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  const status = statusQ.data;
  const cameras = status?.cameras ?? [];

  const openFrigate = status?.ui ? (
    <a className="btn-secondary" href={status.ui} target="_blank" rel="noreferrer">
      <ExternalLink className="h-4 w-4" /> {t('media.openFrigate')}
    </a>
  ) : null;

  if (statusQ.isLoading) {
    return (
      <div>
        <PageHeader title={t('media.surveillanceTitle')} description={t('media.surveillanceDesc')} />
        <LoadingState label={t('media.contactingFrigate')} />
      </div>
    );
  }

  if (statusQ.isError) {
    return (
      <div>
        <PageHeader title={t('media.surveillanceTitle')} description={t('media.surveillanceDesc')} />
        <ErrorState error={statusQ.error} onRetry={() => statusQ.refetch()} />
      </div>
    );
  }

  if (!status?.available) {
    return (
      <div>
        <PageHeader title={t('media.surveillanceTitle')} description={t('media.surveillanceDesc')} />
        <EmptyState
          icon={VideoOff}
          title={t('media.frigateUnavailable')}
          message={t('media.frigateUnavailableMsg')}
          action={openFrigate ?? undefined}
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={t('media.surveillanceTitle')}
        description={
          status.version
            ? t('media.surveillanceDescVersion', { version: status.version })
            : t('media.surveillanceDesc')
        }
        actions={
          <div className="flex items-center gap-2">
            {openFrigate}
            <button type="button" className="btn-secondary" onClick={() => statusQ.refetch()}>
              <RefreshCw className="h-4 w-4" /> {t('common.refresh')}
            </button>
          </div>
        }
      />

      <div className="flex flex-col gap-px">
        {/* Camera grid */}
        <section>
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-zinc-400">
            <Cctv className="h-4 w-4" aria-hidden /> {t('media.camerasHeading')}
          </h2>
          {cameras.length === 0 ? (
            <EmptyState
              icon={Cctv}
              title={t('media.noCameras')}
              message={t('media.noCamerasMsg')}
            />
          ) : (
            <div className="grid gap-px sm:grid-cols-2 lg:grid-cols-3">
              {cameras.map((name) => (
                <CameraTile key={name} name={name} tick={tick} />
              ))}
            </div>
          )}
        </section>

        {/* Events & recordings */}
        <section className="mt-6">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-zinc-400">
            <ListVideo className="h-4 w-4" aria-hidden /> {t('media.eventsHeading')}
          </h2>
          <EventsList cameras={cameras} />
        </section>
      </div>
    </div>
  );
}
