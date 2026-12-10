import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One figure from a real endpoint (never invented). `value` undefined renders a dash while loading. */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'primary',
  trend,
}: {
  label: string;
  value?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: 'primary' | 'success' | 'warning' | 'accent' | 'sky';
  /** A comparison shown under the figure, e.g. a change against the previous period. */
  trend?: ReactNode;
}) {
  const tones = {
    primary: 'bg-blue-50 text-primary',
    success: 'bg-green-50 text-success',
    warning: 'bg-amber-50 text-warning',
    accent: 'bg-orange-50 text-cta',
    sky: 'bg-sky-50 text-sky-700',
  } as const;
  return (
    <div role="group" aria-label={label} className="card-lift @container flex items-start justify-between gap-3 rounded-xl border bg-card p-4 shadow-card">
      <div className="min-w-0">
        <div className="text-sm text-muted-foreground">{label}</div>
        <div className="mt-1 text-[clamp(1.05rem,11cqi,1.5rem)] leading-tight font-semibold break-normal tabular-nums text-navy">{value ?? '–'}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
        {trend && <div className="mt-2">{trend}</div>}
      </div>
      {icon && <div className={cn('grid size-10 shrink-0 place-items-center rounded-lg', tones[tone])}>{icon}</div>}
    </div>
  );
}
