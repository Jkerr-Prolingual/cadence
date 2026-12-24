import { accuracyColor } from '../../lib/reportUtils';

const NEUTRAL = '#64748b';
const UNREAD = '#e5e7eb';

// Per-chapter bars for one metric. `values` is in chapter order; a null entry
// means the chapter was not read (rendered as a faint baseline tick so
// "didn't read" never looks like "read and scored low"). The headline number
// is the most recent read chapter (rightmost non-null bar).
export default function SparkBars({ values, width = 76, height = 22, colorByAccuracy = false }) {
  const safe = Array.isArray(values) ? values : [];
  const present = safe.filter(v => v != null);

  if (safe.length === 0 || present.length === 0) {
    return <span className="text-gray-300 text-xs">—</span>;
  }

  const max = Math.max(...present, 1);
  const n = safe.length;
  const gap = 2;
  const barWidth = Math.max(3, (width - (n - 1) * gap) / n);
  const svgWidth = n * barWidth + (n - 1) * gap;

  // Headline = last non-null value (where they are now in reading order)
  let headline = null;
  let headlineIdx = -1;
  for (let i = n - 1; i >= 0; i--) {
    if (safe[i] != null) { headline = safe[i]; headlineIdx = i; break; }
  }

  const headlineColor = colorByAccuracy ? accuracyColor(headline) : '#374151';

  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width={svgWidth} height={height} className="flex-shrink-0" aria-hidden="true">
        {safe.map((v, i) => {
          const x = i * (barWidth + gap);
          if (v == null) {
            // unread chapter — faint baseline tick
            return (
              <rect key={i} x={x} y={height - 2} width={barWidth} height={2} rx={1} fill={UNREAD} />
            );
          }
          const barHeight = Math.max(2, (v / max) * height);
          const base = colorByAccuracy ? accuracyColor(v) : NEUTRAL;
          return (
            <rect
              key={i}
              x={x}
              y={height - barHeight}
              width={barWidth}
              height={barHeight}
              rx={1}
              fill={i === headlineIdx ? base : base + '80'}
            />
          );
        })}
      </svg>
      <span className="text-xs tabular-nums font-medium" style={{ color: headlineColor }}>
        {headline}
      </span>
    </span>
  );
}
