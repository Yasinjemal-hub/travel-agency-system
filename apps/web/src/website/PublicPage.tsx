import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { YasinLogo } from '@/components/brand/YasinLogo';
import { apiFetch } from '@/lib/api';
import type { Agency } from './publicInquiry';

export const useAgency = () => useQuery({ queryKey: ['public', 'agency'], queryFn: ({ signal }) => apiFetch<Agency>('/public/agency', { signal }), staleTime: 5 * 60_000 });

/** Frame of the pages anyone can open (CR-001): logo, the agency's phone number, and the content. */
export default function PublicPage({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  const phone = useAgency().data?.phone;
  return (
    <div className="min-h-svh bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <Link to="/request" aria-label="Ask for a flight price">
            <YasinLogo variant="color" size="md" subtitle="slogan" />
          </Link>
          {phone && (
            <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="flex items-center gap-2 text-sm font-medium text-primary hover:underline">
              <Phone className="size-4" aria-hidden /> {phone}
            </a>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-semibold text-navy sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-muted-foreground">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </main>
    </div>
  );
}
