import { formatDateTime } from '@/lib/format';
import type { TimelineItem } from './types';

export interface TimelineView {
  /** timeline dot colour (a badge tone name) */
  color: 'blue' | 'green' | 'red' | 'gray' | 'orange';
  title: string;
  detail?: string;
  /** True for internal change-history entries (only ever returned to roles allowed to see them). */
  internal?: boolean;
}

const words = (s: string) => s.toLowerCase().replace(/_/g, ' ');
const humanField = (f: string) => f.replace(/([A-Z])/g, ' $1').toLowerCase();
const snippet = (s: unknown, n = 140) => {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const AUDIT_TITLES: Record<string, string> = {
  CREATE: 'Profile created',
  UPDATE: 'Profile updated',
  DEACTIVATE: 'Customer deactivated',
  REACTIVATE: 'Customer reactivated',
  DELETE: 'Customer deleted',
  LINK_CODE_ISSUED: 'Telegram link code issued',
  TELEGRAM_UNLINKED: 'Telegram unlinked',
  MERGE: 'Customer records merged',
};

/** Turns a timeline entry from the API into display text. Unknown types degrade gracefully. */
export function describeTimelineItem(item: TimelineItem): TimelineView {
  const d = item.data;
  switch (item.type) {
    case 'CUSTOMER_CREATED':
      return { color: 'green', title: 'Customer profile created' };
    case 'TELEGRAM_LINKED':
      return { color: 'blue', title: 'Telegram linked', detail: d.username ? `@${d.username}` : undefined };
    case 'INQUIRY':
      return {
        color: 'blue',
        title: `Inquiry ${d.reference} created`,
        detail: [d.origin && d.destination ? `${d.origin} → ${d.destination}` : '', d.status ? words(d.status) : '']
          .filter(Boolean)
          .join(' · '),
      };
    case 'SALE':
      return {
        color: 'green',
        title: `Sale ${d.reference} created`,
        detail: [d.amountDue != null ? `${d.amountDue} ${d.currency ?? ''}`.trim() : '', d.ticketStatus ? words(d.ticketStatus) : '']
          .filter(Boolean)
          .join(' · '),
      };
    case 'SUPPORT_CASE':
      return {
        color: d.priority === 'URGENT' || d.priority === 'HIGH' ? 'red' : 'orange',
        title: `Support case ${d.reference} opened`,
        detail: [snippet(d.subject, 100), d.status ? words(d.status) : ''].filter(Boolean).join(' · '),
      };
    case 'NOTIFICATION':
      // A reminder is stored when the ticket is issued and goes out later: say when, so it does not look lost.
      if (d.status === 'QUEUED' && d.scheduledFor && new Date(d.scheduledFor) > new Date())
        return { color: 'blue', title: `Notification ${d.type ? words(d.type) : ''} (will be sent ${formatDateTime(d.scheduledFor)})`.replace('  ', ' '), detail: snippet(d.body) };
      return {
        color: d.status === 'FAILED' ? 'red' : 'gray',
        title: `Notification ${d.type ? words(d.type) : ''} (${d.status ? words(d.status) : 'unknown'})`.replace('  ', ' '),
        detail: snippet(d.body),
      };
    case 'TELEGRAM_INCOMING':
      return { color: 'blue', title: 'Message received from customer on Telegram', detail: snippet(d.text) };
    case 'AUDIT': {
      const fields: string[] = Array.isArray(d.changedFields) ? d.changedFields : [];
      return {
        color: 'gray',
        internal: true,
        title: AUDIT_TITLES[d.action as string] ?? `Profile change (${words(String(d.action ?? 'unknown'))})`,
        detail: [d.actorName ? `by ${d.actorName}` : '', fields.length ? `fields: ${fields.map(humanField).join(', ')}` : '']
          .filter(Boolean)
          .join(' · '),
      };
    }
    default:
      return { color: 'gray', title: words(String(item.type)) };
  }
}
