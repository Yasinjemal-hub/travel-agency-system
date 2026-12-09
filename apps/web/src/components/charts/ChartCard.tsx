import { useState, type ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { AlertCircle, ChartNoAxesColumn, Inbox, Table2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: boolean;
  emptyMessage?: string;
  className?: string;
  /** The same numbers as a table: a "Table" switch appears beside the title. */
  table?: ReactNode;
  children: ReactNode;
}

export function ChartCard({
  title,
  subtitle,
  action,
  loading,
  error,
  onRetry,
  empty,
  emptyMessage = 'No data available for the selected period.',
  className,
  table,
  children,
}: ChartCardProps) {
  const [asTable, setAsTable] = useState(false);
  const showSwitch = !!table && !loading && !error && !empty;
  return (
    <Card className={cn('flex min-w-0 flex-col border bg-card shadow-card', className)}>
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-3">
        <div className="space-y-1">
          <CardTitle className="text-base font-semibold text-navy">{title}</CardTitle>
          {subtitle && <CardDescription className="text-xs text-muted-foreground">{subtitle}</CardDescription>}
        </div>
        {(action || showSwitch) && (
          <div className="ml-2 flex shrink-0 items-center gap-2">
            {action}
            {showSwitch && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
                aria-pressed={asTable}
                onClick={() => setAsTable((v) => !v)}
              >
                {asTable ? <ChartNoAxesColumn className="size-3.5" aria-hidden /> : <Table2 className="size-3.5" aria-hidden />}
                {asTable ? 'Chart' : 'Table'}
              </Button>
            )}
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-center pt-1">
        {loading ? (
          <div className="flex h-64 w-full flex-col justify-center space-y-3">
            <Skeleton className="h-6 w-1/3" />
            <Skeleton className="h-44 w-full" />
            <div className="flex justify-between">
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-12" />
              <Skeleton className="h-4 w-12" />
            </div>
          </div>
        ) : error ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-center">
            <AlertCircle className="size-8 text-destructive" />
            <p className="text-sm font-medium text-foreground">Failed to load chart data</p>
            {onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry} className="mt-2 text-xs">
                Retry
              </Button>
            )}
          </div>
        ) : empty ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <Inbox className="size-8 stroke-[1.5] text-muted-foreground/60" />
            <p className="text-xs">{emptyMessage}</p>
          </div>
        ) : asTable && table ? (
          <div className="max-h-72 overflow-auto">{table}</div>
        ) : (
          children
        )}
      </CardContent>
    </Card>
  );
}
