import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export interface Crumb {
  label: string;
  to?: string;
}

/** Breadcrumbs, title, subtitle and an actions slot. The last crumb is the current page. */
export default function PageHeader({ title, subtitle, crumbs, actions }: { title: string; subtitle?: string; crumbs: Crumb[]; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            return (
              <span key={c.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {c.to && !last ? <Link to={c.to}>{c.label}</Link> : <span aria-current={last ? 'page' : undefined}>{c.label}</span>}
                {!last && <ChevronRight size={14} aria-hidden />}
              </span>
            );
          })}
        </nav>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-sub">{subtitle}</p>}
      </div>
      {actions && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{actions}</div>}
    </header>
  );
}
