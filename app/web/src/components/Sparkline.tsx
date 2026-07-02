import { cx } from '../lib/format';

// Tiny inline trend line. Values are normalised against their own max (with a
// floor of 1 so an all-zero series renders flat at the bottom). Colour comes
// from the parent via `currentColor`.
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) {
    return <div className={cx('h-10', className)} />;
  }
  const max = Math.max(...values, 1);
  const w = 100;
  const h = 32;
  const step = w / (values.length - 1);
  const points = values
    .map((v, i) => `${(i * step).toFixed(2)},${(h - (v / max) * h).toFixed(2)}`)
    .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cx('h-10 w-full', className)}>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
      />
    </svg>
  );
}
