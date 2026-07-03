import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Film, HardDrive, Folder, Image as ImageIcon, Trash2 } from 'lucide-react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cx } from '../../lib/format';
import { FILES_ROOT } from '../../lib/paths';
import { useT } from '../../lib/i18n';
import type { MediaFolder, MediaItem } from './types';

// Above this many items the grid is row-windowed inside a bounded scroll box.
// At or below it, render the plain responsive grid exactly as before.
const VIRTUALIZE_THRESHOLD = 80;
export const GAP = 8; // matches gap-2

// Columns per row, matching the Tailwind grid-cols breakpoints used below
// (grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6).
export function colsForWidth(w: number): number {
  if (w >= 1280) return 6;
  if (w >= 1024) return 5;
  if (w >= 768) return 4;
  if (w >= 640) return 3;
  return 2;
}

// Shared folder block — rendered above the grid and the timeline alike.
export function FolderList({
  folders,
  onOpenFolder,
}: {
  folders: MediaFolder[];
  onOpenFolder: (path: string) => void;
}) {
  if (folders.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      {folders.map((f) => (
        <button
          key={f.path}
          onClick={() => onOpenFolder(f.path)}
          className="flex items-center gap-2 rounded-lg bg-zinc-900 px-3 py-2.5 text-left text-sm text-zinc-200 hover:bg-zinc-800 hover:text-accent-400"
          title={f.name}
        >
          <Folder className="h-4 w-4 shrink-0 text-accent-400" aria-hidden />
          <span className="truncate">{f.name}</span>
        </button>
      ))}
    </div>
  );
}

interface MediaCellProps {
  item: MediaItem;
  index: number; // absolute index into the (filtered/ordered) items array
  hasThumbnailer: boolean;
  thumbUrl: (path: string) => string;
  onOpenItem: (index: number) => void;
  onDelete: (item: MediaItem) => void;
}

// Single gallery cell, shared by the grid and timeline so the markup stays
// identical. `index` is the absolute item index (for onOpenItem).
export function MediaCell({ item, index, hasThumbnailer, thumbUrl, onOpenItem, onDelete }: MediaCellProps) {
  const { t } = useT();
  // Videos only get a thumbnail when a server-side thumbnailer exists;
  // otherwise show a film placeholder (an <img> can't render a video).
  const showThumb = item.kind === 'image' || hasThumbnailer;
  return (
    <div className="group relative aspect-square overflow-hidden rounded-lg bg-zinc-900 ring-1 ring-transparent hover:ring-accent-500">
      <button onClick={() => onOpenItem(index)} className="block h-full w-full" title={item.name}>
        {showThumb ? (
          <img
            src={thumbUrl(item.path)}
            alt={item.name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-zinc-600">
            <Film className="h-10 w-10" aria-hidden />
          </span>
        )}
      </button>

      {item.kind === 'video' && (
        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/60 p-1 text-zinc-100">
          <Film className="h-3 w-3" aria-hidden />
        </span>
      )}

      <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/70 to-transparent px-2 pb-1 pt-4 text-[11px] text-zinc-100 opacity-0 transition-opacity group-hover:opacity-100">
        {item.name}
      </span>

      <button
        onClick={() => onDelete(item)}
        className="absolute right-1.5 top-1.5 rounded-md bg-black/60 p-1 text-zinc-200 opacity-0 transition-opacity hover:bg-rose-600 hover:text-white group-hover:opacity-100"
        title={t('common.delete')}
        aria-label={t('media.deleteItemAria', { name: item.name })}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

export function Breadcrumb({ path, onNavigate }: { path: string; onNavigate: (p: string) => void }) {
  const { t } = useT();
  const segments = path.replace(/\/+$/, '').split('/').filter(Boolean);
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm">
      <button
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium text-zinc-300 hover:bg-zinc-800 hover:text-accent-400"
        onClick={() => onNavigate(FILES_ROOT)}
      >
        <HardDrive className="h-4 w-4" aria-hidden /> {t('media.root')}
      </button>
      {segments.map((seg, i) => {
        const target = '/' + segments.slice(0, i + 1).join('/');
        const isLast = i === segments.length - 1;
        return (
          <span key={target} className="flex items-center gap-1">
            <ChevronRight className="h-3.5 w-3.5 text-zinc-600" aria-hidden />
            <button
              className={cx(
                'rounded-md px-2 py-1',
                isLast
                  ? 'font-medium text-zinc-100'
                  : 'text-zinc-400 hover:bg-zinc-800 hover:text-accent-400',
              )}
              onClick={() => onNavigate(target)}
            >
              {seg}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

interface PhotoGridProps {
  folders: MediaFolder[];
  items: MediaItem[];
  hasThumbnailer: boolean;
  thumbUrl: (path: string) => string;
  onOpenFolder: (path: string) => void;
  onOpenItem: (index: number) => void;
  onDelete: (item: MediaItem) => void;
}

export function PhotoGrid({
  folders,
  items,
  hasThumbnailer,
  thumbUrl,
  onOpenFolder,
  onOpenItem,
  onDelete,
}: PhotoGridProps) {
  const { t } = useT();
  const virtualize = items.length > VIRTUALIZE_THRESHOLD;

  // Measure the scroll container's width (before paint) so we can derive the
  // number of columns and the square cell/row height for windowing. When not
  // windowing, scrollRef is null and this stays inert.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [virtualize]);

  const cols = colsForWidth(width);
  const cellW = width > 0 ? (width - (cols - 1) * GAP) / cols : 0;
  const rowH = cellW > 0 ? cellW + GAP : 200;

  const virtualizer = useVirtualizer({
    count: Math.ceil(items.length / cols),
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    overscan: 4,
  });
  // Row height / column count change on resize — re-measure the virtualizer.
  useEffect(() => {
    virtualizer.measure();
  }, [rowH, cols, virtualizer]);

  const cellProps = { hasThumbnailer, thumbUrl, onOpenItem, onDelete };

  return (
    <div className="flex flex-col gap-4">
      <FolderList folders={folders} onOpenFolder={onOpenFolder} />

      {items.length > 0 &&
        (!virtualize ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {items.map((item, i) => (
              <MediaCell key={item.path} item={item} index={i} {...cellProps} />
            ))}
          </div>
        ) : (
          <div ref={scrollRef} className="overflow-auto" style={{ maxHeight: '70vh' }}>
            <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
              {virtualizer.getVirtualItems().map((vr) => {
                const start = vr.index * cols;
                return (
                  <div
                    key={vr.key}
                    className="grid gap-2"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: vr.size,
                      transform: `translateY(${vr.start}px)`,
                      gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                    }}
                  >
                    {items.slice(start, start + cols).map((item, j) => (
                      <MediaCell key={item.path} item={item} index={start + j} {...cellProps} />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

      {folders.length === 0 && items.length === 0 && (
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-zinc-400">
          <ImageIcon className="h-8 w-8 text-zinc-600" aria-hidden />
          <p className="text-sm">{t('media.noPhotos')}</p>
        </div>
      )}
    </div>
  );
}
