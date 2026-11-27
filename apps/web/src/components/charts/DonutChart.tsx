import { useState } from 'react';

export interface DonutSegment {
  label: string;
  value: number;
  formattedValue?: string;
  color: string;
}

export interface DonutChartProps {
  data: DonutSegment[];
  size?: number;
  strokeWidth?: number;
  centerLabel?: string;
  centerValue?: string;
}

export function DonutChart({
  data,
  size = 180,
  strokeWidth = 24,
  centerLabel,
  centerValue,
}: DonutChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const total = data.reduce((acc, d) => acc + d.value, 0);

  if (!data || data.length === 0 || total === 0) {
    return <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">No distribution data</div>;
  }

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  let currentAngle = 0;

  return (
    <div className="flex flex-col items-center justify-center gap-4 sm:flex-row sm:items-center">
      {/* SVG Donut */}
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          {data.map((seg, i) => {
            const ratio = seg.value / total;
            const strokeDashoffset = circumference - ratio * circumference;
            const rotation = currentAngle;
            currentAngle += ratio * 360;
            const isHovered = hoverIdx === i;

            return (
              <circle
                key={i}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={isHovered ? strokeWidth + 4 : strokeWidth}
                strokeDasharray={`${circumference} ${circumference}`}
                strokeDashoffset={strokeDashoffset}
                transform={`rotate(${rotation} ${size / 2} ${size / 2})`}
                className="cursor-pointer transition-all duration-200"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
              />
            );
          })}
        </svg>

        {/* Center content */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-sm font-bold tabular-nums text-foreground">
            {hoverIdx !== null && data[hoverIdx]
              ? data[hoverIdx].formattedValue ?? data[hoverIdx].value.toLocaleString()
              : centerValue ?? total.toLocaleString()}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {hoverIdx !== null && data[hoverIdx] ? data[hoverIdx].label : centerLabel ?? 'Total'}
          </span>
        </div>
      </div>

      {/* Legend */}
      <div className="flex min-w-[130px] flex-col gap-2">
        {data.map((seg, i) => {
          const pct = Math.round((seg.value / total) * 100);
          const isHovered = hoverIdx === i;
          return (
            <div
              key={i}
              className={`flex items-center justify-between gap-3 rounded px-2 py-1 text-xs cursor-pointer transition-colors ${
                isHovered ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted/50'
              }`}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              <div className="flex items-center gap-2 truncate">
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                <span className="truncate">{seg.label}</span>
              </div>
              <span className="shrink-0 font-medium tabular-nums">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
