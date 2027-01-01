import type { ColumnDef } from '@tanstack/react-table';
import { RefreshCw, Send, UserPlus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { DataTable } from '@/components/app/DataTable';
import { FilterBar } from '@/components/app/FilterBar';
import { PageHeader } from '@/components/app/PageHeader';
import { EmptyState } from '@/components/app/States';
import { Button } from '@/components/ui/button';
import Forbidden from '@/layout/Forbidden';
import { formatDateTime } from '@/lib/format';
import { canCustomers } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { TelegramFile } from '../shared/TelegramFile';
import { contactName, contactPrefill, telegramTabPath, useTelegramContacts, type TelegramContact } from './api';

const DEFAULT_PAGE_SIZE = 25;

function Person({ c }: { c: TelegramContact }) {
  return (
    <div className="min-w-0">
      <div className="truncate font-semibold text-navy">{contactName(c)}</div>
      {c.username && (
        <a href={`https://t.me/${encodeURIComponent(c.username)}`} target="_blank" rel="noreferrer" className="text-sm text-primary hover:underline">
          @{c.username}
        </a>
      )}
    </div>
  );
}

const Phone = ({ c }: { c: TelegramContact }) =>
  c.phone ? (
    <a href={`tel:${c.phone}`} className="font-medium text-primary hover:underline">
      {c.phone}
    </a>
  ) : (
    <span className="text-sm text-muted-foreground">Not shared</span>
  );

function Messages({ c }: { c: TelegramContact }) {
  if (!c.messages.length) return <span className="text-sm text-muted-foreground">No message yet</span>;
  const [last, ...older] = c.messages;
  return (
    <div className="max-w-md text-sm">
      <p className="line-clamp-3 whitespace-pre-wrap break-words">{last.text}</p>
      {last.file && <TelegramFile file={last.file} />}
      {(older.length > 0 || last.text.length > 150) && (
        <details className="mt-1">
          <summary className="cursor-pointer text-primary">Show all messages</summary>
          <ul className="mt-2 space-y-2">
            {c.messages.map((m) => (
              <li key={m.id}>
                <div className="text-xs text-muted-foreground">{formatDateTime(m.receivedAt)}</div>
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                {m.file && <TelegramFile file={m.file} />}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const NextStep = ({ c }: { c: TelegramContact }) =>
  c.customer ? (
    <Button asChild size="sm" variant="outline">
      <Link to={telegramTabPath(c.customer.id, c.id)}>Open {c.customer.fullName}</Link>
    </Button>
  ) : (
    <Button asChild size="sm">
      <Link to="/customers/new" state={{ prefill: contactPrefill(c), contactId: c.id }}>
        <UserPlus className="size-4" aria-hidden /> Create customer
      </Link>
    </Button>
  );

/** CR-002: people who found the bot themselves. They leave this list once their phone number (CR-003) or a personal link connects them to a customer. */
export default function TelegramContactsPage() {
  const { user } = useAuth();
  if (!canCustomers(user?.role, 'CREATE')) return <Forbidden message="Your role cannot open Telegram contacts." />;
  return <ContactList />;
}

function ContactList() {
  const [sp, setSp] = useSearchParams();
  const q = sp.get('q') ?? undefined;
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const pageSize = Number(sp.get('pageSize')) || DEFAULT_PAGE_SIZE;
  const { data, isPending, isFetching, isError, error, refetch } = useTelegramContacts({ page, pageSize, q });
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };

  const columns: ColumnDef<TelegramContact>[] = [
    { id: 'person', header: 'Person', cell: ({ row }) => <Person c={row.original} /> },
    { id: 'phone', header: 'Phone', cell: ({ row }) => <Phone c={row.original} /> },
    { id: 'messages', header: 'Messages', cell: ({ row }) => <Messages c={row.original} /> },
    { id: 'lastSeen', header: 'Last active', cell: ({ row }) => <span className="text-sm text-muted-foreground">{formatDateTime(row.original.lastSeenAt)}</span> },
    { id: 'next', header: () => <span className="sr-only">Next step</span>, meta: { align: 'right' }, cell: ({ row }) => <NextStep c={row.original} /> },
  ];

  return (
    <>
      <PageHeader
        title="Telegram contacts"
        subtitle="People who wrote to the bot and are not linked yet. They are linked automatically when they share their phone number. For anybody who stays here, create or open the customer and click Create Telegram link: the bot sends it to them."
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Telegram contacts' }]}
        actions={
          <Button variant="outline" size="icon" aria-label="Refresh Telegram contacts" onClick={() => refetch()}>
            <RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />
          </Button>
        }
      />
      <FilterBar search={{ value: q ?? '', onChange: (v) => set({ q: v || undefined }), placeholder: 'Search by name, username or phone' }} onClear={() => setSp(new URLSearchParams(), { replace: true })} canClear={!!q} />
      <DataTable<TelegramContact>
        label="Telegram contacts"
        columns={columns}
        data={data?.data}
        total={data?.total ?? 0}
        page={data?.page ?? page}
        pageSize={pageSize}
        pageSizes={[25, 50, 100]}
        sorting={[]}
        onChange={(c) =>
          set({
            page: c.page && c.page > 1 ? String(c.page) : undefined,
            ...(c.pageSize !== undefined ? { pageSize: c.pageSize === DEFAULT_PAGE_SIZE ? undefined : String(c.pageSize) } : {}),
          })
        }
        loading={isPending}
        error={isError ? error : undefined}
        onRetry={() => refetch()}
        empty={<EmptyState icon={<Send className="size-6" />} title={q ? 'No contacts match' : 'No new Telegram contacts'} description={q ? 'Try another name, username or phone number.' : 'People appear here when they press Start or write to the bot.'} />}
        mobileCard={(c) => (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <Person c={c} />
              <Phone c={c} />
            </div>
            <Messages c={c} />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">{formatDateTime(c.lastSeenAt)}</span>
              <NextStep c={c} />
            </div>
          </div>
        )}
      />
    </>
  );
}
