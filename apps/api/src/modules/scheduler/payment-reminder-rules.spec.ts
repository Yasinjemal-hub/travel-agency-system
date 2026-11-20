import { TicketStatus } from '@prisma/client';
import { addDays, evaluateReminder, MAX_REMINDERS, REMINDER_OFFSETS_DAYS, ReminderInput, withinSendingWindow } from './payment-reminder-rules';

const base: ReminderInput = {
  dueDate: '2026-12-10',
  today: '2026-12-11',
  existingCount: 0,
  lastSentOn: null,
  ticketStatus: TicketStatus.PAYMENT_PENDING,
  outstanding: 5000,
  pending: 0,
};
const eval_ = (over: Partial<ReminderInput>) => evaluateReminder({ ...base, ...over });

describe('payment reminder cadence (approved: day +1, +4, +7 after the due date, max 3)', () => {
  it('uses exactly the approved offsets', () => {
    expect([...REMINDER_OFFSETS_DAYS]).toEqual([1, 4, 7]);
    expect(MAX_REMINDERS).toBe(3);
  });

  it('nothing is sent on the due date itself, or before it', () => {
    expect(eval_({ today: '2026-12-10' })).toEqual({ action: 'wait', reason: 'NOT_DUE_YET' });
    expect(eval_({ today: '2026-12-01' })).toEqual({ action: 'wait', reason: 'NOT_DUE_YET' });
  });

  it('first reminder: 1 day after the due date', () => {
    expect(eval_({ today: '2026-12-11' })).toEqual({ action: 'send', sequence: 1, remindOn: '2026-12-11' });
  });

  it('second reminder: 4 days after; nothing in between', () => {
    const one = { existingCount: 1, lastSentOn: '2026-12-11' };
    expect(eval_({ ...one, today: '2026-12-12' })).toEqual({ action: 'wait', reason: 'NOT_DUE_YET' });
    expect(eval_({ ...one, today: '2026-12-13' })).toEqual({ action: 'wait', reason: 'NOT_DUE_YET' });
    expect(eval_({ ...one, today: '2026-12-14' })).toEqual({ action: 'send', sequence: 2, remindOn: '2026-12-14' });
  });

  it('third reminder: 7 days after', () => {
    const two = { existingCount: 2, lastSentOn: '2026-12-14' };
    expect(eval_({ ...two, today: '2026-12-16' })).toEqual({ action: 'wait', reason: 'NOT_DUE_YET' });
    expect(eval_({ ...two, today: '2026-12-17' })).toEqual({ action: 'send', sequence: 3, remindOn: '2026-12-17' });
  });

  it('never more than 3 reminders per overdue payment, however late', () => {
    expect(eval_({ existingCount: 3, lastSentOn: '2026-12-17', today: '2027-03-01' })).toEqual({ action: 'stop', reason: 'MAX_REACHED' });
  });

  it('walks the whole sequence day by day: exactly 3 reminders on days +1, +4, +7', () => {
    let existing = 0;
    let lastSent: string | null = null;
    const sentOn: string[] = [];
    for (let d = 0; d <= 30; d++) {
      const today = addDays('2026-12-10', d);
      const r = eval_({ today, existingCount: existing, lastSentOn: lastSent });
      if (r.action === 'send') {
        existing = r.sequence;
        lastSent = today;
        sentOn.push(today);
      }
    }
    expect(sentOn).toEqual(['2026-12-11', '2026-12-14', '2026-12-17']);
  });

  it('after downtime the missed reminders are NOT sent in a burst: one per day', () => {
    // The system was down from the due date until day +9: reminder 1 is overdue, 2 and 3 as well.
    let existing = 0;
    let lastSent: string | null = null;
    const sentOn: string[] = [];
    for (const today of ['2026-12-19', '2026-12-19', '2026-12-20', '2026-12-20', '2026-12-21']) {
      const r = eval_({ today, existingCount: existing, lastSentOn: lastSent });
      if (r.action === 'send') {
        existing = r.sequence;
        lastSent = today;
        sentOn.push(`${r.sequence}@${today}`);
      }
    }
    expect(sentOn).toEqual(['1@2026-12-19', '2@2026-12-20', '3@2026-12-21']);
  });

  it('two runs on the same day never produce two reminders', () => {
    expect(eval_({ existingCount: 1, lastSentOn: '2026-12-14', today: '2026-12-14' })).toEqual({ action: 'wait', reason: 'ALREADY_REMINDED_TODAY' });
  });
});

describe('payment reminders stop (or wait) in the approved situations', () => {
  it('no due date -> never', () => {
    expect(eval_({ dueDate: null })).toEqual({ action: 'stop', reason: 'NO_DUE_DATE' });
  });

  it('settled (nothing outstanding) -> stop, including over-payment', () => {
    expect(eval_({ outstanding: 0 })).toEqual({ action: 'stop', reason: 'SETTLED' });
    expect(eval_({ outstanding: -10 })).toEqual({ action: 'stop', reason: 'SETTLED' });
  });

  it.each([TicketStatus.CANCELLED, TicketStatus.REFUNDED])('a %s sale never gets a reminder', (ticketStatus) => {
    expect(eval_({ ticketStatus })).toEqual({ action: 'stop', reason: 'CLOSED_SALE' });
  });

  it.each([TicketStatus.RESERVED, TicketStatus.PAYMENT_PENDING, TicketStatus.PAID, TicketStatus.TICKET_ISSUED])('a %s sale with money owed is eligible', (ticketStatus) => {
    expect(eval_({ ticketStatus }).action).toBe('send');
  });

  it('a payment recorded but not yet confirmed holds the reminder back (the customer already paid)', () => {
    expect(eval_({ pending: 2000 })).toEqual({ action: 'wait', reason: 'PAYMENT_AWAITING_CONFIRMATION' });
  });

  it('the decision order: closed beats settled beats max beats timing', () => {
    expect(eval_({ ticketStatus: TicketStatus.CANCELLED, outstanding: 0 })).toMatchObject({ reason: 'CLOSED_SALE' });
    expect(eval_({ outstanding: 0, existingCount: 3 })).toMatchObject({ reason: 'SETTLED' });
  });
});

describe('date helpers', () => {
  it('addDays crosses month and year boundaries and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-11-28', 4)).toBe('2026-12-02');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-12-10', 0)).toBe('2026-12-10');
  });

  it('the cadence works across a year boundary', () => {
    expect(addDays('2026-12-28', 1)).toBe('2026-12-29');
    expect(addDays('2026-12-28', 4)).toBe('2027-01-01');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
  });

  it('sending window is daytime in Africa/Addis_Ababa (UTC+3): 08:00-19:00', () => {
    expect(withinSendingWindow(new Date('2026-12-11T04:59:59Z'))).toBe(false); // 07:59 EAT
    expect(withinSendingWindow(new Date('2026-12-11T05:00:00Z'))).toBe(true); // 08:00 EAT
    expect(withinSendingWindow(new Date('2026-12-11T15:59:59Z'))).toBe(true); // 18:59 EAT
    expect(withinSendingWindow(new Date('2026-12-11T16:00:00Z'))).toBe(false); // 19:00 EAT
    expect(withinSendingWindow(new Date('2026-12-11T21:30:00Z'))).toBe(false); // 00:30 EAT (night)
  });
});
