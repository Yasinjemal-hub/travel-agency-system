import { NotificationStatus, NotificationType, Prisma, TicketStatus } from '@prisma/client';
import { departureReminderKey, customerMessagesFor } from '../events/customer-messages.rules';
import { EVENT } from '../events/event-types';
import { renderCustomerMessage } from '../notifications/orchestrator/render-customer-message';
import { AgencySettings, SETTING_DEFAULTS } from '../settings/settings.service';
import { dueDepartureReminderHours, parseReminderHours } from './departure-reminder-rules';

/** Interval(s) in force now; empty when reminders are switched off. The environment override wins (operators). */
export function reminderIntervals(cfg: AgencySettings | null): number[] {
  const raw = process.env.DEPARTURE_REMINDER_HOURS?.trim();
  if (raw?.toLowerCase() === 'off') return [];
  if (raw) return parseReminderHours(raw);
  const s = cfg ?? SETTING_DEFAULTS;
  return s.departureRemindersEnabled ? parseReminderHours(s.reminderIntervalsHours.join(',')) : [];
}

/**
 * SAL-07 / SAL-08: makes the stored departure reminders of a sale match its current state, inside the caller's transaction:
 *  - Ticket Issued: one QUEUED message per interval, `scheduledFor` = first departure - interval (an interval whose time has
 *    already passed is sent now, the nearest one only);
 *  - departure moved: the old ones are CANCELLED and new ones exist at the new times;
 *  - any other status: everything still waiting is CANCELLED.
 * The chat is looked up when the message is sent, so a customer who links Telegram after the ticket still gets the reminder.
 */
export async function syncDepartureReminders(tx: Prisma.TransactionClient, saleId: string, cfg: AgencySettings | null, now = new Date()): Promise<void> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    select: { id: true, reference: true, customerId: true, pnr: true, ticketStatus: true, segments: { orderBy: { departAt: 'asc' }, take: 1 } },
  });
  if (!sale) return;
  const first = sale.segments[0];
  const wanted = new Map<string, { hours: number; at: Date }>();
  if (sale.ticketStatus === TicketStatus.TICKET_ISSUED && first && first.departAt > now) {
    const intervals = reminderIntervals(cfg);
    const dueNow = intervals.length ? dueDepartureReminderHours(first.departAt, now, intervals) : null;
    for (const hours of intervals) {
      const at = new Date(first.departAt.getTime() - hours * 3_600_000);
      if (at <= now && hours !== dueNow) continue;
      wanted.set(departureReminderKey(sale.id, hours, first.departAt.getTime()), { hours, at });
    }
  }
  const keys = [...wanted.keys()];

  await tx.notification.updateMany({
    where: { relatedType: 'sales', relatedId: saleId, type: NotificationType.PRE_DEPARTURE_REMINDER, status: { in: [NotificationStatus.QUEUED, NotificationStatus.FAILED] }, NOT: { idempotencyKey: { in: keys } } },
    data: { status: NotificationStatus.CANCELLED, nextAttemptAt: null },
  });
  if (!first || !keys.length) return;
  // Moved back to a time it already had: the cancelled reminder is wanted again.
  await tx.notification.updateMany({
    where: { idempotencyKey: { in: keys }, status: NotificationStatus.CANCELLED },
    data: { status: NotificationStatus.QUEUED, attempts: 0, error: null, failureKind: null },
  });

  for (const [key, { hours, at }] of wanted) {
    const [draft] = customerMessagesFor({
      id: '', dedupeKey: key, aggregateType: 'sales', aggregateId: sale.id, actorId: null, type: EVENT.SALE_DEPARTURE_REMINDER,
      payload: {
        saleId: sale.id, saleReference: sale.reference, customerId: sale.customerId, departAt: first.departAt.toISOString(),
        route: `${first.origin}-${first.destination}`, hoursBefore: hours, airline: first.airline, flightNo: first.flightNo, pnr: sale.pnr,
      },
    });
    const text = await renderCustomerMessage(tx, draft, cfg);
    await tx.notification.createMany({
      data: [{ type: draft.type, customerId: sale.customerId, body: text.body, parseMode: text.parseMode, templateId: text.templateId, scheduledFor: at, relatedType: 'sales', relatedId: sale.id, idempotencyKey: key }],
      skipDuplicates: true,
    });
  }
}
