import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { cx } from '../../lib/format';
import { useT } from '../../lib/i18n';
import type { AppDef } from './appRegistry';
import { useWindows } from './windowManager';

// Icon grid geometry (px). Cells are laid out top-to-bottom, then wrap into the
// next column so the set never runs off the bottom of the screen.
const CELL_W = 88;
const CELL_H = 96;
const ORIGIN = 16;
const DRAG_THRESHOLD = 5; // px of movement before a press becomes a drag (vs a click)

interface Pos {
  x: number;
  y: number;
}
type PosMap = Record<string, Pos>;

// Server-persisted, per-user preferences. Only the icon layout is used here.
interface Prefs {
  'desktop-icons'?: PosMap;
}

// Placement reasons in integer (col,row) cells — positions are stored in px but
// snapped through the grid so icons land on cells and never overlap.
function gridCaps(w: number, h: number): { maxCol: number; maxRow: number } {
  const cols = Math.max(1, Math.floor((w - ORIGIN * 2) / CELL_W));
  const rows = Math.max(1, Math.floor((h - ORIGIN * 2) / CELL_H));
  return { maxCol: cols - 1, maxRow: rows - 1 };
}

function cellFromPos(p: Pos, maxCol: number, maxRow: number): { col: number; row: number } {
  return {
    col: Math.min(maxCol, Math.max(0, Math.round((p.x - ORIGIN) / CELL_W))),
    row: Math.min(maxRow, Math.max(0, Math.round((p.y - ORIGIN) / CELL_H))),
  };
}

function posFromCell(col: number, row: number): Pos {
  return { x: ORIGIN + col * CELL_W, y: ORIGIN + row * CELL_H };
}

// Nearest free cell to (col,row) by outward ring search, so a drop onto an
// occupied cell nudges to the closest empty slot instead of stacking icons.
function nearestFreeCell(
  col: number,
  row: number,
  occupied: Set<string>,
  maxCol: number,
  maxRow: number,
): { col: number; row: number } {
  const key = (c: number, r: number) => `${c},${r}`;
  if (!occupied.has(key(col, row))) return { col, row };
  for (let radius = 1; radius <= maxCol + maxRow + 2; radius++) {
    for (let dc = -radius; dc <= radius; dc++) {
      for (let dr = -radius; dr <= radius; dr++) {
        if (Math.max(Math.abs(dc), Math.abs(dr)) !== radius) continue;
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c > maxCol || r > maxRow) continue;
        if (!occupied.has(key(c, r))) return { col: c, row: r };
      }
    }
  }
  return { col, row }; // grid full — accept overlap rather than drop the icon
}

// Resolve the full on-screen layout: pin every icon the user has explicitly
// placed (healing any legacy overlaps), then flow the rest into the remaining
// free cells column-major. This is what prevents load-time stacking — auto-flow
// slots are chosen around occupied cells, not by raw array index.
function computeLayout(apps: AppDef[], custom: PosMap, w: number, h: number): PosMap {
  const { maxCol, maxRow } = gridCaps(w, h);
  const rows = maxRow + 1;
  const key = (c: number, r: number) => `${c},${r}`;
  const occupied = new Set<string>();
  const out: PosMap = {};

  for (const app of apps) {
    const p = custom[app.key];
    if (!p) continue;
    const c0 = cellFromPos(p, maxCol, maxRow);
    const c = occupied.has(key(c0.col, c0.row))
      ? nearestFreeCell(c0.col, c0.row, occupied, maxCol, maxRow)
      : c0;
    occupied.add(key(c.col, c.row));
    out[app.key] = posFromCell(c.col, c.row);
  }

  let scan = 0;
  for (const app of apps) {
    if (out[app.key]) continue;
    let col = 0;
    let row = 0;
    do {
      col = Math.floor(scan / rows);
      row = scan % rows;
      scan++;
    } while (occupied.has(key(col, row)));
    occupied.add(key(col, row));
    out[app.key] = posFromCell(col, row);
  }
  return out;
}

// Draggable desktop icons. Icons auto-arrange into as many columns as fit the
// desktop height; a drag repositions one and persists it to localStorage. Only
// user-moved icons are stored — the rest keep flowing responsively.
export function DesktopIcons({ apps }: { apps: AppDef[] }) {
  const { open } = useWindows();
  const { t } = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [positions, setPositions] = useState<PosMap>({});
  // Transient px position of the icon under an active drag; rendered raw on top.
  // Kept separate from `positions` so dragging never reflows the other icons.
  const [dragPos, setDragPos] = useState<{ key: string; x: number; y: number } | null>(null);

  // positionsRef mirrors `positions` synchronously so a drag can compute the
  // full next map (to persist) without waiting for a state flush.
  const positionsRef = useRef<PosMap>({});
  const setPos = (next: PosMap) => {
    positionsRef.current = next;
    setPositions(next);
  };

  // Load saved layout from the server (per-user) and hydrate once.
  const prefsQ = useQuery({
    queryKey: ['prefs'],
    queryFn: () => api.get<Prefs>('/prefs'),
    staleTime: Infinity,
  });
  const hydrated = useRef(false);
  useEffect(() => {
    if (hydrated.current || !prefsQ.data) return;
    hydrated.current = true;
    const saved = prefsQ.data['desktop-icons'];
    if (saved) setPos(saved);
  }, [prefsQ.data]);

  const qc = useQueryClient();
  const saveMut = useMutation({
    mutationFn: (next: PosMap) => api.put('/prefs/desktop-icons', next),
    // ['prefs'] never goes stale on its own, so mirror the save into it — a
    // remount (mobile <-> desktop) must hydrate from the new layout.
    onSuccess: (_res, next) =>
      qc.setQueryData<Prefs>(['prefs'], (old) => ({ ...old, 'desktop-icons': next })),
  });

  // Full non-overlapping layout for every icon (drag is layered on top of this).
  const layout = useMemo(
    () => computeLayout(apps, positions, size.w, size.h),
    [apps, positions, size.w, size.h],
  );

  const drag = useRef<{
    key: string;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    moved: boolean;
  } | null>(null);
  // Set on pointerup after a real drag so the trailing click doesn't open the app.
  const justDragged = useRef(false);

  // Measure the icon layer before paint so the first render already flows into
  // the right number of columns.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, pos: Pos, key: string) => {
    if (e.button !== 0) return; // primary button only
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      key,
      startX: e.clientX,
      startY: e.clientY,
      baseX: pos.x,
      baseY: pos.y,
      moved: false,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.moved = true;
    setDragPos({ key: d.key, x: d.baseX + dx, y: d.baseY + dy });
  };

  const endDrag = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
    setDragPos(null);
    if (!d.moved) return; // a plain click; onClick will open the app
    // A click event follows pointerup but not pointercancel — only arm the
    // click suppressor when one is actually coming, or the next click stalls.
    if (!cancelled) justDragged.current = true;
    const droppedX = d.baseX + (e.clientX - d.startX);
    const droppedY = d.baseY + (e.clientY - d.startY);
    const { maxCol, maxRow } = gridCaps(size.w, size.h);
    // Cells taken by every OTHER icon (from the resolved layout).
    const occupied = new Set<string>();
    for (const a of apps) {
      if (a.key === d.key) continue;
      const lp = layout[a.key];
      if (!lp) continue;
      const c = cellFromPos(lp, maxCol, maxRow);
      occupied.add(`${c.col},${c.row}`);
    }
    const desired = cellFromPos({ x: droppedX, y: droppedY }, maxCol, maxRow);
    const free = nearestFreeCell(desired.col, desired.row, occupied, maxCol, maxRow);
    const next = { ...positionsRef.current, [d.key]: posFromCell(free.col, free.row) };
    setPos(next);
    saveMut.mutate(next); // persist the moved icons server-side (per-user)
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => endDrag(e, false);
  const onPointerCancel = (e: ReactPointerEvent<HTMLButtonElement>) => endDrag(e, true);

  return (
    <div ref={containerRef} className="absolute inset-0">
      {apps.map((app) => {
        const Icon = app.icon;
        const dragging = dragPos?.key === app.key;
        const pos = dragging
          ? { x: dragPos.x, y: dragPos.y }
          : (layout[app.key] ?? { x: ORIGIN, y: ORIGIN });
        return (
          <button
            key={app.key}
            type="button"
            onPointerDown={(e) => onPointerDown(e, pos, app.key)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onClick={() => {
              if (justDragged.current) {
                justDragged.current = false;
                return;
              }
              open(app.key, { ...app.defaultSize });
            }}
            style={{ left: pos.x, top: pos.y, width: CELL_W, zIndex: dragging ? 10 : undefined }}
            className={cx(
              'group absolute flex select-none flex-col items-center gap-1 rounded-lg p-2 text-center transition-colors hover:bg-white/5 focus:outline-none focus-visible:ring-1 focus-visible:ring-orange-500',
              dragging ? 'cursor-grabbing' : 'cursor-grab',
            )}
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-900/80 text-zinc-300 ring-1 ring-zinc-800 transition-colors group-hover:text-orange-400">
              <Icon className="h-6 w-6" aria-hidden />
            </span>
            <span className="w-full truncate text-[11px] font-medium text-zinc-300 drop-shadow">
              {t(`launcher.${app.key}`)}
            </span>
          </button>
        );
      })}
    </div>
  );
}
