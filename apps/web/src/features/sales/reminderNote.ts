import { formatDateTime } from '@/lib/format';

export interface ReminderRow {
  status: string;
  scheduledFor: string | null;
}

/** What to tell staff about the departure reminder right after the tickets are issued. */
export function reminderNote(rows: ReminderRow[], now = new Date()): string {
  const waiting = rows.filter((r) => r.status === 'QUEUED').map((r) => r.scheduledFor);
  if (!rows.length) return 'No departure reminder is set: the flight has left, or reminders are switched off in Settings.';
  if (!waiting.length) return rows.some((r) => r.status === 'SENT') ? 'The departure reminder has been sent.' : 'See Departure reminders on this page for the reminder’s status.';
  const next = waiting.map((t) => (t ? new Date(t) : now)).sort((a, b) => a.getTime() - b.getTime())[0];
  return next <= now ? 'The departure reminder is being sent now.' : `The departure reminder will be sent ${formatDateTime(next.toISOString())}.`;
}
