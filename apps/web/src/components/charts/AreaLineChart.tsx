import { useId, useState, useRef, useEffect } from 'react';

export interface AreaLineDataPoint {
  label: string; // e.g. "Jan", "2026-01"
  value: number;
  formattedValue?: string;
  secondaryValue?: number;
  secondaryFormatted?: string;
}

export interface AreaLineChartProps {
  data: AreaLineDataPoint[];
  height?: number;
  color?: string; // primary line stroke (default: #1769AA)
  secondaryColor?: string;
  valuePrefix?: string;
  valueSuffix?: string;
  yAxisFormatter?: (val: number) => string;
  /** Names the value in the tooltip, e.g. "Sales" or "Revenue". */
  seriesLabel?: string;
  /** Read out for the whole chart; the table view carries the numbers. */
  ariaLabel?: string;
}

export function AreaLineChart({
  data,
  height = 240,
  color = '#1769AA',
  secondaryColor = '#38BDF8',
  valuePrefix = '',
  valueSuffix = '',
  yAxisFormatter,
  seriesLabel = 'Value',
  ariaLabel,
}: AreaLineChartProps) {
  const gradientId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(500);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setWidth(Math.max(200, entry.contentRect.width)); // a chart card on a 320 px screen is about 240 px wide inside
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  if (!data || data.length === 0) {
    return <div className="flex h-[240px] items-center justify-center text-xs text-muted-foreground">No data points</div>;
  }

  const padding = { top: 16, right: 16, bottom: 30, left: 48 };
  const chartWidth = Math.max(100, width - padding.left - padding.right);
  const chartHeight = Math.max(50, height - padding.top - padding.bottom);

  const values = data.map((d) => d.value);
  const secondaryValues = data.map((d) => d.secondaryValue ?? 0);
  const hasSecondary = data.some((d) => d.secondaryValue !== undefined);
  const maxVal = niceMax(Math.max(...values, ...(hasSecondary ? secondaryValues : [0]), 1));
  const minVal = 0;

  const getY = (val: number) => {
    const ratio = (val - minVal) / (maxVal - minVal);
    return padding.top + chartHeight - ratio * chartHeight;
  };

  const getX = (idx: number) => {
    if (data.length <= 1) return padding.left + chartWidth / 2;
    return padding.left + (idx / (data.length - 1)) * chartWidth;
  };

  // Build path strings
  const points = data.map((d, i) => `${getX(i)},${getY(d.value)}`);
  const linePath = points.length === 1 ? `M ${getX(0) - 10},${getY(data[0].value)} L ${getX(0) + 10},${getY(data[0].value)}` : `M ${points.join(' L ')}`;
  const areaPath =
    points.length === 1
      ? ''
      : `${linePath} L ${getX(data.length - 1)},${padding.top + chartHeight} L ${getX(0)},${padding.top + chartHeight} Z`;

  const secondaryPoints = hasSecondary ? data.map((d, i) => `${getX(i)},${getY(d.secondaryValue ?? 0)}`) : [];
  const secondaryLinePath = secondaryPoints.length > 0 ? `M ${secondaryPoints.join(' L ')}` : '';

  // Y-axis ticks (4 ticks)
  const yTicks = [0, maxVal * 0.25, maxVal * 0.5, maxVal * 0.75, maxVal];

  const activePoint = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < data.length ? data[hoverIdx] : null;

  return (
    <>
    <div
      ref={containerRef}
      className="relative w-full rounded-lg select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onMouseLeave={() => setHoverIdx(null)}
      tabIndex={0}
      role="img"
      aria-label={ariaLabel ?? `${seriesLabel} chart, ${data.length} points. Use the arrow keys to read each point.`}
      onBlur={() => setHoverIdx(null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') setHoverIdx((i) => Math.min(data.length - 1, (i ?? -1) + 1));
        else if (e.key === 'ArrowLeft') setHoverIdx((i) => Math.max(0, (i ?? data.length) - 1));
        else if (e.key === 'Escape') setHoverIdx(null);
        else return;
        e.preventDefault();
      }}
    >
      <svg width={width} height={height} className="overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines */}
        {yTicks.map((tick, i) => {
          const y = getY(tick);
          return (
            <g key={i}>
              <line x1={padding.left} y1={y} x2={padding.left + chartWidth} y2={y} stroke={i === 0 ? '#CBD5E1' : '#EEF2F7'} />
              <text x={padding.left - 8} y={y + 3.5} textAnchor="end" className="fill-muted-foreground text-[10px]">
                {yAxisFormatter ? yAxisFormatter(tick) : `${valuePrefix}${tick >= 1000 ? `${(tick / 1000).toFixed(0)}k` : tick.toFixed(0)}${valueSuffix}`}
              </text>
            </g>
          );
        })}

        {/* Area fill */}
        {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}

        {/* Secondary line if present */}
        {secondaryLinePath && (
          <path d={secondaryLinePath} fill="none" stroke={secondaryColor} strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" />
        )}

        {/* Main Line */}
        <path d={linePath} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

        {/* X-axis labels */}
        {data.map((d, i) => {
          // Show fewer ticks on small screens
          const step = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(chartWidth / 72))));
          const last = data.length - 1;
          if (i % step !== 0 && i !== last) return null;
          if (i !== last && i + step > last && (last - i) * (chartWidth / Math.max(1, last)) < 56) return null; // keep the last label clear
          const anchor = data.length > 1 && i === 0 ? 'start' : data.length > 1 && i === last ? 'end' : 'middle';
          return (
            <text
              key={i}
              x={getX(i)}
              y={padding.top + chartHeight + 18}
              textAnchor={anchor}
              className="fill-muted-foreground text-[10px] font-medium"
            >
              {d.label}
            </text>
          );
        })}

        {/* Data points & hover interactive hit areas */}
        {data.map((d, i) => {
          const x = getX(i);
          const y = getY(d.value);
          const isHovered = hoverIdx === i;
          return (
            <g key={i}>
              {/* Invisible wide hit area */}
              <rect
                x={x - chartWidth / Math.max(1, data.length) / 2}
                y={padding.top}
                width={chartWidth / Math.max(1, data.length)}
                height={chartHeight}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoverIdx(i)}
              />
              {/* Point circle */}
              {isHovered && (
                <>
                  <line x1={x} y1={padding.top} x2={x} y2={padding.top + chartHeight} stroke="#94A3B8" strokeWidth="1" />
                  <circle cx={x} cy={y} r="5" fill={color} stroke="#FFFFFF" strokeWidth="2" />
                  {hasSecondary && (
                    <circle cx={x} cy={getY(d.secondaryValue ?? 0)} r="4" fill="#FFFFFF" stroke={secondaryColor} strokeWidth="2" />
                  )}
                </>
              )}
            </g>
          );
        })}
      </svg>

      {/* Floating Tooltip */}
      {activePoint && hoverIdx !== null && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-popover/95 px-3 py-2 text-xs whitespace-nowrap shadow-lg backdrop-blur-sm"
          style={{
            left: `${Math.min(width - 70, Math.max(70, getX(hoverIdx)))}px`,
            top: `${Math.max(10, getY(activePoint.value) - 10)}px`,
          }}
        >
          <p className="font-semibold text-foreground">{activePoint.label}</p>
          <div className="mt-1 flex items-center gap-2">
            <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
            <span className="text-muted-foreground">{seriesLabel}:</span>
            <span className="font-semibold text-foreground">
              {activePoint.formattedValue ?? `${valuePrefix}${activePoint.value.toLocaleString()}${valueSuffix}`}
            </span>
          </div>
          {hasSecondary && activePoint.secondaryValue !== undefined && (
            <div className="mt-0.5 flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ backgroundColor: secondaryColor }} />
              <span className="text-muted-foreground">Target:</span>
              <span className="font-medium text-foreground">
                {activePoint.secondaryFormatted ?? `${valuePrefix}${activePoint.secondaryValue.toLocaleString()}${valueSuffix}`}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
    <span className="sr-only" aria-live="polite">
      {activePoint ? `${activePoint.label}: ${activePoint.formattedValue ?? activePoint.value.toLocaleString()}` : ''}
    </span>
    </>
  );
}

/** Rounds the top of the axis up to 1, 2, 2.5 or 5 times a power of ten, so the gridlines fall on round numbers. */
export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10;
  return step * p;
}
