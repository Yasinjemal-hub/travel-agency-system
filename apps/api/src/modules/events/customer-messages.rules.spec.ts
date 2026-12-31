import { NotificationType } from '@prisma/client';
import { customerEmailsFor } from './customer-emails.rules';
import { AGENCY_SIGNATURE, customerMessagesFor, reminderKey } from './customer-messages.rules';
import { EVENT, StoredEvent } from './event-types';
import { parseBookingButton } from '../integrations/telegram/booking-buttons';
import { renderEmail } from '../integrations/email/email-templates';

const CUSTOMER = 'c0000000-0000-4000-8000-000000000001';
const ACTOR = 'a0000000-0000-4000-8000-000000000001';

const ev = (type: string, payload: any, actorId: string | null = ACTOR): StoredEvent => ({ id: 'e1', type: type as any, dedupeKey: `${type}:k1`, aggregateType: 'x', aggregateId: 'x1', actorId, payload });

const payment = { paymentId: 'p1', paymentReference: 'PAY-2026-00001', saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, salesAgentId: 'a', receivedBy: 'a', amount: '20000.00', currency: 'ETB', method: 'CASH' };
const overdue = { saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, salesAgentId: 'a', outstanding: '51750.00', currency: 'ETB', dueDate: '2026-12-10', sequence: 2 };
const supportCase = { caseId: 'k1', caseNumber: 'SUP-2026-00001', customerId: CUSTOMER, subject: 'INTERNAL-SUBJECT', priority: 'HIGH', createdBy: 'a', assignedTo: 's' };

describe('which events message the customer (the approved set)', () => {
  it('payment.confirmed -> a payment receipt (not the thank-you) with the amount and references', () => {
    const [m] = customerMessagesFor(ev(EVENT.PAYMENT_CONFIRMED, payment));
    expect(m).toMatchObject({ customerId: CUSTOMER, type: NotificationType.PAYMENT_RECEIPT, relatedType: 'payments', relatedId: 'p1', createdBy: ACTOR });
    expect(m.body).toContain('20000.00 ETB');
    expect(m.body).toContain('SAL-2026-00001');
    expect(m.body).toContain(AGENCY_SIGNATURE);
    expect(m.idempotencyKey).toBe(`customer:${EVENT.PAYMENT_CONFIRMED}:k1`);
  });

  it('sale.tickets_issued -> the TG-05 thank-you, once per sale, with flight facts for the template', () => {
    const issued = { saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, pnr: 'AB12CD', departAt: '2026-12-20T05:00:00.000Z', route: 'ADD-DXB', airline: 'Ethiopian', flightNo: 'ET600', tickets: 2 };
    const [m] = customerMessagesFor(ev(EVENT.SALE_TICKETS_ISSUED, issued));
    expect(m).toMatchObject({ type: NotificationType.THANK_YOU, relatedType: 'sales', relatedId: 's1', idempotencyKey: 'thank-you:s1', createdBy: ACTOR });
    expect(m.body).toContain('tickets for booking SAL-2026-00001');
    expect(m.body).toContain('PNR: AB12CD');
    expect(m.body).toContain('20 Dec 2026 at 08:00'); // Addis Ababa time
    expect(m.templateData).toMatchObject({ pnr: 'AB12CD', route: 'ADD-DXB', flight_no: 'ET600', airline: 'Ethiopian', departure_date: '20 Dec 2026', departure_time: '08:00' });
  });

  it('payment.overdue -> a reminder with the balance and the due date, keyed per sale and sequence', () => {
    const [m] = customerMessagesFor(ev(EVENT.PAYMENT_OVERDUE, overdue, null));
    expect(m).toMatchObject({ type: NotificationType.PAYMENT_REMINDER, relatedType: 'sales', relatedId: 's1', createdBy: null });
    expect(m.body).toContain('51750.00 ETB');
    expect(m.body).toContain('2026-12-10');
    expect(m.idempotencyKey).toBe('payment-reminder:s1:2');
    expect(m.idempotencyKey).toBe(reminderKey('s1', 2));
  });

  it('each reminder number has its own key, so reminder 2 is never mistaken for reminder 1', () => {
    const keys = [1, 2, 3].map((n) => customerMessagesFor(ev(EVENT.PAYMENT_OVERDUE, { ...overdue, sequence: n }, null))[0].idempotencyKey);
    expect(new Set(keys).size).toBe(3);
  });

  it('support_case.resolved -> a resolution notice with the case number only', () => {
    const [m] = customerMessagesFor(ev(EVENT.SUPPORT_CASE_RESOLVED, supportCase));
    expect(m).toMatchObject({ type: NotificationType.SUPPORT_RESPONSE, relatedType: 'support_cases', relatedId: 'k1' });
    expect(m.body).toContain('SUP-2026-00001');
  });

  it('support_case.created -> a confirmation with the case number, sent once per case', () => {
    const [m] = customerMessagesFor(ev(EVENT.SUPPORT_CASE_CREATED, supportCase));
    expect(m).toMatchObject({ customerId: CUSTOMER, type: NotificationType.SUPPORT_CONFIRMATION, relatedType: 'support_cases', relatedId: 'k1' });
    expect(m.body).toContain('SUP-2026-00001');
    expect(m.body).toContain(AGENCY_SIGNATURE);
    expect(m.idempotencyKey).toBe(customerMessagesFor(ev(EVENT.SUPPORT_CASE_CREATED, supportCase))[0].idempotencyKey);
  });

  describe('booking updates: Telegram and e-mail say the same', () => {
    const base = { saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, reason: 'INTERNAL-REASON' };
    const flights = [
      { airline: 'Ethiopian Airlines', flightNo: 'ET600', origin: 'ADD', destination: 'DXB', departAt: '2026-12-20T05:00:00.000Z' },
      { airline: 'Ethiopian Airlines', flightNo: 'ET601', origin: 'DXB', destination: 'ADD', departAt: '2026-12-27T21:30:00.000Z' },
    ];
    it.each([
      [EVENT.SALE_CANCELLED, { ...base, route: 'ADD-DXB' }, ['SAL-2026-00001 (ADD-DXB) has been cancelled']],
      [EVENT.SALE_RESCHEDULED, { ...base, flights }, ['ADD-DXB, Ethiopian Airlines ET600: departs 20 Dec 2026 at 08:00', 'DXB-ADD, Ethiopian Airlines ET601: departs 28 Dec 2026 at 00:30']],
      [EVENT.PAYMENT_REFUNDED, { ...base, paymentId: 'p2', paymentReference: 'PAY-2026-00002', amount: '500.00', currency: 'ETB' }, ['refund of 500.00 ETB for booking SAL-2026-00001', 'PAY-2026-00002']],
    ])('%s', (type, payload, facts) => {
      const [tg] = customerMessagesFor(ev(type, payload));
      const [mail] = customerEmailsFor(ev(type, payload));
      const sent = renderEmail('notice', mail.data as never).text;
      for (const m of [tg, mail]) expect(m).toMatchObject({ customerId: CUSTOMER, type: NotificationType.BOOKING_UPDATE, createdBy: ACTOR });
      for (const fact of facts) {
        expect(tg.body).toContain(fact);
        expect(sent).toContain(fact);
      }
      expect(tg.body + sent).not.toContain('INTERNAL-REASON');
      expect(tg.idempotencyKey).not.toBe(mail.idempotencyKey);
    });
  });

  it('tickets issued: a customer with only an e-mail address gets the same facts', () => {
    const issued = { saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, pnr: 'ABCDEF', departAt: '2026-12-20T05:00:00.000Z', route: 'ADD-DXB', airline: 'Ethiopian', flightNo: 'ET600', tickets: 2 };
    const [mail] = customerEmailsFor(ev(EVENT.SALE_TICKETS_ISSUED, issued));
    expect(mail).toMatchObject({ type: NotificationType.THANK_YOU, idempotencyKey: 'email:thank-you:s1' });
    const { subject, text } = renderEmail('notice', mail.data as never);
    expect(subject).toContain('SAL-2026-00001');
    for (const fact of ['ADD-DXB', '20 Dec 2026 at 08:00', 'PNR: ABCDEF']) expect(text).toContain(fact);
  });

  it('buttons: payment reminders and a resolved case have them, no other message does (staff replies share a type with the resolved notice)', () => {
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const kinds = (type: string, payload: any) => customerMessagesFor(ev(type, payload)).map((m) => m.buttons?.map((b) => parseBookingButton(b.data)?.kind));
    expect(kinds(EVENT.PAYMENT_OVERDUE, { ...overdue, saleId: id })).toEqual([['paid', 'payhelp']]);
    expect(kinds(EVENT.PAYMENT_REMINDER_UPCOMING, { ...overdue, saleId: id })).toEqual([['paid', 'payhelp']]);
    expect(kinds(EVENT.SUPPORT_CASE_RESOLVED, { ...supportCase, caseId: id })).toEqual([['solved', 'unsolved']]);
    expect(kinds(EVENT.PAYMENT_CONFIRMED, payment)).toEqual([undefined]);
    expect(kinds(EVENT.SUPPORT_CASE_CREATED, supportCase)).toEqual([undefined]);
    expect(kinds(EVENT.SUPPORT_CASE_RESPONSE_ADDED, { ...supportCase, response: 'x', commentId: 'c', isCustomerReply: false })).toEqual([undefined]);
    expect(kinds(EVENT.SUPPORT_CASE_STATUS_CHANGED, { ...supportCase, newStatus: 'WAITING_FOR_CUSTOMER' })).toEqual([undefined]);
  });

  it('every other event sends nothing to the customer', () => {
    for (const type of [EVENT.SALE_CREATED, EVENT.PAYMENT_RECORDED, EVENT.SUPPORT_CASE_ASSIGNED, EVENT.CUSTOMER_CREATED, EVENT.INQUIRY_CREATED, EVENT.INQUIRY_ASSIGNED, EVENT.INQUIRY_FOLLOW_UP_DUE, EVENT.CUSTOMER_MESSAGE_FAILED]) {
      expect([type, customerMessagesFor(ev(type, {}))]).toEqual([type, []]);
    }
  });
});

describe('customer message content is safe', () => {
  it('never contains the case subject, descriptions, resolution text or internal data', () => {
    const [m] = customerMessagesFor(ev(EVENT.SUPPORT_CASE_RESOLVED, { ...supportCase, description: 'INTERNAL-DESC', resolution: 'INTERNAL-RES' }));
    expect(m.body).not.toMatch(/INTERNAL/);
  });

  it('the support confirmation never carries the case subject (staff may have written it), on Telegram or by e-mail', () => {
    const [tg] = customerMessagesFor(ev(EVENT.SUPPORT_CASE_CREATED, supportCase));
    expect(tg.body).not.toContain('INTERNAL-SUBJECT');
    const [mail] = customerEmailsFor(ev(EVENT.SUPPORT_CASE_CREATED, supportCase));
    expect(mail.data).toMatchObject({ caseNumber: 'SUP-2026-00001' });
    expect(JSON.stringify(mail.data)).not.toContain('INTERNAL-SUBJECT');
  });

  it('is plain text: a hostile value cannot become markup, because no markup is ever produced', () => {
    const [m] = customerMessagesFor(ev(EVENT.PAYMENT_CONFIRMED, { ...payment, saleReference: '<b>x</b><a href="http://evil">' }));
    expect(m.body).toContain('<b>x</b>'); // kept literally: the message is sent as text, not HTML
    expect(m.body).not.toMatch(/parse_mode|<html/i);
  });

  it('the idempotency key is derived from the event, so reprocessing the event cannot send a second message', () => {
    const a = customerMessagesFor(ev(EVENT.PAYMENT_CONFIRMED, payment))[0].idempotencyKey;
    const b = customerMessagesFor(ev(EVENT.PAYMENT_CONFIRMED, payment))[0].idempotencyKey;
    expect(a).toBe(b);
    const other = customerMessagesFor({ ...ev(EVENT.PAYMENT_CONFIRMED, payment), dedupeKey: 'payment.confirmed:other' })[0].idempotencyKey;
    expect(other).not.toBe(a);
  });
});

describe('a support case that waits for the customer more than once (SUP-04)', () => {
  const waiting = (dedupeKey: string) => ({ ...ev(EVENT.SUPPORT_CASE_STATUS_CHANGED, { caseId: 'c1', caseNumber: 'SUP-1', customerId: 'k1', newStatus: 'WAITING_FOR_CUSTOMER', reason: 'Passport copy' }), dedupeKey });
  it.each([
    ['Telegram', customerMessagesFor],
    ['e-mail', customerEmailsFor],
  ] as const)('%s: each time is a message of its own; the same event processed again is not', (_n, rules) => {
    const key = (e: string) => (rules(waiting(e)) as { idempotencyKey: string }[])[0].idempotencyKey;
    expect(key('support_case.status_changed:c1:first')).not.toBe(key('support_case.status_changed:c1:second'));
    expect(key('support_case.status_changed:c1:first')).toBe(key('support_case.status_changed:c1:first'));
  });
});
