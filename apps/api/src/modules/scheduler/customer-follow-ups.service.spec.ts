import { customerEmailsFor, UNANSWERED_FOLLOW_UP_MESSAGE } from '../events/customer-emails.rules';
import { EVENT, StoredEvent } from '../events/event-types';
import { renderEmail } from '../integrations/email/email-templates';
import { CUSTOMER_FOLLOW_UP_AFTER_MS, CUSTOMER_FOLLOW_UP_WINDOW_MS, CustomerFollowUpsService, customerFollowUpKey } from './customer-follow-ups.service';

describe('CustomerFollowUpsService (inquiry follow-up e-mail, 24 h)', () => {
  const now = new Date('2026-11-23T10:00:00Z');
  const row = { id: 'i1', reference: 'INQ-2026-00001', customerId: 'c1', origin: 'ADD', destination: 'DXB', assignedTo: null, createdBy: 'u1' };
  const mk = (rows: unknown[] = [row], existing = 0) => {
    const prisma: any = {
      inquiry: { findMany: jest.fn().mockResolvedValue(rows) },
      domainEvent: { count: jest.fn().mockResolvedValue(existing), createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    return { prisma, svc: new CustomerFollowUpsService(prisma) };
  };
  afterEach(() => delete process.env.CUSTOMER_FOLLOW_UP_EMAIL);

  it('selects inquiries 24-72 h old, with no response, no sale, still awaiting a response', async () => {
    const { prisma, svc } = mk();
    await svc.runDue(now);
    const { where } = prisma.inquiry.findMany.mock.calls[0][0];
    expect(where.createdAt.lte).toEqual(new Date(now.getTime() - CUSTOMER_FOLLOW_UP_AFTER_MS));
    expect(where.createdAt.gt).toEqual(new Date(now.getTime() - CUSTOMER_FOLLOW_UP_WINDOW_MS));
    expect(CUSTOMER_FOLLOW_UP_AFTER_MS).toBe(24 * 3_600_000);
    expect(where.respondedAt).toBeNull();
    expect(where.sale).toEqual({ is: null });
    expect(where.status.in.sort()).toEqual(['ASSIGNED', 'IN_PROGRESS', 'NEW', 'PRICE_CONFIRMED']);
  });

  it('records one event with a time-free key (one follow-up per inquiry, ever)', async () => {
    const { prisma, svc } = mk();
    expect(await svc.runDue(now)).toEqual({ checked: 1, scheduled: 1 });
    const data = prisma.domainEvent.createMany.mock.calls[0][0].data[0];
    expect(data).toMatchObject({ type: EVENT.INQUIRY_CUSTOMER_FOLLOW_UP, dedupeKey: 'inquiry.customer_follow_up:i1', aggregateId: 'i1', actorId: null });
    expect(customerFollowUpKey('i1')).toBe('inquiry.customer_follow_up:i1');
  });

  it('skips an inquiry that already had its follow-up', async () => {
    const { prisma, svc } = mk([row], 1);
    expect(await svc.runDue(now)).toEqual({ checked: 1, scheduled: 0 });
    expect(prisma.domainEvent.createMany).not.toHaveBeenCalled();
  });

  it('one failing row does not stop the others', async () => {
    const { prisma, svc } = mk([row, { ...row, id: 'i2' }]);
    prisma.domainEvent.createMany.mockRejectedValueOnce(new Error('db hiccup'));
    expect(await svc.runDue(now)).toEqual({ checked: 2, scheduled: 1 });
  });

  it('CUSTOMER_FOLLOW_UP_EMAIL=off disables it', async () => {
    process.env.CUSTOMER_FOLLOW_UP_EMAIL = 'off';
    const { prisma, svc } = mk();
    expect(await svc.runDue(now)).toEqual({ checked: 0, scheduled: 0 });
    expect(prisma.inquiry.findMany).not.toHaveBeenCalled();
  });

  it('the event becomes the inquiry_follow_up e-mail with an "unanswered" message and its own idempotency key', () => {
    const event: StoredEvent = { id: 'e1', type: EVENT.INQUIRY_CUSTOMER_FOLLOW_UP, dedupeKey: customerFollowUpKey('i1'), aggregateType: 'inquiries', aggregateId: 'i1', actorId: null, payload: { inquiryId: 'i1', reference: row.reference, customerId: 'c1', origin: 'ADD', destination: 'DXB', assignedTo: null, createdBy: 'u1' } };
    const [draft] = customerEmailsFor(event);
    expect(draft).toMatchObject({ customerId: 'c1', type: 'INQUIRY_FOLLOW_UP', template: 'inquiry_follow_up', idempotencyKey: 'email:inquiry.customer_follow_up:i1', relatedType: 'inquiries', relatedId: 'i1' });
    expect(draft.data).toEqual({ reference: 'INQ-2026-00001', message: UNANSWERED_FOLLOW_UP_MESSAGE });
    const mail = renderEmail('inquiry_follow_up', { ...(draft.data as any), name: 'Abebe' });
    expect(mail.subject).toContain('INQ-2026-00001');
    expect(mail.text).toContain('still working on it');
    expect(mail.text).not.toContain('options we shared');
  });
});
