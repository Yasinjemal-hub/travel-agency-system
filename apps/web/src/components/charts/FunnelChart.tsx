export interface FunnelStage {
  label: string;
  count: number;
  percentage?: number;
  color?: string;
  description?: string;
}

export interface FunnelChartProps {
  stages: FunnelStage[];
}

export function FunnelChart({ stages }: FunnelChartProps) {
  if (!stages || stages.length === 0) {
    return <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">No conversion data</div>;
  }

  const baseline = stages[0]?.count || 1;

  const defaultColors = [
    '#1769AA', // Deep blue
    '#2563EB', // Blue
    '#38BDF8', // Sky
    '#16A34A', // Green (Won)
    '#D97706', // Amber
  ];

  return (
    <div className="w-full space-y-3 py-1">
      {stages.map((stage, idx) => {
        const pctOfBaseline = Math.round((stage.count / baseline) * 100);
        const stageColor = stage.color ?? defaultColors[idx % defaultColors.length];
        const prevCount = idx > 0 ? stages[idx - 1].count : null;
        const dropOff = prevCount && prevCount > 0 ? Math.round(((prevCount - stage.count) / prevCount) * 100) : 0;

        return (
          <div key={stage.label} className="group rounded-lg border border-border/60 bg-muted/20 p-2.5 transition-all hover:border-border hover:bg-muted/40">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full" style={{ backgroundColor: stageColor }} />
                <span className="font-semibold text-foreground">{stage.label}</span>
                {stage.description && <span className="text-[11px] text-muted-foreground">({stage.description})</span>}
              </div>
              <div className="flex items-center gap-3">
                {idx > 0 && dropOff > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    ↓ {dropOff}% drop-off
                  </span>
                )}
                <span className="font-bold tabular-nums text-foreground">{stage.count.toLocaleString()}</span>
                <span className="w-10 text-right font-medium tabular-nums text-muted-foreground">{pctOfBaseline}%</span>
              </div>
            </div>

            {/* Funnel Progress Bar */}
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted/60">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(3, pctOfBaseline)}%`,
                  backgroundColor: stageColor,
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
