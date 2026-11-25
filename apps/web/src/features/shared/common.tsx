import { Empty, Select, Tag, Timeline, Tooltip } from 'antd';
import { formatDateTime } from '../../lib/format';
import type { Role } from '../../lib/permissions';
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

/** Moved to lib/errors.ts (re-exported here until the old screens are gone). */
export { errorText } from '../../lib/errors';

// Staff and history data helpers moved to records.tsx (antd-free); re-exported here for the screens not yet migrated.
import { roleLabel, useStaff } from './records';
export { roleLabel, useStaff, type HistoryEntry, type StaffMember } from './records';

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

import { actionLabel, fieldLabel, type HistoryEntry } from './records';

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
              {actionLabel(e.action)}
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
