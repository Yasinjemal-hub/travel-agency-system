import type { ReactNode } from 'react';

export interface Crumb {
  label: string;
  to?: string;
}

/**
 * Page title, optional subtitle and the page's action area. No breadcrumb trail is shown: the browser's address bar
 * already gives the location. `crumbs` is still accepted so existing pages need no change, but it is not rendered.
 */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; crumbs?: Crumb[]; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl break-words md:truncate font-semibold tracking-tight text-navy">{title}</h1>
        {subtitle && <p className="mt-1 text-base text-muted-foreground">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
