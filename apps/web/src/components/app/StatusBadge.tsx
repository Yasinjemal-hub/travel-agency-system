import type { StatusMeta } from '@/lib/workflow';
import { cn } from '@/lib/utils';

/** The status tables in lib/workflow.ts name a tone; this maps each tone to badge colours with AA contrast. */
const TONE: Record<string, string> = {
  blue: 'bg-blue-50 text-blue-700 ring-blue-600/20',
  geekblue: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  cyan: 'bg-cyan-50 text-cyan-800 ring-cyan-600/20',
  gold: 'bg-amber-50 text-amber-800 ring-amber-600/25',
  orange: 'bg-orange-50 text-orange-800 ring-orange-600/25',
  purple: 'bg-purple-50 text-purple-700 ring-purple-600/20',
  green: 'bg-green-50 text-green-700 ring-green-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  magenta: 'bg-pink-50 text-pink-700 ring-pink-600/20',
  default: 'bg-slate-100 text-slate-700 ring-slate-500/20',
};

export const toneClass = (tone: string) => TONE[tone] ?? TONE.default;

export function StatusBadge<S extends string>({ value, table, className, testId }: { value: S; table: Record<S, StatusMeta>; className?: string; testId?: string }) {
  const m = table[value] ?? { label: value, color: 'default' };
  return (
    <span data-testid={testId} className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', toneClass(m.color), className)}>
      {m.label}
    </span>
  );
}
