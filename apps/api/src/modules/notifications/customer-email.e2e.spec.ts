import 'reflect-metadata';
import { NotificationChannel, NotificationStatus, PrismaClient } from '@prisma/client';
import { customerEmailsFor } from '../events/customer-emails.rules';
import { EVENT, StoredEvent } from '../events/event-types';
import { DeliveryProvider, OutboundMessage } from '../integrations/common/delivery-provider';
import { ProviderError, ProviderErrorKind } from '../integrations/common/provider-error';
import { ProviderRegistry } from '../integrations/common/provider-registry';
import { CustomerDeliveryService } from './delivery/customer-delivery.service';
import { MAX_ATTEMPTS_CUSTOMER } from './delivery/delivery-policy';
import { CustomerMessagesService } from './orchestrator/customer-messages.service';

/**
 * Customer e-mail through the existing outbound queue, against a REAL PostgreSQL (opt-in: BENCH_DATABASE_URL pointing at a
 * disposable database whose name contains "bench" or "tmp"). The mail provider is a recorder: no network, no real e-mail.
 * The queue, claiming, retry policy, idempotency keys, preferences and attempt history are all real.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url && /bench|tmp/i.test(url) ? describe : describe.skip;
jest.setTimeout(120_000);

const TAG = `em${Date.now().toString(36)}`;
let phoneSeq = Math.floor(Math.random() * 9e6);
const nextPhone = () => `+2519${String(10_000_000 + ++phoneSeq).padStart(8, '0')}`.slice(0, 13);

d('customer e-mail: queue, delivery, retry, preferences (real PostgreSQL)', () => {
  let prisma: PrismaClient;
  let messages: CustomerMessagesService;
  let delivery: CustomerDeliveryService;
  let registry: ProviderRegistry;
  const created = { customers: new Set<string>(), events: new Set<string>() };

  const sent: OutboundMessage[] = [];
  let behaviour: (m: OutboundMessage) => Promise<{ providerMessageId?: string }> = async (m) => ({ providerMessageId: `<${m.deliveryId}@test>` });
  let emailEnabled = true;
  /** E-mail test mode, as SmtpProvider applies it: empty = everyone allowed. */
  let allowList: string[] = [];
  const emailProvider: DeliveryProvider = {
    channel: NotificationChannel.EMAIL,
    name: 'fake-smtp',
    isEnabled: () => emailEnabled,
    allowsRecipient: (a) => !allowList.length || (!!a && allowList.includes(a.trim().toLowerCase())),
    send: async (m) => {
      sent.push(m);
      return behaviour(m);
    },
    health: async () => ({ ok: true }),
  };
  const fail = (kind: ProviderErrorKind, code = 'X') => async () => {
    throw new ProviderError(kind, `smtp send failed (${code})`, { code });
  };

  const mkCustomer = async (over: Record<string, unknown> = {}) => {
    const email = `${TAG}.${created.customers.size}@example.com`;
    const c = await prisma.customer.create({ data: { fullName: 'Abebe Kebede', phone: nextPhone(), email, ...over } });
    created.customers.add(c.id);
    return { ...c, email: (over.email as string | undefined) ?? email };
  };
  let evSeq = 0;
  const paymentEvent = (customerId: string): StoredEvent => ({
    id: `00000000-0000-4000-8000-${String(++evSeq).padStart(12, '0')}`,
    type: EVENT.PAYMENT_CONFIRMED,
    dedupeKey: `payment.confirmed:${TAG}-${customerId}-${evSeq}`,
    aggregateType: 'payments',
    aggregateId: customerId,
    actorId: null,
    payload: { paymentId: customerId, paymentReference: 'PAY-2026-00007', saleId: customerId, saleReference: 'SAL-2026-00044', customerId, salesAgentId: null, receivedBy: null, amount: '5000', currency: 'ETB', method: 'CASH' },
  });
  const queueFor = async (customerId: string, event = paymentEvent(customerId)) => {
    const [draft] = customerEmailsFor(event);
    const result = await messages.enqueueEmail(prisma, draft);
    const row = await prisma.notification.findUnique({ where: { idempotencyKey: draft.idempotencyKey } });
    return { result, row, draft };
  };
  /** One worker pass, big enough to reach every row (the worker takes the oldest due rows first). */
  /** The DB stamps created_at in microseconds, Date() only in milliseconds: look a moment ahead so a row created this millisecond is due. */
  const soon = () => new Date(Date.now() + 1000);
  const run = (now: Date = soon()) => delivery.processDue(500, now);
  const reload = (id: string) => prisma.notification.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
    registry = new ProviderRegistry();
    registry.register(emailProvider);
    messages = new CustomerMessagesService(prisma as any, registry); // e-mail counts as configured while emailEnabled is true
    delivery = new CustomerDeliveryService(prisma as any, registry);
  });

  afterEach(async () => {
    // whatever a test left waiting must not be picked up by the next test's worker pass
    await prisma.notification.updateMany({ where: { customerId: { in: [...created.customers] }, status: { in: [NotificationStatus.QUEUED, NotificationStatus.SENDING] } }, data: { status: NotificationStatus.CANCELLED } });
  });

  beforeEach(() => {
    delivery = new CustomerDeliveryService(prisma as any, registry); // fresh circuit breakers for every test
    sent.length = 0;
    emailEnabled = true;
    allowList = [];
    behaviour = async (m) => ({ providerMessageId: `<${m.deliveryId}@test>` });
  });

  afterAll(async () => {
    const ids = [...created.customers];
    await prisma.deliveryAttempt.deleteMany({ where: { targetId: { in: (await prisma.notification.findMany({ where: { customerId: { in: ids } }, select: { id: true } })).map((n) => n.id) } } });
    await prisma.domainEvent.deleteMany({ where: { dedupeKey: { startsWith: 'customer_message.failed:' }, payload: { path: ['customerId'], string_contains: '' } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { customerId: { in: ids } } });
    await prisma.customer.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  describe('queueing', () => {
    it('a business event becomes one EMAIL row in the existing queue, with the template and facts, and no e-mail address', async () => {
      const c = await mkCustomer();
      const { result, row } = await queueFor(c.id);
      expect(result).toBe('QUEUED');
      expect(row).toMatchObject({ channel: 'EMAIL', status: NotificationStatus.QUEUED, type: 'PAYMENT_RECEIPT', emailTemplate: 'payment_confirmation', chatId: null, customerId: c.id });
      expect(row!.subject).toBe('Payment received for booking SAL-2026-00044');
      expect(row!.body).toContain('5,000.00 ETB');
      expect(JSON.stringify(row, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(c.email); // the address is read at send time, never stored
    });

    it('duplicate prevention: queueing the same event again creates nothing new', async () => {
      const c = await mkCustomer();
      const event = paymentEvent(c.id);
      expect((await queueFor(c.id, event)).result).toBe('QUEUED');
      expect((await queueFor(c.id, event)).result).toBe('DUPLICATE');
      expect(await prisma.notification.count({ where: { customerId: c.id, channel: 'EMAIL' } })).toBe(1);
    });

    it('the e-mail copy has its own key, so it never collides with the Telegram message of the same event', async () => {
      const c = await mkCustomer();
      const event = paymentEvent(c.id);
      const [draft] = customerEmailsFor(event);
      expect(draft.idempotencyKey.startsWith('email:')).toBe(true);
      await prisma.notification.create({ data: { type: 'THANK_YOU', customerId: c.id, body: 'tg copy', idempotencyKey: `customer:${event.dedupeKey}` } });
      expect((await queueFor(c.id, event)).result).toBe('QUEUED');
    });

    it.each([
      ['has no e-mail address', { email: null }, 'NO_EMAIL'],
      ['has an invalid stored address', { email: 'not-an-address' }, 'NO_EMAIL'],
      ['opted out of e-mail', { emailOptOut: true }, 'EMAIL_OPT_OUT'],
      ['is inactive', { isActive: false }, 'CUSTOMER_INACTIVE'],
    ])('a customer who %s gets a visible SKIPPED row and nothing is sent', async (_label, over, reason) => {
      const c = await mkCustomer(over);
      const { result, row } = await queueFor(c.id);
      expect(result).toBe('SKIPPED');
      expect(row).toMatchObject({ status: NotificationStatus.SKIPPED, error: reason, failureKind: reason });
      await run();
      expect(sent.filter((m) => m.address === c.email)).toHaveLength(0);
    });
  });

  describe('delivery', () => {
    it('sends the rendered HTML + text to the customer\'s current address and records the attempt', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      const r = await run();
      expect(r.sent).toBeGreaterThanOrEqual(1);
      const mail = sent.find((m) => m.deliveryId === row!.id)!;
      expect(mail).toMatchObject({ channel: 'EMAIL', address: c.email, title: 'Payment received for booking SAL-2026-00044', format: 'html' });
      expect(mail.html!.startsWith('<!DOCTYPE html>')).toBe(true);
      expect(mail.html).toContain('SAL-2026-00044');
      expect(mail.body).toContain('Amount: 5,000.00 ETB');
      const after = await reload(row!.id);
      expect(after).toMatchObject({ status: NotificationStatus.SENT, attempts: 1, error: null });
      expect(after.sentAt).not.toBeNull();
      const attempts = await prisma.deliveryAttempt.findMany({ where: { targetId: row!.id } });
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ channel: 'EMAIL', provider: 'fake-smtp', outcome: 'SENT', attemptNo: 1 });
    });

    it('is not sent twice: a second pass finds nothing due', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      await run();
      await run();
      expect(sent.filter((m) => m.deliveryId === row!.id)).toHaveLength(1);
    });

    it('while e-mail is not configured the rows wait (not failed), and go out once it is', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      emailEnabled = false;
      await run();
      expect(await reload(row!.id)).toMatchObject({ status: NotificationStatus.QUEUED, attempts: 0 });
      emailEnabled = true;
      await run();
      expect((await reload(row!.id)).status).toBe(NotificationStatus.SENT);
    });

    it('the e-mail worker does not touch Telegram rows (and the other way round)', async () => {
      const c = await mkCustomer();
      const tg = await prisma.notification.create({ data: { type: 'THANK_YOU', customerId: c.id, chatId: 123456789n, body: 'telegram only', idempotencyKey: `${TAG}-tg-${c.id}` } });
      await run(); // only an e-mail provider is registered
      expect(sent.find((m) => m.body === 'telegram only')).toBeUndefined();
      expect((await reload(tg.id)).status).toBe(NotificationStatus.QUEUED);
    });
  });

  describe('test mode (EMAIL_ALLOWED_RECIPIENTS): only allowlisted addresses ever receive e-mail', () => {
    it('a customer outside the allowlist: SKIPPED when queued, never sent, no failure alert; an allowlisted one is delivered', async () => {
      const blocked = await mkCustomer();
      const owner = await mkCustomer();
      allowList = [owner.email.toLowerCase()];
      const b = await queueFor(blocked.id);
      const o = await queueFor(owner.id);
      expect(b.result).toBe('SKIPPED');
      expect(b.row).toMatchObject({ status: NotificationStatus.SKIPPED, failureKind: 'TEST_MODE_RECIPIENT_BLOCKED' });
      expect(o.result).toBe('QUEUED');
      await run();
      expect(sent.map((m) => m.address)).toEqual([owner.email]);
      expect(await prisma.domainEvent.count({ where: { dedupeKey: `customer_message.failed:${b.row!.id}` } })).toBe(0);
      // turning test mode off later never releases the blocked message (no backlog flood)
      allowList = [];
      await run();
      expect(sent.map((m) => m.address)).toEqual([owner.email]);
      expect((await reload(b.row!.id)).status).toBe(NotificationStatus.SKIPPED);
    });

    it('checked again at send time: an address changed to a non-allowlisted one after queueing is skipped, not sent', async () => {
      const c = await mkCustomer();
      allowList = [c.email];
      const { row } = await queueFor(c.id);
      expect(row!.status).toBe(NotificationStatus.QUEUED);
      await prisma.customer.update({ where: { id: c.id }, data: { email: `${TAG}.someone-else@example.com` } });
      await run();
      expect(sent.filter((m) => m.deliveryId === row!.id)).toHaveLength(0);
      expect(await reload(row!.id)).toMatchObject({ status: NotificationStatus.SKIPPED, failureKind: 'TEST_MODE_RECIPIENT_BLOCKED' });
    });
  });

  describe('never sent twice (retries, slow batches, database trouble)', () => {
    it('the database failing right AFTER a successful send never re-queues the message; a later takeover records it as SENT without sending again', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      const realUpdate = prisma.notification.update.bind(prisma.notification);
      const spy = jest.spyOn(prisma.notification, 'update').mockImplementation(((args: any) =>
        args?.data?.status === NotificationStatus.SENT ? Promise.reject(new Error('connection lost')) : realUpdate(args)) as any);
      try {
        await run();
      } finally {
        spy.mockRestore();
      }
      expect(sent.filter((m) => m.deliveryId === row!.id)).toHaveLength(1);
      const stuck = await reload(row!.id);
      expect(stuck.status).toBe(NotificationStatus.SENDING); // not QUEUED: the error was not mistaken for a send failure
      // 11 minutes later the claim counts as abandoned and is taken over: it must be recorded, not sent again
      await run(new Date(Date.now() + 11 * 60_000));
      expect(sent.filter((m) => m.deliveryId === row!.id)).toHaveLength(1);
      expect((await reload(row!.id)).status).toBe(NotificationStatus.SENT);
    });

    it('a worker whose claim was taken over (slow batch) does not send that message', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      const realCount = prisma.notification.count.bind(prisma.notification);
      // between this worker's claim and its send, another pass takes the row over (new lock time)
      const spy = jest.spyOn(prisma.notification, 'count').mockImplementationOnce((async (args: any) => {
        await prisma.notification.update({ where: { id: row!.id }, data: { lockedAt: new Date(Date.now() + 60_000) } });
        return realCount(args);
      }) as any);
      try {
        await run();
      } finally {
        spy.mockRestore();
      }
      expect(sent.filter((m) => m.deliveryId === row!.id)).toHaveLength(0);
      expect((await reload(row!.id)).status).toBe(NotificationStatus.SENDING); // left to its new owner
    });

    it('retries reuse the same Message-ID source (the row id), so a resend after a lost reply is recognisable as the same message', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      behaviour = fail('TRANSIENT', 'ETIMEDOUT');
      await run();
      behaviour = async (m) => ({ providerMessageId: `<${m.deliveryId}@test>` });
      await run(new Date(Date.now() + 3 * 3_600_000));
      const ids = sent.filter((m) => m.address === c.email).map((m) => m.deliveryId);
      expect(ids).toEqual([row!.id, row!.id]);
    });
  });

  describe('retry and failure tracking', () => {
    it('a temporary provider failure is retried later with backoff, and then succeeds', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      behaviour = fail('TRANSIENT', '421');
      const now = soon();
      await run(now);
      const after1 = await reload(row!.id);
      expect(after1).toMatchObject({ status: NotificationStatus.QUEUED, attempts: 1, failureKind: 'TRANSIENT' });
      expect(after1.nextAttemptAt!.getTime()).toBeGreaterThan(now.getTime());
      expect(after1.error).toContain('421');
      await run(now); // not yet due: untouched
      expect((await reload(row!.id)).attempts).toBe(1);

      behaviour = async (m) => ({ providerMessageId: `<${m.deliveryId}@test>` });
      await run(new Date(now.getTime() + 24 * 3_600_000));
      expect(await reload(row!.id)).toMatchObject({ status: NotificationStatus.SENT, attempts: 2, error: null });
      const attempts = await prisma.deliveryAttempt.findMany({ where: { targetId: row!.id }, orderBy: { attemptNo: 'asc' } });
      expect(attempts.map((a) => [a.attemptNo, a.outcome])).toEqual([[1, 'RETRY'], [2, 'SENT']]);
    });

    it('keeps retrying a flaky provider until the attempt limit, then becomes FAILED and staff are told', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      behaviour = fail('TRANSIENT', 'ETIMEDOUT');
      let now = soon();
      for (let i = 0; i < MAX_ATTEMPTS_CUSTOMER; i++) {
        (delivery as any).breakers.EMAIL.onSuccess(); // the circuit breaker (tested below) would pause the channel after 5 failures
        await run(now);
        now = new Date(now.getTime() + 24 * 3_600_000);
      }
      const after = await reload(row!.id);
      expect(after).toMatchObject({ status: NotificationStatus.FAILED, attempts: MAX_ATTEMPTS_CUSTOMER, failureKind: 'TRANSIENT' });
      const attempts = await prisma.deliveryAttempt.count({ where: { targetId: row!.id } });
      expect(attempts).toBe(MAX_ATTEMPTS_CUSTOMER);
      const ev = await prisma.domainEvent.findUnique({ where: { dedupeKey: `customer_message.failed:${row!.id}` } });
      expect(ev).not.toBeNull();
      await prisma.domainEvent.delete({ where: { id: ev!.id } });
    });

    it('circuit breaker: after repeated temporary failures e-mail sending pauses (rows wait untouched) and Telegram is not affected', async () => {
      const failing = await Promise.all([1, 2, 3, 4, 5].map(async () => (await queueFor((await mkCustomer()).id)).row!));
      behaviour = fail('TRANSIENT', 'ECONNRESET');
      await run();
      for (const r of failing) expect(await reload(r.id)).toMatchObject({ status: NotificationStatus.QUEUED, attempts: 1 });
      const waiting = await queueFor((await mkCustomer()).id);
      behaviour = async (m) => ({ providerMessageId: `<${m.deliveryId}@test>` }); // provider recovers, but the breaker is still cooling down
      await run();
      expect(await reload(waiting.row!.id)).toMatchObject({ status: NotificationStatus.QUEUED, attempts: 0 });
      expect((delivery as any).breakers.TELEGRAM.isOpen).toBe(false);
    });

    it('a permanent failure (wrong credentials) fails at once, with a safe message and no retry', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      behaviour = async () => {
        throw new ProviderError('PERMANENT', 'smtp send failed (EAUTH)', { code: 'EAUTH' });
      };
      await run();
      const after = await reload(row!.id);
      expect(after).toMatchObject({ status: NotificationStatus.FAILED, attempts: 1, failureKind: 'PERMANENT' });
      expect(after.error).toBe('smtp send failed (EAUTH)');
      expect(after.error).not.toMatch(/password|@/i);
      await prisma.domainEvent.deleteMany({ where: { dedupeKey: `customer_message.failed:${row!.id}` } });
    });

    it('an invalid / rejected recipient is not retried', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      behaviour = fail('RECIPIENT_UNREACHABLE', '550');
      await run();
      expect(await reload(row!.id)).toMatchObject({ status: NotificationStatus.FAILED, attempts: 1, failureKind: 'RECIPIENT_UNREACHABLE' });
      await prisma.domainEvent.deleteMany({ where: { dedupeKey: `customer_message.failed:${row!.id}` } });
    });

    it('an administrator can re-queue a failed e-mail, and it is then delivered', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      behaviour = fail('PERMANENT', 'EAUTH');
      await run();
      expect(await delivery.retryFailed(row!.id)).toBe(true);
      behaviour = async (m) => ({ providerMessageId: `<${m.deliveryId}@test>` });
      await run();
      expect((await reload(row!.id)).status).toBe(NotificationStatus.SENT);
      await prisma.domainEvent.deleteMany({ where: { dedupeKey: `customer_message.failed:${row!.id}` } });
    });
  });

  describe('preferences are respected at send time too', () => {
    it('a customer who opts out after the e-mail was queued does not receive it', async () => {
      const c = await mkCustomer();
      const { row } = await queueFor(c.id);
      await prisma.customer.update({ where: { id: c.id }, data: { emailOptOut: true } });
      await run();
      expect(sent.filter((m) => m.deliveryId === row!.id)).toHaveLength(0);
      expect(await reload(row!.id)).toMatchObject({ status: NotificationStatus.SKIPPED, error: 'EMAIL_OPT_OUT' });
    });

    it('the address is read at send time: a corrected address is used, a removed one skips the message', async () => {
      const c = await mkCustomer();
      const first = await queueFor(c.id);
      await prisma.customer.update({ where: { id: c.id }, data: { email: `${TAG}.corrected${c.id.slice(0, 4)}@example.com` } });
      await run();
      expect(sent.find((m) => m.deliveryId === first.row!.id)!.address).toBe(`${TAG}.corrected${c.id.slice(0, 4)}@example.com`);

      const second = await queueFor(c.id);
      await prisma.customer.update({ where: { id: c.id }, data: { email: null } });
      await run();
      expect(await reload(second.row!.id)).toMatchObject({ status: NotificationStatus.SKIPPED, error: 'NO_EMAIL' });
    });
  });

  describe('which events send which e-mail', () => {
    const ev = (type: string, payload: Record<string, unknown>): StoredEvent => ({ id: 'e', type: type as never, dedupeKey: `${type}:1`, aggregateType: 'x', aggregateId: 'a', actorId: null, payload: payload as never });
    it.each([
      [EVENT.CUSTOMER_CREATED, { customerId: 'c', createdBy: null }, 'welcome'],
      [EVENT.INQUIRY_CREATED, { inquiryId: 'i', reference: 'INQ-1', customerId: 'c', origin: 'ADD', destination: 'DXB', assignedTo: null, createdBy: null }, 'inquiry_confirmation'],
      [EVENT.SALE_CREATED, { saleId: 's', saleReference: 'SAL-1', customerId: 'c', salesAgentId: null, amountDue: '10', currency: 'ETB', source: 'direct' }, 'sale_confirmation'],
      [EVENT.PAYMENT_CONFIRMED, { paymentId: 'p', paymentReference: 'PAY-1', saleId: 's', saleReference: 'SAL-1', customerId: 'c', salesAgentId: null, receivedBy: null, amount: '10', currency: 'ETB', method: 'CASH' }, 'payment_confirmation'],
      [EVENT.PAYMENT_OVERDUE, { saleId: 's', saleReference: 'SAL-1', customerId: 'c', salesAgentId: null, outstanding: '10', currency: 'ETB', dueDate: '2026-11-01', sequence: 1 }, 'payment_reminder'],
      [EVENT.SUPPORT_CASE_CREATED, { caseId: 'k', caseNumber: 'SUP-1', customerId: 'c', subject: 'S', priority: 'LOW', createdBy: null, assignedTo: null }, 'support_confirmation'],
      [EVENT.SUPPORT_CASE_RESOLVED, { caseId: 'k', caseNumber: 'SUP-1', customerId: 'c', subject: 'S', priority: 'LOW', createdBy: null, assignedTo: null }, 'support_update'],
    ])('%s -> %s', (type, payload, template) => {
      const drafts = customerEmailsFor(ev(type, payload));
      expect(drafts).toHaveLength(1);
      expect(drafts[0].template).toBe(template);
      expect(drafts[0].customerId).toBe('c');
    });

    it('internal events send no customer e-mail', () => {
      expect(customerEmailsFor(ev(EVENT.SUPPORT_CASE_ASSIGNED, { customerId: 'c' }))).toEqual([]);
      expect(customerEmailsFor(ev(EVENT.INQUIRY_ASSIGNED, { customerId: 'c' }))).toEqual([]);
    });

    it('the template data never carries contact details, passport numbers or internal notes', () => {
      const drafts = customerEmailsFor(ev(EVENT.SUPPORT_CASE_CREATED, { caseId: 'k', caseNumber: 'SUP-1', customerId: 'c', subject: 'S', priority: 'LOW', createdBy: null, assignedTo: 'staff-1' }));
      expect(JSON.stringify(drafts[0].data)).not.toMatch(/staff-1|passport|phone|@/i);
    });
  });
});
