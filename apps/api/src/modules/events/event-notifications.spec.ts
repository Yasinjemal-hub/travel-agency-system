import { UserNotificationType, UserRole } from '@prisma/client';
import { KNOWN_EVENT_TYPES, notificationsFor } from './event-notifications';
import { EVENT, StoredEvent } from './event-types';
import { connectionStringFor, queueEnabled } from './events.runner';

const ACTOR = 'a0000000-0000-4000-8000-000000000001';
const AGENT = 'a0000000-0000-4000-8000-000000000002';
const SUPPORT = 'a0000000-0000-4000-8000-000000000003';
const CUSTOMER = 'c0000000-0000-4000-8000-000000000001';

const ev = <T extends StoredEvent['type']>(type: T, payload: any, actorId: string | null = ACTOR): StoredEvent => ({
  id: 'e1',
  type,
  dedupeKey: `${type}:k1`,
  aggregateType: 'x',
  aggregateId: 'x1',
  actorId,
  payload,
});

const payment = { paymentId: 'p1', paymentReference: 'PAY-2026-00001', saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, salesAgentId: AGENT, receivedBy: AGENT, amount: '20000.00', currency: 'ETB', method: 'CASH' };
const supportCase = { caseId: 'k1', caseNumber: 'SUP-2026-00001', customerId: CUSTOMER, subject: 'Lost bag', priority: 'HIGH', createdBy: AGENT, assignedTo: null };

describe('event -> notification rules', () => {
  it('has a rule for every event type', () => {
    expect([...KNOWN_EVENT_TYPES].sort()).toEqual(Object.values(EVENT).sort());
  });

  it('only the creation of a support case is typed SUPPORT_CASE_CREATED; replies, status changes, SLA and unassigned alerts are SUPPORT_CASE_UPDATED', () => {
    const owned = { ...supportCase, assignedTo: SUPPORT };
    expect(notificationsFor(ev(EVENT.SUPPORT_CASE_CREATED, supportCase)).map((n) => n.type)).toEqual([UserNotificationType.SUPPORT_CASE_CREATED]);
    const updates = [
      ev(EVENT.SUPPORT_CASE_RESPONSE_ADDED, { ...owned, commentId: 'c1', response: 'hi', authorId: null, isCustomerReply: true }),
      ev(EVENT.SUPPORT_CASE_STATUS_CHANGED, { ...owned, previousStatus: 'OPEN', newStatus: 'IN_PROGRESS' }),
      ev(EVENT.SUPPORT_CASE_SLA_BREACHED, { ...owned, elapsedHours: 30, slaLimitHours: 24, unresponded: true }),
      ev(EVENT.SUPPORT_CASE_UNASSIGNED, { ...supportCase, unassignedMinutes: 90 }),
    ];
    for (const e of updates) {
      const types = notificationsFor(e).map((n) => n.type);
      expect([e.type, types.length > 0 && types.every((t) => t === UserNotificationType.SUPPORT_CASE_UPDATED)]).toEqual([e.type, true]);
    }
  });

  it('an unknown event type throws, so it becomes FAILED instead of vanishing', () => {
    expect(() => notificationsFor(ev('nope.nothing' as any, {}))).toThrow(/No notification rule/);
  });

  it('every notification uses the event key (idempotency), links to the record and names no contact data', () => {
    for (const [type, payload] of [
      [EVENT.SALE_CREATED, { saleId: 's1', saleReference: 'SAL-1', customerId: CUSTOMER, salesAgentId: AGENT, amountDue: '100.00', currency: 'ETB', source: 'direct' }],
      [EVENT.PAYMENT_RECORDED, payment],
      [EVENT.PAYMENT_CONFIRMED, payment],
      [EVENT.SUPPORT_CASE_CREATED, supportCase],
      [EVENT.SUPPORT_CASE_ASSIGNED, { ...supportCase, assignedTo: SUPPORT }],
      [EVENT.SUPPORT_CASE_RESOLVED, supportCase],
    ] as const) {
      const out = notificationsFor(ev(type, payload));
      expect(out.length).toBeGreaterThan(0);
      for (const n of out) {
        expect(n.eventKey).toBe(`${type}:k1`);
        expect(n.relatedType && n.relatedId).toBeTruthy();
        expect(n.customerId).toBe(CUSTOMER); // referenced by id only
        expect(n.title.length).toBeGreaterThan(0);
        expect(n.message.length).toBeGreaterThan(0);
        expect(n.excludeUserIds).toEqual([ACTOR]); // nobody is told about their own action
      }
    }
  });

  it('payment.recorded -> finance officers; payment.confirmed -> the sale agent and the recorder', () => {
    const [rec] = notificationsFor(ev(EVENT.PAYMENT_RECORDED, payment));
    expect(rec).toMatchObject({ type: UserNotificationType.PAYMENT_RECEIVED, roles: [UserRole.FINANCE_OFFICER], relatedType: 'payments', relatedId: 'p1' });
    expect(rec.message).toContain('PAY-2026-00001');
    const [conf] = notificationsFor(ev(EVENT.PAYMENT_CONFIRMED, payment));
    expect(conf).toMatchObject({ type: UserNotificationType.PAYMENT_CONFIRMED, userIds: [AGENT] }); // agent and recorder are the same person: listed once
    const [other] = notificationsFor(ev(EVENT.PAYMENT_CONFIRMED, { ...payment, receivedBy: SUPPORT }));
    expect(other.userIds).toEqual([AGENT, SUPPORT]);
    const [none] = notificationsFor(ev(EVENT.PAYMENT_CONFIRMED, { ...payment, salesAgentId: null, receivedBy: null }));
    expect(none.userIds).toEqual([]); // nobody to tell: publish() then creates nothing
  });

  it('support case created: the owner if chosen, otherwise support agents and managers', () => {
    const [open] = notificationsFor(ev(EVENT.SUPPORT_CASE_CREATED, supportCase));
    expect(open.roles).toEqual([UserRole.SUPPORT_AGENT, UserRole.MANAGER]);
    expect(open.userIds).toBeUndefined();
    const [owned] = notificationsFor(ev(EVENT.SUPPORT_CASE_CREATED, { ...supportCase, assignedTo: SUPPORT }));
    expect(owned.userIds).toEqual([SUPPORT]);
    expect(owned.roles).toBeUndefined();
  });

  it('support case assigned -> the new owner; resolved -> whoever opened it', () => {
    expect(notificationsFor(ev(EVENT.SUPPORT_CASE_ASSIGNED, { ...supportCase, assignedTo: SUPPORT }))[0].userIds).toEqual([SUPPORT]);
    expect(notificationsFor(ev(EVENT.SUPPORT_CASE_RESOLVED, supportCase))[0].userIds).toEqual([AGENT]);
  });

  it('a system event without an actor excludes nobody', () => {
    expect(notificationsFor(ev(EVENT.PAYMENT_CONFIRMED, payment, null))[0].excludeUserIds).toEqual([]);
  });

  it('internal notes and case descriptions never appear in notification text', () => {
    const [n] = notificationsFor(ev(EVENT.SUPPORT_CASE_CREATED, { ...supportCase, description: 'SECRET-DESCRIPTION', resolution: 'SECRET-RESOLUTION' }));
    expect(JSON.stringify(n)).not.toMatch(/SECRET/);
  });
});

describe('queue runner configuration', () => {
  it('strips the Prisma ?schema= option from the connection string', () => {
    expect(connectionStringFor('postgresql://u:p@localhost:5432/db?schema=public')).toBe('postgresql://u:p@localhost:5432/db');
  });

  it('is off under Jest, in test mode, when disabled or without a database', () => {
    expect(queueEnabled({ DATABASE_URL: 'postgresql://x/y' } as any)).toBe(true);
    expect(queueEnabled({ DATABASE_URL: 'postgresql://x/y', QUEUE_ENABLED: 'false' } as any)).toBe(false);
    expect(queueEnabled({ DATABASE_URL: 'postgresql://x/y', NODE_ENV: 'test' } as any)).toBe(false);
    expect(queueEnabled({ DATABASE_URL: 'postgresql://x/y', JEST_WORKER_ID: '1' } as any)).toBe(false);
    expect(queueEnabled({} as any)).toBe(false);
  });
});

describe('rules for the remaining events (customer, inquiry, overdue, delivery failure)', () => {
  const inquiry = { inquiryId: 'i1', reference: 'INQ-2026-00001', customerId: CUSTOMER, origin: 'ADD', destination: 'DXB', assignedTo: AGENT as string | null, createdBy: ACTOR, nextFollowUpAt: '2026-12-12T08:00:00.000Z' };
  const overdue = { saleId: 's1', saleReference: 'SAL-2026-00001', customerId: CUSTOMER, salesAgentId: AGENT, outstanding: '900.00', currency: 'ETB', dueDate: '2026-12-10', sequence: 2 };

  it('customer.created -> managers, never the creator', () => {
    const [n] = notificationsFor(ev(EVENT.CUSTOMER_CREATED, { customerId: CUSTOMER, createdBy: ACTOR }));
    expect(n).toMatchObject({ type: UserNotificationType.NEW_CUSTOMER, roles: [UserRole.MANAGER], excludeUserIds: [ACTOR], relatedType: 'customers', relatedId: CUSTOMER });
  });

  it('inquiry.created -> the owner when assigned, otherwise managers', () => {
    expect(notificationsFor(ev(EVENT.INQUIRY_CREATED, inquiry))[0]).toMatchObject({ type: UserNotificationType.NEW_INQUIRY, userIds: [AGENT] });
    const open = notificationsFor(ev(EVENT.INQUIRY_CREATED, { ...inquiry, assignedTo: null }))[0];
    expect(open.roles).toEqual([UserRole.MANAGER]);
    expect(open.userIds).toBeUndefined();
  });

  it('inquiry.assigned / follow_up_scheduled / follow_up_due -> the assignee; only the scheduled one excludes the actor', () => {
    expect(notificationsFor(ev(EVENT.INQUIRY_ASSIGNED, inquiry))[0]).toMatchObject({ type: UserNotificationType.INQUIRY_ASSIGNED, userIds: [AGENT], excludeUserIds: [ACTOR] });
    expect(notificationsFor(ev(EVENT.INQUIRY_FOLLOW_UP_SCHEDULED, inquiry))[0]).toMatchObject({ type: UserNotificationType.INQUIRY_FOLLOW_UP, userIds: [AGENT] });
    const due = notificationsFor(ev(EVENT.INQUIRY_FOLLOW_UP_DUE, inquiry, null))[0];
    expect(due).toMatchObject({ type: UserNotificationType.INQUIRY_FOLLOW_UP, userIds: [AGENT] });
    expect(due.title).toContain('INQ-2026-00001');
  });

  it('an unassigned inquiry notifies nobody about assignment', () => {
    expect(notificationsFor(ev(EVENT.INQUIRY_ASSIGNED, { ...inquiry, assignedTo: null }))[0].userIds).toEqual([]);
  });

  it('payment.overdue -> the sale agent and finance, naming the reminder number', () => {
    const [n] = notificationsFor(ev(EVENT.PAYMENT_OVERDUE, overdue, null));
    expect(n).toMatchObject({ type: UserNotificationType.PAYMENT_OVERDUE, userIds: [AGENT], roles: [UserRole.FINANCE_OFFICER], relatedType: 'sales', relatedId: 's1' });
    expect(n.excludeUserIds).toBeUndefined(); // a scheduled, actor-less event: nobody is excluded
    expect(n.message).toContain('900.00 ETB');
    expect(n.message).toContain('Reminder 2 of 3 is due');
  });

  it('customer_message.failed -> whoever caused it, or managers for an automatic message', () => {
    const base = { notificationId: 'n1', messageType: 'PRICE_RESPONSE', customerId: CUSTOMER, relatedType: 'inquiry', relatedId: 'i1', failureKind: 'RECIPIENT_UNREACHABLE' };
    const caused = notificationsFor(ev(EVENT.CUSTOMER_MESSAGE_FAILED, { ...base, createdBy: AGENT }, null))[0];
    expect(caused).toMatchObject({ type: UserNotificationType.CUSTOMER_MESSAGE_FAILED, userIds: [AGENT] });
    expect(caused.roles).toBeUndefined();
    const auto = notificationsFor(ev(EVENT.CUSTOMER_MESSAGE_FAILED, { ...base, createdBy: null }, null))[0];
    expect(auto.roles).toEqual([UserRole.MANAGER]);
    expect(auto.message).not.toContain('SECRET'); // only the failure kind, never the customer's message text
  });
});
