import { useQuery } from '@tanstack/react-query';
import { Empty, Select, Tag, Timeline, Tooltip } from 'antd';
import { useAuth } from '../../auth/AuthProvider';
import { ApiError, apiFetch } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { can, type Role } from '../../lib/permissions';
import type { StatusMeta } from '../../lib/workflow';

/** A coloured status tag from a status table (INQUIRY_STATUS, TICKET_STATUS, ...). */
export function StatusTag<S extends string>({ value, table }: { value: S; table: Record<S, StatusMeta> }) {
  const m = table[value] ?? { label: value, color: 'default' };
  return (
    <Tag color={m.color} style={{ borderRadius: 999, marginInlineEnd: 0 }}>
      {m.label}
    </Tag>
  );
}

/** The API's message for a failed request, or a fallback. */
export const errorText = (e: unknown, fallback = 'Something went wrong. Please try again.') =>
  e instanceof ApiError ? e.message : fallback;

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

export function StaffPicker({
  roles,
  value,
  onChange,
  placeholder = 'Choose a staff member',
  allowClear = true,
}: {
  roles: readonly Role[];
  value?: string | null;
  onChange?: (id: string | undefined) => void;
  placeholder?: string;
  allowClear?: boolean;
}) {
  const { staff, isLoading } = useStaff(roles);
  return (
    <Select
      showSearch
      allowClear={allowClear}
      style={{ width: '100%' }}
      placeholder={placeholder}
      loading={isLoading}
      value={value ?? undefined}
      onChange={(v) => onChange?.(v)}
      optionFilterProp="label"
      options={staff.map((s) => ({ value: s.id, label: `${s.name} · ${roleLabel(s.role)}` }))}
      notFoundContent={isLoading ? 'Loading…' : 'No active staff in these roles'}
    />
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
const fieldLabel = (f: string) => FIELD_LABEL[f] ?? f.replace(/([A-Z])/g, ' $1').toLowerCase();

/** The audit trail of a record, newest first. Values are not shown: only who did what, and which fields changed. */
export function HistoryTimeline({ entries, loading }: { entries?: HistoryEntry[]; loading?: boolean }) {
  if (loading) return <div style={{ color: '#64748b' }}>Loading history…</div>;
  if (!entries?.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No history yet" />;
  const sorted = [...entries].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Timeline
      items={sorted.map((e) => ({
        key: e.id,
        children: (
          <div>
            <div style={{ fontWeight: 500 }}>
              {ACTION_LABEL[e.action] ?? e.action.charAt(0) + e.action.slice(1).toLowerCase().replace(/_/g, ' ')}
              {e.action !== 'CREATE' && e.changes.length > 0 && (
                <span style={{ fontWeight: 400, color: '#475569' }}> · {e.changes.map(fieldLabel).join(', ')}</span>
              )}
            </div>
            <div style={{ color: '#64748b', fontSize: 13 }}>
              {e.user?.name ?? 'System'} · {formatDateTime(e.at)}
            </div>
          </div>
        ),
      }))}
    />
  );
}

/** A disabled button's reason, as a tooltip that still shows on hover. */
export function Why({ reason, children }: { reason?: string; children: React.ReactElement }) {
  if (!reason) return children;
  return (
    <Tooltip title={reason}>
      <span style={{ display: 'inline-block' }}>{children}</span>
    </Tooltip>
  );
}
