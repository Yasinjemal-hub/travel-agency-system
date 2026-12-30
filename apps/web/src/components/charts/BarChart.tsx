import { useState, useRef, useEffect } from 'react';
import { niceMax } from './AreaLineChart';

export interface BarChartItem {
  label: string;
  value: number;
  formattedValue?: string;
  color?: string;
  subLabel?: string;
}

export interface BarChartProps {
  data: BarChartItem[];
  height?: number;
  barColor?: string;
  horizontal?: boolean;
  valuePrefix?: string;
  valueSuffix?: string;
  yAxisFormatter?: (val: number) => string;
}

export function BarChart({
  data,
  height = 240,
  barColor = '#1769AA',
  horizontal = false,
  valuePrefix = '',
  valueSuffix = '',
  yAxisFormatter,
}: BarChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        setWidth(Math.max(160, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
    // Re-attach when the chart container appears (it is not rendered while there is no data).
  }, [data?.length, horizontal]);

  if (!data || data.length === 0) {
    return <div className="flex h-[240px] items-center justify-center text-xs text-muted-foreground">No data points</div>;
  }

  const maxVal = horizontal ? Math.max(...data.map((d) => d.value), 1) : niceMax(Math.max(...data.map((d) => d.value), 1));

  if (horizontal) {
    return (
      <div ref={containerRef} className="w-full space-y-2 py-2 select-none">
        {data.map((item, i) => {
          const ratio = Math.max(0, item.value / maxVal);
          const isHovered = hoverIdx === i;
          return (
            <div
              key={i}
              className="space-y-1 rounded-md p-1 transition-colors hover:bg-muted/30"
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="truncate font-medium text-foreground">{item.label}</span>
                <span className="font-semibold tabular-nums text-foreground">
                  {item.formattedValue ?? `${valuePrefix}${item.value.toLocaleString()}${valueSuffix}`}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.max(2, ratio * 100)}%`,
                    backgroundColor: item.color ?? barColor,
                    opacity: hoverIdx === null || isHovered ? 1 : 0.55,
                  }}
                />
              </div>
              {item.subLabel && <div className="text-[10px] text-muted-foreground">{item.subLabel}</div>}
            </div>
          );
        })}
      </div>
    );
  }

  // Vertical Bar Chart
  const padding = { top: 20, right: 16, bottom: 32, left: 48 };
  const chartWidth = Math.max(100, width - padding.left - padding.right);
  const chartHeight = Math.max(50, height - padding.top - padding.bottom);
  const barWidth = Math.min(40, Math.max(12, (chartWidth / data.length) * 0.6));
  const gap = chartWidth / data.length;

  const yTicks = [0, maxVal * 0.25, maxVal * 0.5, maxVal * 0.75, maxVal];

  return (
    <div ref={containerRef} className="relative w-full min-w-0 overflow-hidden select-none" onMouseLeave={() => setHoverIdx(null)}>
      {width > 0 && (
      <svg width={width} height={height} className="overflow-visible">
        {/* Gridlines */}
        {yTicks.map((tick, i) => {
          const y = padding.top + chartHeight - (tick / maxVal) * chartHeight;
          return (
            <g key={i}>
              <line x1={padding.left} y1={y} x2={padding.left + chartWidth} y2={y} stroke={i === 0 ? '#CBD5E1' : '#EEF2F7'} />
              <text x={padding.left - 8} y={y + 3.5} textAnchor="end" className="fill-muted-foreground text-[10px]">
                {yAxisFormatter ? yAxisFormatter(tick) : `${valuePrefix}${tick.toLocaleString()}${valueSuffix}`}
              </text>
            </g>
          );
        })}

        {/* Bars */}
        {data.map((d, i) => {
          const x = padding.left + i * gap + (gap - barWidth) / 2;
          const barH = (d.value / maxVal) * chartHeight;
          const y = padding.top + chartHeight - barH;
          const isHovered = hoverIdx === i;

          return (
            <g key={i} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
              <rect x={x - gap * 0.2} y={padding.top} width={barWidth + gap * 0.4} height={chartHeight} fill="transparent" />
              <path
                d={topRoundedBar(x, y, barWidth, Math.max(2, barH))}
                fill={d.color ?? barColor}
                opacity={hoverIdx === null || isHovered ? 1 : 0.55}
                className="transition-opacity duration-150"
              />
              <text
                x={x + barWidth / 2}
                y={padding.top + chartHeight + 16}
                textAnchor="middle"
                className="fill-muted-foreground text-[10px] font-medium"
              >
                {fitLabel(d.label, gap)}
              </text>
            </g>
          );
        })}
      </svg>
      )}

      {/* Tooltip */}
      {hoverIdx !== null && data[hoverIdx] && (
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs shadow-md"
          style={{
            left: `${padding.left + hoverIdx * gap + gap / 2}px`,
            top: `${Math.max(10, padding.top + chartHeight - (data[hoverIdx].value / maxVal) * chartHeight - 8)}px`,
          }}
        >
          <div className="font-semibold text-foreground">{data[hoverIdx].label}</div>
          <div className="font-medium text-muted-foreground">
            {data[hoverIdx].formattedValue ?? `${valuePrefix}${data[hoverIdx].value.toLocaleString()}${valueSuffix}`}
          </div>
        </div>
      )}
    </div>
  );
}

/** Cut to the width of its own column (about 6 px a letter at this size), so neighbours never overlap; the tooltip has it in full. */
export function fitLabel(label: string, width: number) {
  const max = Math.max(1, Math.floor((width - 4) / 6));
  return label.length <= max ? label : `${label.slice(0, max - 1).trimEnd()}…`;
}

/** A bar standing on the baseline: only its data end (the top) is rounded. */
function topRoundedBar(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}
