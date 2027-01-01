import { useId, type ReactElement, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { AsyncCombobox } from '@/components/app/AsyncCombobox';
import { EmptyState } from '@/components/app/States';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { apiFetch } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { can, type Role } from '@/lib/permissions';
import { cn } from '@/lib/utils';

// ───────────────────────── Staff ─────────────────────────

export interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  isActive: boolean;
}

/**
 * Active staff in the given roles, for "assign to" pickers. The staff list is only open to administrators and
 * managers (USERS_AUDIT read); for everyone else this returns nothing and the screens offer "assign to me" instead.
 */
export function useStaff(roles: readonly Role[]) {
  const { user } = useAuth();
  const allowed = can(user?.role, 'USERS_AUDIT', 'READ');
  // GET /users has no role / active filter: load every page once (shared by all pickers) and filter here.
  const q = useQuery({
    queryKey: ['staff', 'all'],
    queryFn: async ({ signal }) => {
      const all: StaffMember[] = [];
      for (let page = 1; page <= 20; page++) {
        const r = await apiFetch<{ data: StaffMember[]; total: number }>('/users', { query: { page, pageSize: 100 }, signal });
        all.push(...r.data);
        if (all.length >= r.total || r.data.length === 0) break;
      }
      return all;
    },
    enabled: allowed && roles.length > 0,
    staleTime: 5 * 60_000,
  });
  const staff = (q.data ?? []).filter((s) => s.isActive && roles.includes(s.role)).sort((a, b) => a.name.localeCompare(b.name));
  return { allowed, staff, isLoading: q.isLoading };
}

const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrator',
  MANAGER: 'Manager',
  SALES_AGENT: 'Sales agent',
  SUPPORT_AGENT: 'Support agent',
  FINANCE_OFFICER: 'Finance officer',
};
export const roleLabel = (r: Role) => ROLE_LABEL[r] ?? r;

/** Searchable picker of active staff in the given roles ("Name · Role"). */
export function StaffCombobox({
  roles,
  value,
  onChange,
  placeholder = 'Choose a staff member',
  allowClear = true,
  id,
  invalid,
}: {
  roles: readonly Role[];
  value?: string | null;
  onChange: (id: string | undefined) => void;
  placeholder?: string;
  allowClear?: boolean;
  id?: string;
  invalid?: boolean;
}) {
  const { staff, isLoading } = useStaff(roles);
  return (
    <AsyncCombobox
      id={id}
      invalid={invalid}
      value={value ?? undefined}
      onChange={onChange}
      options={staff.map((s) => ({ value: s.id, label: `${s.name} · ${roleLabel(s.role)}` }))}
      loading={isLoading}
      placeholder={placeholder}
      emptyText="No active staff in these roles"
      allowClear={allowClear}
    />
  );
}

// ───────────────────────── Fields outside react-hook-form ─────────────────────────

/** A labelled control for small dialogs that do not need a form library. */
export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div data-field className={cn('grid gap-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint && !error && <p className="text-sm text-muted-foreground">{hint}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

// ───────────────────────── Disabled-button reason ─────────────────────────

/** A disabled button's reason, as a tooltip that still shows on hover and keyboard focus. */
export function Why({ reason, children }: { reason?: string; children: ReactElement }) {
  if (!reason) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex">
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{reason}</TooltipContent>
    </Tooltip>
  );
}

// ───────────────────────── History ─────────────────────────

export interface HistoryEntry {
  id: string;
  action: string;
  at: string;
  user: { id: string; name: string } | null;
  changes: string[];
}

const ACTION_LABEL: Record<string, string> = {
  CREATE: 'Created',
  UPDATE: 'Updated',
  DELETE: 'Deleted',
  STATUS_CHANGE: 'Status changed',
  PAYMENT_DETAILS_SENT: 'Payment details sent',
  ASSIGN: 'Assigned',
};

const FIELD_LABEL: Record<string, string> = {
  assignedTo: 'assignee',
  nextFollowUpAt: 'follow-up',
  ticketStatus: 'ticket status',
  paymentDueDate: 'payment due date',
  salesAgentId: 'sales agent',
  categoryId: 'category',
  saleId: 'linked sale',
};
export const fieldLabel = (f: string) => FIELD_LABEL[f] ?? f.replace(/([A-Z])/g, ' $1').toLowerCase();
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.charAt(0) + a.slice(1).toLowerCase().replace(/_/g, ' ');

/** The audit trail of a record, newest first. Values are not shown: only who did what, and which fields changed. */
export function HistoryTimeline({ entries, loading }: { entries?: HistoryEntry[]; loading?: boolean }) {
  if (loading)
    return (
      <div aria-busy className="space-y-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  if (!entries?.length) return <EmptyState icon={<History className="size-6" />} title="No history yet" />;
  const sorted = [...entries].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <ol className="relative space-y-5 border-l border-border pl-5">
      {sorted.map((e) => (
        <li key={e.id} className="relative">
          <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full bg-primary ring-4 ring-card" aria-hidden />
          <div className="text-sm font-medium">
            {actionLabel(e.action)}
            {e.action !== 'CREATE' && e.changes.length > 0 && <span className="font-normal text-muted-foreground"> · {e.changes.map(fieldLabel).join(', ')}</span>}
          </div>
          <div className="text-xs text-muted-foreground">
            {e.user?.name ?? 'System'} · {formatDateTime(e.at)}
          </div>
        </li>
      ))}
    </ol>
  );
}
