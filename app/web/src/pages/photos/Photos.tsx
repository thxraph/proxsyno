import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarRange, ChevronRight, Image as ImageIcon, LayoutGrid } from 'lucide-react';
import { api } from '../../api/client';
import { cx } from '../../lib/format';
import { FILES_ROOT, parentPath } from '../../lib/paths';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ErrorState, LoadingState } from '../../components/states';
import { useT } from '../../lib/i18n';
import { Breadcrumb, PhotoGrid } from './PhotoGrid';
import { PhotoTimeline } from './PhotoTimeline';
import { Lightbox } from './Lightbox';
import type { MediaItem, MediaKind, MediaListing } from './types';

const API = '/api';

const thumbUrl = (p: string) => `${API}/photos/thumb?path=${encodeURIComponent(p)}`;
const rawUrl = (p: string) => `${API}/photos/raw?path=${encodeURIComponent(p)}`;

type Filter = 'all' | 'image' | 'video';
const FILTERS: { key: Filter; labelKey: string }[] = [
  { key: 'all', labelKey: 'media.all' },
  { key: 'image', labelKey: 'media.filterPhotos' },
  { key: 'video', labelKey: 'media.filterVideos' },
];

type View = 'grid' | 'timeline';
const VIEWS: { key: View; labelKey: string; Icon: typeof LayoutGrid }[] = [
  { key: 'grid', labelKey: 'media.viewGrid', Icon: LayoutGrid },
  { key: 'timeline', labelKey: 'media.viewTimeline', Icon: CalendarRange },
];

export function Photos() {
  const { t } = useT();
  const qc = useQueryClient();
  const [path, setPath] = useState(FILES_ROOT);
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<View>('grid');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<MediaItem | null>(null);

  const listQ = useQuery({
    queryKey: ['photos', path],
    queryFn: () => api.get<MediaListing>(`/photos?path=${encodeURIComponent(path)}`),
  });

  // Invalidate the deleted item's own folder (from the mutation variable), not
  // the current `path` state — the user may have navigated away meanwhile.
  const deleteMut = useMutation({
    mutationFn: (target: string) => api.del<void>(`/photos?path=${encodeURIComponent(target)}`),
    onSuccess: (_data, target) =>
      qc.invalidateQueries({ queryKey: ['photos', parentPath(target)] }),
  });

  const items = useMemo(
    () =>
      (listQ.data?.items ?? []).filter((i) => filter === 'all' || i.kind === (filter as MediaKind)),
    [listQ.data, filter],
  );

  // Timeline pages by capture date (newest first); grid keeps the name order.
  // The lightbox indexes into this same array, so its next/prev order matches
  // whatever is on screen.
  const orderedItems = useMemo(
    () => (view === 'timeline' ? [...items].sort((a, b) => b.takenAt - a.takenAt) : items),
    [items, view],
  );

  const navigate = (p: string) => {
    setPath(p);
    setFilter('all');
    setLightboxIndex(null);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
          <ImageIcon className="h-5 w-5 text-accent-400" aria-hidden /> {t('media.photosTitle')}
        </h1>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-zinc-900 p-1">
            {VIEWS.map((v) => (
              <button
                key={v.key}
                onClick={() => setView(v.key)}
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm transition-colors',
                  view === v.key
                    ? 'bg-accent-500 font-medium text-white'
                    : 'text-zinc-400 hover:text-zinc-100',
                )}
                title={t('media.viewTitle', { view: t(v.labelKey) })}
              >
                <v.Icon className="h-4 w-4" aria-hidden /> {t(v.labelKey)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 rounded-lg bg-zinc-900 p-1">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={cx(
                  'rounded-md px-3 py-1 text-sm transition-colors',
                  filter === f.key
                    ? 'bg-accent-500 font-medium text-white'
                    : 'text-zinc-400 hover:text-zinc-100',
                )}
              >
                {t(f.labelKey)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Breadcrumb path={path} onNavigate={navigate} />
        {path !== FILES_ROOT && (
          <button
            className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-accent-400"
            onClick={() => navigate(parentPath(path))}
          >
            <ChevronRight className="h-4 w-4 rotate-180" aria-hidden /> {t('media.upOneLevel')}
          </button>
        )}
      </div>

      {listQ.isLoading ? (
        <LoadingState label={t('media.loadingGallery')} />
      ) : listQ.isError ? (
        <ErrorState error={listQ.error} onRetry={() => listQ.refetch()} />
      ) : view === 'timeline' ? (
        <PhotoTimeline
          folders={listQ.data?.folders ?? []}
          items={orderedItems}
          hasThumbnailer={listQ.data?.hasThumbnailer ?? false}
          thumbUrl={thumbUrl}
          onOpenFolder={navigate}
          onOpenItem={setLightboxIndex}
          onDelete={setToDelete}
        />
      ) : (
        <PhotoGrid
          folders={listQ.data?.folders ?? []}
          items={orderedItems}
          hasThumbnailer={listQ.data?.hasThumbnailer ?? false}
          thumbUrl={thumbUrl}
          onOpenFolder={navigate}
          onOpenItem={setLightboxIndex}
          onDelete={setToDelete}
        />
      )}

      {lightboxIndex !== null && orderedItems[lightboxIndex] && (
        <Lightbox
          items={orderedItems}
          index={lightboxIndex}
          rawUrl={rawUrl}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onDelete={setToDelete}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        title={t('media.deleteMediaTitle')}
        message={
          <>
            {t('media.deleteMediaPre')} <strong>{toDelete?.name}</strong>
            {t('media.deleteMediaPost')}
          </>
        }
        confirmLabel={t('common.delete')}
        busy={deleteMut.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await deleteMut.mutateAsync(toDelete.path);
          setToDelete(null);
          setLightboxIndex(null);
        }}
      />
    </div>
  );
}
