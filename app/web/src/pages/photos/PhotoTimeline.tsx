import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { formatMonth } from '../../lib/format';
import { FolderList, MediaCell, colsForWidth, GAP } from './PhotoGrid';
import type { MediaFolder, MediaItem } from './types';

const HEADER_H = 44; // month separator row height (incl. spacing)

interface PhotoTimelineProps {
  folders: MediaFolder[];
  // Items in the order the lightbox will page through them (newest first). Each
  // item's index here is its absolute lightbox index.
  items: MediaItem[];
  hasThumbnailer: boolean;
  thumbUrl: (path: string) => string;
  onOpenFolder: (path: string) => void;
  onOpenItem: (index: number) => void;
  onDelete: (item: MediaItem) => void;
}

// A flat, virtualization-friendly row model: month separators interleaved with
// rows of `cols` cells. Keeping one flat list (rather than nested per-month
// grids) preserves the single-virtualizer windowing PhotoGrid relies on.
type Row =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'cells'; key: string; cells: { item: MediaItem; index: number }[] };

// Group by calendar month, newest month first. `items` is assumed already sorted
// newest-first, so groups and their contents come out in that order.
function buildRows(items: MediaItem[], cols: number): Row[] {
  const rows: Row[] = [];
  let currentKey = '';
  let pending: { item: MediaItem; index: number }[] = [];

  const flush = () => {
    for (let i = 0; i < pending.length; i += cols) {
      rows.push({ kind: 'cells', key: `${currentKey}:${i}`, cells: pending.slice(i, i + cols) });
    }
    pending = [];
  };

  items.forEach((item, index) => {
    const d = new Date(item.takenAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (key !== currentKey) {
      flush();
      currentKey = key;
      rows.push({ kind: 'header', key, label: formatMonth(item.takenAt) });
    }
    pending.push({ item, index });
  });
  flush();
  return rows;
}

export function PhotoTimeline({
  folders,
  items,
  hasThumbnailer,
  thumbUrl,
  onOpenFolder,
  onOpenItem,
  onDelete,
}: PhotoTimelineProps) {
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
  }, []);

  const cols = colsForWidth(width);
  const cellW = width > 0 ? (width - (cols - 1) * GAP) / cols : 0;
  const rowH = cellW > 0 ? cellW + GAP : 200;

  const rows = useMemo(() => buildRows(items, cols), [items, cols]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i].kind === 'header' ? HEADER_H : rowH),
    overscan: 6,
  });
  // Sizes depend on measured width and the row model — re-measure when they move.
  useEffect(() => {
    virtualizer.measure();
  }, [rowH, cols, rows, virtualizer]);

  const cellProps = { hasThumbnailer, thumbUrl, onOpenItem, onDelete };

  return (
    <div className="flex flex-col gap-4">
      <FolderList folders={folders} onOpenFolder={onOpenFolder} />

      {items.length > 0 && (
        <div ref={scrollRef} className="overflow-auto" style={{ maxHeight: '70vh' }}>
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((vr) => {
              const row = rows[vr.index];
              return (
                <div
                  key={row.key}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: vr.size,
                    transform: `translateY(${vr.start}px)`,
                  }}
                >
                  {row.kind === 'header' ? (
                    <h2 className="flex h-full items-end pb-2 text-sm font-semibold text-zinc-200">
                      {row.label}
                    </h2>
                  ) : (
                    <div
                      className="grid gap-2"
                      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                    >
                      {row.cells.map(({ item, index }) => (
                        <MediaCell key={item.path} item={item} index={index} {...cellProps} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
