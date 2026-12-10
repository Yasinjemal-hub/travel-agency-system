import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** A titled group of form fields: two columns from 1024 px, one column below. */
export function FormSection({ title, description, children, columns = 2 }: { title: string; description?: ReactNode; children: ReactNode; columns?: 1 | 2 | 3 }) {
  return (
    <section className="grid gap-4 border-b py-6 first:pt-0 last:border-b-0 lg:grid-cols-[220px_1fr] lg:gap-8">
      <div>
        <h2 className="text-lg font-semibold text-navy">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className={cn('grid min-w-0 gap-4 [&>*]:min-w-0', columns === 2 && 'lg:grid-cols-2', columns === 3 && 'lg:grid-cols-3')}>{children}</div>
    </section>
  );
}

/** Form actions row: Cancel / Reset on the left of the primary action, right-aligned, stacked on phones. */
export function FormActions({ children }: { children: ReactNode }) {
  return <div className="flex flex-col-reverse gap-2 pt-6 sm:flex-row sm:justify-end">{children}</div>;
}

/** Submits once: disabled with a spinner while the request is pending (no double submits). */
export function SubmitButton({ pending, children, className, variant }: { pending: boolean; children: ReactNode; className?: string; variant?: 'default' | 'destructive' }) {
  return (
    <Button type="submit" disabled={pending} aria-busy={pending || undefined} className={className} variant={variant}>
      {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}
