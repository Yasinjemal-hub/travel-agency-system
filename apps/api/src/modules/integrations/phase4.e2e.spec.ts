import 'reflect-metadata';
import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { NotificationChannel, PrismaClient, TicketStatus, UserRole } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { EventsModule } from '../events/events.module';
import { DomainEventsDispatcher } from '../events/domain-events.dispatcher';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { NotificationsService } from '../notifications/notifications.service';
import { CustomerDeliveryService } from '../notifications/delivery/customer-delivery.service';
import { PreferencesService } from '../notifications/preferences.service';
import { MAX_ATTEMPTS_CUSTOMER } from '../notifications/delivery/delivery-policy';
import { SchedulerModule } from '../scheduler/scheduler.module';
import { FollowUpsService } from '../scheduler/follow-ups.service';
import { CustomerFollowUpsService } from '../scheduler/customer-follow-ups.service';
import { PaymentRemindersService } from '../scheduler/payment-reminders.service';
import { TelegramChatsService } from '../telegram-chats/telegram-chats.service';
import { DeliveryProvider, OutboundMessage } from './common/delivery-provider';
import { IntegrationsConfig } from './common/integrations.config';
import { ProviderError } from './common/provider-error';
import { ProviderRegistry } from './common/provider-registry';
import { StaffTelegramLinkService } from './common/staff-telegram-link.service';
import { EmailModule } from './email/email.module';
import { InboundWebhookService } from './telegram/inbound-webhook.service';
import { TelegramUpdateHandler, REPLIES } from './telegram/telegram-update.handler';
import { TelegramModule } from './telegram/telegram.module';
import { TelegramProvider } from './telegram/telegram.provider';

/**
 * Phase 4 against a REAL PostgreSQL (opt-in, disposable DB: name contains "bench"/"tmp"): every notification event,
 * the customer delivery queue, payment-reminder scheduling, staff preferences, and the Telegram inbound path.
 * Providers are fakes: nothing is ever sent to Telegram or an e-mail server.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;
jest.setTimeout(120_000);

const TAG = `p4-${Date.now().toString(36)}`;

/** A programmable provider: each send consumes the next scripted outcome (default: success). */
class FakeProvider implements DeliveryProvider {
  readonly name = 'fake';
  enabled = true;
  script: Array<'ok' | ProviderError> = [];
  sent: OutboundMessage[] = [];
  calls = 0;
  private n = 1000;
  constructor(readonly channel: NotificationChannel) {}
  isEnabled() {
    return this.enabled;
  }
  async send(m: OutboundMessage) {
    this.calls++;
    const next = this.script.shift() ?? 'ok';
    if (next !== 'ok') throw next;
    this.sent.push(m);
    return { providerMessageId: String(++this.n) };
  }
  async health() {
    return { ok: true };
  }
  reset() {
    this.script = [];
    this.sent = [];
    this.calls = 0;
    this.enabled = true;
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

d('Phase 4: notification events, customer delivery, reminders, preferences (real PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let base: string;
  let dispatcher: DomainEventsDispatcher;
  let delivery: CustomerDeliveryService;
  let reminders: PaymentRemindersService;
  let followUps: FollowUpsService;
  let notifications: NotificationsService;
  let preferences: PreferencesService;
  let staffLinks: StaffTelegramLinkService;
  let inbound: InboundWebhookService;
  let handler: TelegramUpdateHandler;
  let chats: TelegramChatsService;
  let config: IntegrationsConfig;
  let registry: ProviderRegistry;
  const tg = new FakeProvider(NotificationChannel.TELEGRAM);
  const mail = new FakeProvider(NotificationChannel.EMAIL);
  const botReplies: Array<[string, string]> = [];

  const u: Record<string, string> = {};
  let customerId: string; // has a verified, active Telegram chat
  let noChatCustomerId: string;
  let chatId: bigint;
  const saleIds: string[] = [];
  const aggregateIds: string[] = [];
  const inboundIds: string[] = [];
  const inquiryIds: string[] = [];

  // ───────────── helpers ─────────────
  const phone = () => `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const uuid = () => {
    const id = randomUUID();
    aggregateIds.push(id);
    return id;
  };
  /** A point in time on the given calendar day (offset from `due`), at a given hour in Africa/Addis_Ababa (UTC+3). */
  const addDays = (date: string, n: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const at = (date: string, hourEat = 10) => new Date(`${date}T${String(hourEat - 3).padStart(2, '0')}:00:00Z`);
  const today = new Date().toISOString().slice(0, 10);
  /** Workers decide by comparing timestamps; DB defaults have microsecond precision and Date() only milliseconds, so look a moment ahead. */
  const soon = () => new Date(Date.now() + 1000);

  const newSale = async (over: Record<string, unknown> = {}) => {
    const amount = (over.amountDue as number | undefined) ?? 10000;
    const sale = await prisma.sale.create({
      data: {
        reference: `SAL-T-${randomUUID().slice(0, 8)}`,
        customerId,
        salesAgentId: u.agent,
        subtotal: amount,
        amountDue: amount,
        currency: 'ETB',
        saleDate: new Date('2026-01-01'),
        ...over,
      } as any,
    });
    saleIds.push(sale.id);
    return sale;
  };
  /** Records money straight in the ledger: CONFIRMED (counts) or PENDING (promised, not counted). */
  const addPayment = async (saleId: string, amount: number, status: 'CONFIRMED' | 'PENDING' = 'CONFIRMED') => {
    const p = await prisma.payment.create({
      data: {
        paymentReference: `PAY-T-${randomUUID().slice(0, 8)}`,
        saleId,
        amount,
        currency: 'ETB',
        method: 'CASH',
        status,
        paidAt: new Date(),
        receivedBy: u.agent,
        ...(status === 'CONFIRMED' ? { confirmedAt: new Date(), confirmedBy: u.finance } : {}),
      },
    });
    return p;
  };
  const drain = async () => {
    for (let i = 0; i < 20; i++) if (!(await dispatcher.processDue(500, soon())).claimed) break;
  };
  const customerMsgs = (where: Record<string, unknown>) => prisma.notification.findMany({ where: where as any, orderBy: { createdAt: 'asc' } });
  const staffMsgs = (userId: string, relatedId: string) => prisma.userNotification.findMany({ where: { userId, relatedId } });
  const attemptsOf = (targetId: string) => prisma.deliveryAttempt.findMany({ where: { targetId }, orderBy: { attemptNo: 'asc' } });
  const eventsOf = (aggregateId: string, type?: string) => prisma.domainEvent.findMany({ where: { aggregateId, ...(type ? { type } : {}) } });
  const queueCustomerMessage = async (over: Record<string, unknown> = {}) => {
    const n = await prisma.notification.create({
      data: {
        type: 'THANK_YOU',
        customerId,
        chatId,
        body: `${TAG} hello ${randomUUID().slice(0, 6)}`,
        status: 'QUEUED',
        relatedType: 'payments',
        relatedId: uuid(),
        idempotencyKey: `${TAG}:${randomUUID()}`,
        createdBy: u.agent,
        ...over,
      } as any,
    });
    return n;
  };
  const reset = () => {
    tg.reset();
    mail.reset();
    botReplies.length = 0;
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });

    const mk = async (key: string, role: UserRole, isActive = true) => {
      u[key] = (await prisma.user.create({ data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`, passwordHash: 'x', role, isActive, mustChangePassword: false } })).id;
    };
    await mk('admin', UserRole.ADMIN);
    await mk('manager', UserRole.MANAGER);
    await mk('agent', UserRole.SALES_AGENT);
    await mk('agent2', UserRole.SALES_AGENT);
    await mk('finance', UserRole.FINANCE_OFFICER);
    await mk('support', UserRole.SUPPORT_AGENT);

    customerId = (await prisma.customer.create({ data: { fullName: `${TAG} Abebe Bikila`, phone: phone() } })).id;
    noChatCustomerId = (await prisma.customer.create({ data: { fullName: `${TAG} No Chat`, phone: phone() } })).id;
    chatId = BigInt(`7${Math.floor(Math.random() * 1e12)}`);
    await prisma.telegramChat.create({ data: { customerId, chatId, telegramUserId: chatId + 1n, status: 'active', isVerified: true, isActive: true, linkedAt: new Date() } });

    process.env.PASSPORT_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_INDEX_KEY = randomBytes(32).toString('base64');
    process.env.PASSPORT_ENCRYPTION_KEY_ID = 'k1';
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.SMTP_HOST;

    const mod = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, EventsModule, SchedulerModule, TelegramModule, EmailModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');

    dispatcher = mod.get(DomainEventsDispatcher);
    delivery = mod.get(CustomerDeliveryService);
    reminders = mod.get(PaymentRemindersService);
    followUps = mod.get(FollowUpsService);
    notifications = mod.get(NotificationsService);
    preferences = mod.get(PreferencesService);
    staffLinks = mod.get(StaffTelegramLinkService);
    inbound = mod.get(InboundWebhookService);
    handler = mod.get(TelegramUpdateHandler);
    chats = mod.get(TelegramChatsService);
    config = mod.get(IntegrationsConfig);
    registry = mod.get(ProviderRegistry);
    registry.register(tg); // fakes replace the real providers: nothing leaves the machine
    registry.register(mail);
    // the bot's replies are captured instead of sent
    (mod.get(TelegramProvider) as any).api = { sendMessage: async (chat: string, text: string) => botReplies.push([chat, text]) };
    await drain();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    if (!prisma) return;
    const userIds = Object.values(u);
    const cust = [customerId, noChatCustomerId];
    const un = await prisma.userNotification.findMany({ where: { userId: { in: userIds } }, select: { id: true } });
    const cn = await prisma.notification.findMany({ where: { customerId: { in: cust } }, select: { id: true } });
    await prisma.deliveryAttempt.deleteMany({ where: { targetId: { in: [...un, ...cn].map((x) => x.id) } } });
    await prisma.userNotification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { customerId: { in: cust } } });
    await prisma.incomingMessage.deleteMany({ where: { customerId: { in: cust } } });
    await prisma.inboundWebhookEvent.deleteMany({ where: { externalId: { in: inboundIds } } });
    await prisma.domainEvent.deleteMany({ where: { OR: [{ aggregateId: { in: [...aggregateIds, ...saleIds, ...inquiryIds] } }, { actorId: { in: userIds } }] } });
    await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    // dead-letter events and attempt rows that outlived a notification the test deleted mid-way
    await prisma.$executeRaw`DELETE FROM domain_events WHERE type = 'customer_message.failed' AND (payload->>'createdBy' = ANY(${userIds}::text[]) OR payload->>'customerId' = ANY(${cust}::text[]))`;
    await prisma.$executeRaw`DELETE FROM delivery_attempts da WHERE da.target_type = 'notification' AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.id = da.target_id)`;
    // payments are append-only (guarded); the project's test helper lifts the guard for this disposable DB only
    const { purgePayments } = await import('../payments/testing/payment-test-utils');
    await purgePayments(prisma, saleIds);
    await prisma.sale.deleteMany({ where: { id: { in: saleIds } } }); // reminders cascade
    await prisma.inquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.telegramChat.deleteMany({ where: { customerId: { in: cust } } });
    await prisma.customer.deleteMany({ where: { id: { in: cust } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  // Each test starts with an empty queue: messages queued by an earlier test must not crowd the worker's batch.
  beforeEach(async () => {
    reset();
    delivery = new CustomerDeliveryService(prisma as any, registry); // a fresh worker (and circuit breaker) per test
    await prisma.notification.updateMany({ where: { customerId: { in: [customerId, noChatCustomerId] }, status: { in: ['QUEUED', 'SENDING'] } }, data: { status: 'CANCELLED', lockedAt: null } });
  });

  // ═════════════════════════ every notification event ═════════════════════════

  describe('staff notification events (in-app)', () => {
    const run = async (type: string, aggregateId: string, actorId: string | null, payload: any) => {
      await prisma.$transaction((tx) => recordEvent(tx, { type: type as any, aggregateType: 'x', aggregateId, actorId, payload }));
      await drain();
    };
    const inbox = async (userKey: string, relatedId: string) => (await staffMsgs(u[userKey], relatedId)).map((n) => n.type);

    it('customer.created -> managers (not the person who created it)', async () => {
      // the notification links to the customer by id (a real foreign key), so the customer must exist
      const c1 = (await prisma.customer.create({ data: { fullName: `${TAG} New A`, phone: phone() } })).id;
      const c2 = (await prisma.customer.create({ data: { fullName: `${TAG} New B`, phone: phone() } })).id;
      await run(EVENT.CUSTOMER_CREATED, c1, u.manager, { customerId: c1, createdBy: u.manager });
      expect(await inbox('manager', c1)).toEqual([]); // the actor
      await run(EVENT.CUSTOMER_CREATED, c2, u.agent, { customerId: c2, createdBy: u.agent });
      expect(await inbox('manager', c2)).toEqual(['NEW_CUSTOMER']);
      expect(await inbox('agent', c2)).toEqual([]);
      await prisma.userNotification.deleteMany({ where: { customerId: { in: [c1, c2] } } });
      await prisma.domainEvent.deleteMany({ where: { aggregateId: { in: [c1, c2] } } });
      await prisma.customer.deleteMany({ where: { id: { in: [c1, c2] } } });
    });

    it('inquiry.created -> the owner when assigned, otherwise managers', async () => {
      const p = (assignedTo: string | null, id: string) => ({ inquiryId: id, reference: 'INQ-2026-00001', customerId, origin: 'ADD', destination: 'DXB', assignedTo, createdBy: u.manager });
      const a = uuid();
      await run(EVENT.INQUIRY_CREATED, a, u.manager, p(u.agent, a));
      expect(await inbox('agent', a)).toEqual(['NEW_INQUIRY']);
      const b = uuid();
      await run(EVENT.INQUIRY_CREATED, b, u.agent, p(null, b));
      expect(await inbox('manager', b)).toEqual(['NEW_INQUIRY']);
      expect(await inbox('agent', b)).toEqual([]);
    });

    it('inquiry.assigned / follow_up_scheduled / follow_up_due -> the assignee', async () => {
      const id = uuid();
      const p = { inquiryId: id, reference: 'INQ-2026-00002', customerId, origin: 'ADD', destination: 'NBO', assignedTo: u.agent, createdBy: u.manager, nextFollowUpAt: '2026-12-12T08:00:00.000Z' };
      await run(EVENT.INQUIRY_ASSIGNED, id, u.manager, p);
      await run(EVENT.INQUIRY_FOLLOW_UP_SCHEDULED, id, u.manager, p);
      await run(EVENT.INQUIRY_FOLLOW_UP_DUE, id, null, p);
      expect(await inbox('agent', id)).toEqual(expect.arrayContaining(['INQUIRY_ASSIGNED', 'INQUIRY_FOLLOW_UP']));
      expect((await inbox('agent', id)).filter((t) => t === 'INQUIRY_FOLLOW_UP')).toHaveLength(2);
      expect(await inbox('manager', id)).toEqual([]); // actor of the first two; not a recipient of the third
    });

    it('sale.created, payment.recorded, payment.confirmed -> the right people (and the actor never)', async () => {
      const saleId = uuid();
      const pay = { paymentId: uuid(), paymentReference: 'PAY-2026-00009', saleId, saleReference: 'SAL-2026-00009', customerId, salesAgentId: u.agent, receivedBy: u.agent, amount: '500.00', currency: 'ETB', method: 'CASH' };
      await run(EVENT.SALE_CREATED, saleId, u.manager, { saleId, saleReference: 'SAL-2026-00009', customerId, salesAgentId: u.agent, amountDue: '500.00', currency: 'ETB', source: 'direct' });
      await run(EVENT.PAYMENT_RECORDED, pay.paymentId, u.agent, pay);
      await run(EVENT.PAYMENT_CONFIRMED, pay.paymentId, u.finance, pay);
      expect(await inbox('agent', saleId)).toEqual(['NEW_SALE']);
      expect(await inbox('finance', pay.paymentId)).toEqual(['PAYMENT_RECEIVED']);
      expect(await inbox('agent', pay.paymentId)).toEqual(['PAYMENT_CONFIRMED']);
    });

    it('support_case.created / assigned / resolved', async () => {
      const id = uuid();
      const p = { caseId: id, caseNumber: 'SUP-2026-00009', customerId, subject: 'Lost bag', priority: 'HIGH', createdBy: u.agent, assignedTo: null as string | null };
      await run(EVENT.SUPPORT_CASE_CREATED, id, u.agent, p);
      expect(await inbox('support', id)).toEqual(['SUPPORT_CASE_CREATED']);
      await run(EVENT.SUPPORT_CASE_ASSIGNED, id, u.manager, { ...p, assignedTo: u.support });
      await run(EVENT.SUPPORT_CASE_RESOLVED, id, u.support, { ...p, assignedTo: u.support });
      expect((await inbox('support', id)).sort()).toEqual(['SUPPORT_CASE_ASSIGNED', 'SUPPORT_CASE_CREATED']);
      expect(await inbox('agent', id)).toEqual(['SUPPORT_CASE_RESOLVED']);
    });

    it('payment.overdue -> the sale\'s agent and finance, with the reminder number', async () => {
      const id = uuid();
      await run(EVENT.PAYMENT_OVERDUE, id, null, { saleId: id, saleReference: 'SAL-2026-00010', customerId, salesAgentId: u.agent, outstanding: '900.00', currency: 'ETB', dueDate: '2026-12-10', sequence: 2 });
      const [a] = await staffMsgs(u.agent, id);
      expect(a.type).toBe('PAYMENT_OVERDUE');
      expect(a.message).toContain('Reminder 2 of 3 is due');
      expect(await inbox('finance', id)).toEqual(['PAYMENT_OVERDUE']);
    });

    it('customer_message.failed -> whoever caused the message, or managers when it was automatic', async () => {
      const a = uuid();
      await run(EVENT.CUSTOMER_MESSAGE_FAILED, a, null, { notificationId: a, messageType: 'PRICE_RESPONSE', customerId, relatedType: 'inquiry', relatedId: a, createdBy: u.agent, failureKind: 'RECIPIENT_UNREACHABLE' });
      expect(await inbox('agent', a)).toEqual(['CUSTOMER_MESSAGE_FAILED']);
      const b = uuid();
      await run(EVENT.CUSTOMER_MESSAGE_FAILED, b, null, { notificationId: b, messageType: 'PAYMENT_REMINDER', customerId, relatedType: 'sales', relatedId: b, createdBy: null, failureKind: 'PERMANENT' });
      expect(await inbox('manager', b)).toEqual(['CUSTOMER_MESSAGE_FAILED']);
    });

    it('an event is processed once: re-dispatching it never duplicates a notification', async () => {
      const c = (await prisma.customer.create({ data: { fullName: `${TAG} Re-dispatch`, phone: phone() } })).id;
      await run(EVENT.CUSTOMER_CREATED, c, u.agent, { customerId: c, createdBy: u.agent });
      const ev = (await eventsOf(c))[0];
      await prisma.domainEvent.update({ where: { id: ev.id }, data: { status: 'PENDING', processedAt: null, nextAttemptAt: new Date() } });
      await drain();
      expect(await inbox('manager', c)).toEqual(['NEW_CUSTOMER']);
      await prisma.userNotification.deleteMany({ where: { customerId: c } });
      await prisma.domainEvent.deleteMany({ where: { aggregateId: c } });
      await prisma.customer.delete({ where: { id: c } });
    });
  });

  describe('customer messages from events (the approved set)', () => {
    const run = async (type: string, aggregateId: string, payload: any, actorId: string | null = u.finance) => {
      await prisma.$transaction((tx) => recordEvent(tx, { type: type as any, aggregateType: 'x', aggregateId, actorId, payload }));
      await drain();
    };
    const payment = (over: Record<string, unknown> = {}) => ({ paymentId: uuid(), paymentReference: 'PAY-2026-00020', saleId: uuid(), saleReference: 'SAL-2026-00020', customerId, salesAgentId: u.agent, receivedBy: u.agent, amount: '7500.00', currency: 'ETB', method: 'CASH', ...over });

    it('payment confirmed -> a thank-you queued for the customer\'s linked chat, exactly once', async () => {
      const p = payment();
      await run(EVENT.PAYMENT_CONFIRMED, p.paymentId, p);
      const rows = await customerMsgs({ relatedId: p.paymentId, channel: 'TELEGRAM' });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ type: 'PAYMENT_RECEIPT', status: 'QUEUED', customerId, chatId, relatedType: 'payments' });
      expect(rows[0].body).toContain('7500.00 ETB');
      // reprocess the same event
      const ev = (await eventsOf(p.paymentId))[0];
      await prisma.domainEvent.update({ where: { id: ev.id }, data: { status: 'PENDING', processedAt: null, nextAttemptAt: new Date() } });
      await drain();
      expect(await customerMsgs({ relatedId: p.paymentId, channel: 'TELEGRAM' })).toHaveLength(1);
      expect(await customerMsgs({ relatedId: p.paymentId, channel: 'EMAIL' })).toHaveLength(1);
    });

    it('a customer with no linked Telegram: the message is recorded as SKIPPED (NO_LINKED_CHAT), never silently dropped, never sent', async () => {
      const p = payment({ customerId: noChatCustomerId });
      await run(EVENT.PAYMENT_CONFIRMED, p.paymentId, p);
      const [row] = await customerMsgs({ relatedId: p.paymentId });
      expect(row).toMatchObject({ status: 'SKIPPED', error: 'NO_LINKED_CHAT', chatId: null });
      await delivery.processDue(25, soon());
      expect(tg.calls).toBe(0);
    });

    it('a blocked or unverified chat counts as no chat', async () => {
      const cust = (await prisma.customer.create({ data: { fullName: `${TAG} Blocked`, phone: phone() } })).id;
      await prisma.telegramChat.create({ data: { customerId: cust, chatId: BigInt(`6${Math.floor(Math.random() * 1e12)}`), status: 'blocked', isVerified: true, isActive: false } });
      const p = payment({ customerId: cust });
      await run(EVENT.PAYMENT_CONFIRMED, p.paymentId, p);
      expect((await customerMsgs({ relatedId: p.paymentId }))[0].status).toBe('SKIPPED');
      await prisma.notification.deleteMany({ where: { customerId: cust } });
      await prisma.telegramChat.deleteMany({ where: { customerId: cust } });
      await prisma.customer.delete({ where: { id: cust } });
    });

    it('support case resolved -> a resolution notice with the case number, no internal text', async () => {
      const id = uuid();
      await run(EVENT.SUPPORT_CASE_RESOLVED, id, { caseId: id, caseNumber: 'SUP-2026-00030', customerId, subject: 'INTERNAL-SUBJECT-XYZ', priority: 'LOW', createdBy: u.agent, assignedTo: u.support }, u.support);
      const [row] = await customerMsgs({ relatedId: id });
      expect(row).toMatchObject({ type: 'SUPPORT_RESPONSE', status: 'QUEUED' });
      expect(row.body).toContain('SUP-2026-00030');
      expect(row.body).not.toContain('INTERNAL-SUBJECT-XYZ');
    });

    it('events that must NOT message the customer do not', async () => {
      const p = payment();
      await run(EVENT.PAYMENT_RECORDED, p.paymentId, p, u.agent);
      await run(EVENT.SALE_CREATED, p.saleId, { saleId: p.saleId, saleReference: 'SAL-X', customerId, salesAgentId: u.agent, amountDue: '1.00', currency: 'ETB', source: 'direct' }, u.agent);
      expect(await customerMsgs({ relatedId: p.paymentId })).toHaveLength(0);
      // no Telegram message for a new sale; its only customer message is the approved sale-confirmation e-mail
      expect((await customerMsgs({ relatedId: p.saleId })).map((r) => [r.channel, r.type])).toEqual([['EMAIL', 'SALE_CONFIRMATION']]);
    });
  });

  // ═════════════════════════ customer delivery ═════════════════════════

  describe('customer delivery worker', () => {
    it('sends a queued message: SENT, provider id kept, attempt recorded, plain text to the right chat', async () => {
      const spy = jest.spyOn(Logger.prototype, 'log');
      const n = await queueCustomerMessage({ body: `${TAG} SECRET-BODY-TEXT` });
      const r = await delivery.processDue(25, soon());
      expect(r.sent).toBeGreaterThanOrEqual(1);
      const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
      expect(row).toMatchObject({ status: 'SENT', attempts: 1, error: null, failureKind: null, lockedAt: null });
      expect(row.sentAt).not.toBeNull();
      expect(row.telegramMessageId).not.toBeNull();
      expect(tg.sent[0]).toMatchObject({ deliveryId: n.id, address: chatId.toString(), format: 'text', body: `${TAG} SECRET-BODY-TEXT` });
      expect(await attemptsOf(n.id)).toEqual([expect.objectContaining({ attemptNo: 1, outcome: 'SENT', provider: 'fake', channel: 'TELEGRAM', providerMessageId: expect.any(String) })]);
      // structured logs say WHICH message, never WHAT it said or to whom
      const logged = spy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(logged).toContain(n.id);
      expect(logged).not.toContain('SECRET-BODY-TEXT');
      expect(logged).not.toContain(chatId.toString());
      spy.mockRestore();
    });

    it('delivers the options message that InquiriesService.sendOptions queues (PRICE_RESPONSE), exactly as written', async () => {
      const n = await queueCustomerMessage({ type: 'PRICE_RESPONSE', relatedType: 'inquiry', body: 'Hello Abebe,\n\nOption 1: Ethiopian Airlines\n• Price: 71250 ETB' });
      await delivery.processDue(25, soon());
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe('SENT');
      expect(tg.sent.at(-1)!.body).toBe('Hello Abebe,\n\nOption 1: Ethiopian Airlines\n• Price: 71250 ETB');
    });

    it('a transient failure is retried later with backoff, then succeeds; every attempt is on record', async () => {
      const n = await queueCustomerMessage();
      tg.script = [new ProviderError('TRANSIENT', 'timeout', { code: 'TIMEOUT' })];
      const t0 = soon();
      const first = await delivery.processDue(25, t0);
      expect(first.retried).toBeGreaterThanOrEqual(1);
      let row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
      expect(row).toMatchObject({ status: 'QUEUED', attempts: 1, failureKind: 'TRANSIENT', lockedAt: null });
      expect(row.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 2 * 60_000 - 1000); // backoff, not immediate

      expect((await delivery.processDue(25, new Date(t0.getTime() + 1000))).claimed).toBe(0); // not yet due
      await delivery.processDue(25, new Date(t0.getTime() + 10 * 60_000));
      row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
      expect(row).toMatchObject({ status: 'SENT', attempts: 2, failureKind: null });
      expect((await attemptsOf(n.id)).map((a) => [a.attemptNo, a.outcome, a.errorKind ?? null])).toEqual([[1, 'RETRY', 'TRANSIENT'], [2, 'SENT', null]]);
    });

    it('rate limiting waits as long as the provider asked', async () => {
      const n = await queueCustomerMessage();
      tg.script = [new ProviderError('RATE_LIMITED', 'slow down', { retryAfterMs: 45_000 })];
      const t0 = soon();
      await delivery.processDue(25, t0);
      const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
      expect(row.status).toBe('QUEUED');
      expect(row.nextAttemptAt!.getTime()).toBe(t0.getTime() + 45_000);
    });

    it('blocked recipient: FAILED at once (no retry), the chat is marked blocked, later messages are skipped, and staff are told', async () => {
      const cust = (await prisma.customer.create({ data: { fullName: `${TAG} Will Block`, phone: phone() } })).id;
      const cid = BigInt(`5${Math.floor(Math.random() * 1e12)}`);
      await prisma.telegramChat.create({ data: { customerId: cust, chatId: cid, status: 'active', isVerified: true, isActive: true, linkedAt: new Date() } });
      const n = await prisma.notification.create({ data: { type: 'PRICE_RESPONSE', customerId: cust, chatId: cid, body: 'options', status: 'QUEUED', relatedType: 'inquiry', relatedId: uuid(), idempotencyKey: `${TAG}:${randomUUID()}`, createdBy: u.agent } });
      tg.script = [new ProviderError('RECIPIENT_UNREACHABLE', 'blocked', { code: '403' })];
      const r = await delivery.processDue(25, soon());
      expect(r.failed).toBeGreaterThanOrEqual(1);

      expect(await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'FAILED', attempts: 1, failureKind: 'RECIPIENT_UNREACHABLE' });
      expect(await prisma.telegramChat.findUnique({ where: { chatId: cid } })).toMatchObject({ status: 'blocked', isActive: false });
      expect((await attemptsOf(n.id))[0]).toMatchObject({ outcome: 'FAILED', errorKind: 'RECIPIENT_UNREACHABLE', errorCode: '403' });
      expect(tg.calls).toBe(1); // no second try

      // the person who sent it hears about it, in-app
      await drain();
      expect((await staffMsgs(u.agent, n.relatedId!)).map((x) => x.type)).toEqual(['CUSTOMER_MESSAGE_FAILED']);
      // and the next message for this customer is not even attempted
      const p = { paymentId: uuid(), paymentReference: 'PAY-2026-00099', saleId: uuid(), saleReference: 'SAL-2026-00099', customerId: cust, salesAgentId: u.agent, receivedBy: u.agent, amount: '1.00', currency: 'ETB', method: 'CASH' };
      await prisma.$transaction((tx) => recordEvent(tx, { type: EVENT.PAYMENT_CONFIRMED, aggregateType: 'payments', aggregateId: p.paymentId, actorId: u.finance, payload: p }));
      await drain();
      expect((await customerMsgs({ relatedId: p.paymentId }))[0].status).toBe('SKIPPED');

      await prisma.notification.deleteMany({ where: { customerId: cust } });
      await prisma.telegramChat.deleteMany({ where: { customerId: cust } });
      await prisma.customer.delete({ where: { id: cust } });
    });

    it('a permanent error (bad request / bad credentials) fails without blocking the chat', async () => {
      const n = await queueCustomerMessage();
      tg.script = [new ProviderError('PERMANENT', 'bad request', { code: '400' })];
      await delivery.processDue(25, soon());
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'FAILED', failureKind: 'PERMANENT' });
      expect((await prisma.telegramChat.findUniqueOrThrow({ where: { chatId } })).status).toBe('active');
    });

    it('gives up after the maximum attempts, keeps the reason, and raises customer_message.failed once', async () => {
      const n = await queueCustomerMessage();
      let now = soon();
      for (let i = 1; i <= MAX_ATTEMPTS_CUSTOMER; i++) {
        tg.script = [new ProviderError('TRANSIENT', 'timeout')];
        delivery = new CustomerDeliveryService(prisma as any, registry); // time passes between attempts: the circuit has cooled down
        await delivery.processDue(25, now);
        now = new Date(now.getTime() + 7 * 3_600_000); // past the largest backoff
      }
      const row = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
      expect(row).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS_CUSTOMER, failureKind: 'TRANSIENT' });
      expect(row.error).toBeTruthy();
      expect((await attemptsOf(n.id)).at(-1)).toMatchObject({ outcome: 'FAILED' });
      expect(await eventsOf(n.id, EVENT.CUSTOMER_MESSAGE_FAILED)).toHaveLength(1);
      // a dead letter is not picked up again
      const calls = tg.calls;
      await delivery.processDue(25, new Date(now.getTime() + 86_400_000));
      expect(tg.calls).toBe(calls);
    });

    it('while Telegram is not configured, messages simply wait: nothing is claimed, failed or lost', async () => {
      const n = await queueCustomerMessage();
      tg.enabled = false;
      expect((await delivery.processDue(25, soon())).claimed).toBe(0);
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'QUEUED', attempts: 0 });
      tg.enabled = true;
      await delivery.processDue(25, soon());
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe('SENT');
    });

    it('two workers at once never send the same message twice', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 6; i++) ids.push((await queueCustomerMessage({ body: `${TAG} concurrent ${i}` })).id);
      await Promise.all([delivery.processDue(50, soon()), delivery.processDue(50, soon())]);
      await delivery.processDue(50, soon());
      const rows = await prisma.notification.findMany({ where: { id: { in: ids } } });
      expect(rows.every((r) => r.status === 'SENT' && r.attempts === 1)).toBe(true);
      expect(tg.sent.filter((m) => ids.includes(m.deliveryId))).toHaveLength(6);
    });

    it('a message abandoned mid-send by a crashed worker is taken over after the stuck timeout (and not before)', async () => {
      const n = await queueCustomerMessage();
      const t0 = new Date();
      await prisma.notification.update({ where: { id: n.id }, data: { status: 'SENDING', lockedAt: t0, attempts: 1 } });
      expect((await delivery.processDue(25, new Date(t0.getTime() + 60_000))).claimed).toBe(0);
      await delivery.processDue(25, new Date(t0.getTime() + 11 * 60_000));
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'SENT', attempts: 2 });
    });

    it('a chat that was unlinked after the message was queued: skipped, not sent', async () => {
      const cust = (await prisma.customer.create({ data: { fullName: `${TAG} Unlinked`, phone: phone() } })).id;
      const cid = BigInt(`4${Math.floor(Math.random() * 1e12)}`);
      await prisma.telegramChat.create({ data: { customerId: cust, chatId: cid, status: 'blocked', isVerified: true, isActive: false } });
      const n = await prisma.notification.create({ data: { type: 'THANK_YOU', customerId: cust, chatId: cid, body: 'hi', status: 'QUEUED', idempotencyKey: `${TAG}:${randomUUID()}` } });
      await delivery.processDue(25, soon());
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'SKIPPED', failureKind: 'CHAT_NOT_ACTIVE' });
      expect(tg.calls).toBe(0);
      await prisma.notification.deleteMany({ where: { customerId: cust } });
      await prisma.telegramChat.deleteMany({ where: { customerId: cust } });
      await prisma.customer.delete({ where: { id: cust } });
    });

    it('the circuit opens after repeated provider failures: no further calls until it cools down', async () => {
      // a fresh service instance: the shared one has a healthy breaker
      const fresh = new CustomerDeliveryService(prisma as any, registry);
      const ids: string[] = [];
      for (let i = 0; i < 8; i++) ids.push((await queueCustomerMessage()).id);
      tg.script = Array.from({ length: 8 }, () => new ProviderError('TRANSIENT', 'down'));
      await fresh.processDue(50, soon());
      expect(tg.calls).toBe(5); // the 5th consecutive failure opened the circuit; the rest were put back untouched
      const callsAfter = tg.calls;
      expect((await fresh.processDue(50, soon())).claimed).toBe(0);
      expect(tg.calls).toBe(callsAfter);
      const rows = await prisma.notification.findMany({ where: { id: { in: ids } } });
      expect(rows.filter((r) => r.attempts === 0)).toHaveLength(3); // released rows lost no attempt
      await prisma.notification.deleteMany({ where: { id: { in: ids } } });
    });

    it('an administrator can re-queue a dead letter', async () => {
      const n = await queueCustomerMessage();
      tg.script = [new ProviderError('PERMANENT', 'bad')];
      await delivery.processDue(25, soon());
      expect((await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).status).toBe('FAILED');
      expect(await delivery.retryFailed(n.id)).toBe(true);
      expect(await delivery.retryFailed(n.id)).toBe(false); // not failed any more
      await delivery.processDue(25, soon());
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: n.id } })).toMatchObject({ status: 'SENT', attempts: 1 });
    });
  });

  // ═════════════════════════ payment reminders ═════════════════════════

  describe('payment reminders (1, 4 and 7 days after the due date, max 3)', () => {
    // The scheduler is global: at a simulated future date it would also find the sales of EARLIER tests overdue.
    // Each test therefore starts from sales that no longer have a due date.
    beforeEach(async () => {
      await prisma.sale.updateMany({ where: { id: { in: saleIds } }, data: { paymentDueDate: null } });
    });
    const reminderRows = (saleId: string) => prisma.paymentReminder.findMany({ where: { saleId }, orderBy: { sequence: 'asc' } });
    const run = async (saleId: string, day: string, hour = 10) => {
      const r = await reminders.runDue(at(day, hour));
      await drain();
      return r;
    };
    /** Only this sale's outcome matters; other suites' sales may exist on the database. */
    const mine = (saleId: string) => customerMsgs({ relatedId: saleId, type: 'PAYMENT_REMINDER', channel: 'TELEGRAM' }); // the e-mail copy is checked in customer-email.e2e

    it('follows the approved cadence day by day: exactly three reminders, on days +1, +4 and +7', async () => {
      const due = addDays(today, 100);
      const sale = await newSale({ paymentDueDate: new Date(due), amountDue: 20000 });
      const sentOn: string[] = [];
      for (let k = 0; k <= 12; k++) {
        const day = addDays(due, k);
        const before = (await reminderRows(sale.id)).length;
        await run(sale.id, day);
        if ((await reminderRows(sale.id)).length > before) sentOn.push(`+${k}`);
      }
      expect(sentOn).toEqual(['+1', '+4', '+7']);

      const rows = await reminderRows(sale.id);
      expect(rows.map((r) => [r.sequence, r.remindOn.toISOString().slice(0, 10), r.status])).toEqual([
        [1, addDays(due, 1), 'SCHEDULED'],
        [2, addDays(due, 4), 'SCHEDULED'],
        [3, addDays(due, 7), 'SCHEDULED'],
      ]);
      const msgs = await mine(sale.id);
      expect(msgs.map((m) => m.idempotencyKey)).toEqual([1, 2, 3].map((n) => `payment-reminder:${sale.id}:${n}`));
      expect(msgs.every((m) => m.status === 'QUEUED' && m.chatId === chatId)).toBe(true);
      expect(msgs[0].body).toContain('20000.00 ETB');
      expect(msgs[0].body).toContain(due);
      expect(await eventsOf(sale.id, EVENT.PAYMENT_OVERDUE)).toHaveLength(3);
      // staff are told too (agent + finance), once per reminder
      expect(await staffMsgs(u.agent, sale.id)).toHaveLength(3);
      expect(await staffMsgs(u.finance, sale.id)).toHaveLength(3);
    });

    it('nothing on the due date itself; nothing for a due date in the future; nothing without a due date', async () => {
      const due = addDays(today, 200);
      const s1 = await newSale({ paymentDueDate: new Date(due) });
      await run(s1.id, due);
      expect(await reminderRows(s1.id)).toHaveLength(0);
      const s2 = await newSale({ paymentDueDate: new Date(addDays(today, 365)) });
      await run(s2.id, due);
      const s3 = await newSale();
      await run(s3.id, addDays(due, 30));
      expect(await reminderRows(s2.id)).toHaveLength(0);
      expect(await reminderRows(s3.id)).toHaveLength(0);
    });

    it('running the scheduler twice (or on two servers at once) never makes a second reminder', async () => {
      const due = addDays(today, 300);
      const sale = await newSale({ paymentDueDate: new Date(due) });
      const day = addDays(due, 1);
      await run(sale.id, day);
      await run(sale.id, day);
      await Promise.all([reminders.runDue(at(day)), reminders.runDue(at(day)), reminders.runDue(at(day))]);
      await drain();
      expect(await reminderRows(sale.id)).toHaveLength(1);
      expect(await eventsOf(sale.id, EVENT.PAYMENT_OVERDUE)).toHaveLength(1);
      expect(await mine(sale.id)).toHaveLength(1);
    });

    it('is safe to retry: the unique key refuses a duplicate reminder even if code tried', async () => {
      const due = addDays(today, 400);
      const sale = await newSale({ paymentDueDate: new Date(due) });
      await run(sale.id, addDays(due, 1));
      await expect(
        prisma.paymentReminder.create({ data: { saleId: sale.id, sequence: 1, dueDate: new Date(due), remindOn: new Date(addDays(due, 1)), outstanding: 1, currency: 'ETB', notificationKey: 'dup' } }),
      ).rejects.toThrow(/Unique constraint|uq_payment_reminders/);
      await expect(prisma.$executeRawUnsafe(`UPDATE payment_reminders SET sequence = 4 WHERE sale_id = '${sale.id}'`)).rejects.toThrow(/sequence_range/);
    });

    it('does not run at night (outside 08:00-19:00 Addis Ababa time)', async () => {
      const due = addDays(today, 500);
      const sale = await newSale({ paymentDueDate: new Date(due) });
      const r = await reminders.runDue(at(addDays(due, 1), 23));
      expect(r.outsideWindow).toBe(true);
      expect(await reminderRows(sale.id)).toHaveLength(0);
      await run(sale.id, addDays(due, 1), 9);
      expect(await reminderRows(sale.id)).toHaveLength(1);
    });

    it('missed days are not sent in a burst: after downtime, one reminder per day', async () => {
      const due = addDays(today, 600);
      const sale = await newSale({ paymentDueDate: new Date(due) });
      const late = addDays(due, 9); // the system "was down" until day +9
      await run(sale.id, late);
      await run(sale.id, late);
      expect((await reminderRows(sale.id)).map((r) => r.sequence)).toEqual([1]);
      await run(sale.id, addDays(due, 10));
      expect((await reminderRows(sale.id)).map((r) => r.sequence)).toEqual([1, 2]);
      await run(sale.id, addDays(due, 11));
      await run(sale.id, addDays(due, 12));
      expect((await reminderRows(sale.id)).map((r) => r.sequence)).toEqual([1, 2, 3]);
    });

    it('never for a cancelled or refunded sale', async () => {
      const due = addDays(today, 700);
      const a = await newSale({ paymentDueDate: new Date(due), ticketStatus: TicketStatus.CANCELLED, cancelledAt: new Date(), cancellationReason: 'x' });
      const b = await newSale({ paymentDueDate: new Date(due), ticketStatus: TicketStatus.REFUNDED });
      await run(a.id, addDays(due, 2));
      expect(await reminderRows(a.id)).toHaveLength(0);
      expect(await reminderRows(b.id)).toHaveLength(0);
    });

    it('never for a settled sale; a part-paid sale is chased for the remaining balance only', async () => {
      const due = addDays(today, 800);
      const paid = await newSale({ paymentDueDate: new Date(due), amountDue: 5000 });
      await addPayment(paid.id, 5000);
      await run(paid.id, addDays(due, 2));
      expect(await reminderRows(paid.id)).toHaveLength(0);

      const part = await newSale({ paymentDueDate: new Date(due), amountDue: 10000 });
      await addPayment(part.id, 4000);
      await run(part.id, addDays(due, 2));
      const [row] = await reminderRows(part.id);
      expect(row.outstanding.toString()).toBe('6000');
      expect((await mine(part.id))[0].body).toContain('6000.00 ETB');
    });

    it('a payment recorded but not yet confirmed holds the reminder back; it goes out once that is resolved', async () => {
      const due = addDays(today, 900);
      const sale = await newSale({ paymentDueDate: new Date(due), amountDue: 8000 });
      const pending = await addPayment(sale.id, 8000, 'PENDING');
      await run(sale.id, addDays(due, 2));
      expect(await reminderRows(sale.id)).toHaveLength(0); // the customer already paid; finance has not confirmed
      await prisma.$executeRawUnsafe(`UPDATE payments SET status = 'FAILED', status_reason = 'bounced' WHERE id = '${pending.id}'`);
      await run(sale.id, addDays(due, 3));
      expect(await reminderRows(sale.id)).toHaveLength(1);
    });

    it('STOPS immediately when a payment settles the sale: the queued reminder is cancelled and the history says why', async () => {
      const due = addDays(today, 1000);
      const sale = await newSale({ paymentDueDate: new Date(due), amountDue: 3000 });
      await run(sale.id, addDays(due, 1));
      expect((await mine(sale.id))[0].status).toBe('QUEUED');

      // finance confirms the full payment: the confirmation event reaches the orchestrator
      const p = await addPayment(sale.id, 3000);
      await prisma.$transaction((tx) =>
        recordEvent(tx, {
          type: EVENT.PAYMENT_CONFIRMED,
          aggregateType: 'payments',
          aggregateId: p.id,
          actorId: u.finance,
          dedupeKey: `payment.confirmed:${p.id}`,
          payload: { paymentId: p.id, paymentReference: p.paymentReference, saleId: sale.id, saleReference: sale.reference, customerId, salesAgentId: u.agent, receivedBy: u.agent, amount: '3000.00', currency: 'ETB', method: 'CASH' },
        }),
      );
      await drain();

      const [msg] = await mine(sale.id);
      expect(msg).toMatchObject({ status: 'CANCELLED', failureKind: 'SETTLED' });
      expect((await reminderRows(sale.id))[0]).toMatchObject({ status: 'SKIPPED', skipReason: 'SETTLED' });
      await delivery.processDue(25, soon());
      expect(tg.sent.filter((m) => m.body.includes(sale.reference))).toHaveLength(1); // only the thank-you, never the reminder
      expect(tg.sent.find((m) => m.body.includes(sale.reference))!.body).toMatch(/Payment received/);
      // and the scheduler never reminds again
      await run(sale.id, addDays(due, 4));
      await run(sale.id, addDays(due, 7));
      expect(await reminderRows(sale.id)).toHaveLength(1);
    });

    it('a partial confirmation does not stop the reminders: money is still owed', async () => {
      const due = addDays(today, 1100);
      const sale = await newSale({ paymentDueDate: new Date(due), amountDue: 9000 });
      await run(sale.id, addDays(due, 1));
      const p = await addPayment(sale.id, 2000);
      await prisma.$transaction((tx) =>
        recordEvent(tx, { type: EVENT.PAYMENT_CONFIRMED, aggregateType: 'payments', aggregateId: p.id, actorId: u.finance, dedupeKey: `payment.confirmed:${p.id}`, payload: { paymentId: p.id, paymentReference: p.paymentReference, saleId: sale.id, saleReference: sale.reference, customerId, salesAgentId: u.agent, receivedBy: u.agent, amount: '2000.00', currency: 'ETB', method: 'CASH' } }),
      );
      await drain();
      expect((await mine(sale.id))[0].status).toBe('QUEUED');
      await run(sale.id, addDays(due, 4));
      expect(await reminderRows(sale.id)).toHaveLength(2);
      expect((await reminderRows(sale.id))[1].outstanding.toString()).toBe('7000');
    });

    it('delivery-time guard: a reminder queued earlier is NOT sent if the sale was settled or cancelled in the meantime', async () => {
      const due = addDays(today, 1200);
      const settled = await newSale({ paymentDueDate: new Date(due), amountDue: 1000 });
      const cancelled = await newSale({ paymentDueDate: new Date(due), amountDue: 1000 });
      await run(settled.id, addDays(due, 1));
      await run(cancelled.id, addDays(due, 1));
      // settled / cancelled without any event reaching the orchestrator (e.g. a direct back-office change)
      await addPayment(settled.id, 1000);
      await prisma.sale.update({ where: { id: cancelled.id }, data: { ticketStatus: TicketStatus.CANCELLED, cancelledAt: new Date(), cancellationReason: 'customer cancelled' } });
      await delivery.processDue(25, soon());
      expect((await mine(settled.id))[0]).toMatchObject({ status: 'CANCELLED', failureKind: 'SETTLED' });
      expect((await mine(cancelled.id))[0]).toMatchObject({ status: 'CANCELLED', failureKind: 'CLOSED_SALE' });
      expect(tg.sent.filter((m) => m.body.includes(settled.reference) || m.body.includes(cancelled.reference))).toHaveLength(0);
      expect((await reminderRows(settled.id))[0].status).toBe('SKIPPED');
    });

    it('delivery-time guard: while a payment awaits confirmation the reminder is postponed (no attempt used), then sent', async () => {
      const due = addDays(today, 1300);
      const sale = await newSale({ paymentDueDate: new Date(due), amountDue: 4000 });
      await run(sale.id, addDays(due, 1));
      const pending = await addPayment(sale.id, 4000, 'PENDING');
      const t0 = soon();
      await delivery.processDue(25, t0);
      let [m] = await mine(sale.id);
      expect(m).toMatchObject({ status: 'QUEUED', attempts: 0 });
      expect(m.nextAttemptAt!.getTime()).toBeGreaterThan(t0.getTime() + 5 * 3_600_000);
      expect(tg.sent.filter((x) => x.body.includes(sale.reference))).toHaveLength(0);
      await prisma.$executeRawUnsafe(`UPDATE payments SET status = 'FAILED', status_reason = 'bounced' WHERE id = '${pending.id}'`);
      await delivery.processDue(25, new Date(t0.getTime() + 7 * 3_600_000));
      [m] = await mine(sale.id);
      expect(m.status).toBe('SENT');
    });

    it('records the reminder history together with delivery status (sent, failed, skipped)', async () => {
      const due = addDays(today, 1400);
      const sale = await newSale({ paymentDueDate: new Date(due), amountDue: 2000 });
      await run(sale.id, addDays(due, 1));
      await delivery.processDue(25, soon());
      let h = (await reminders.historyFor(sale.id)).data;
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ sequence: 1, dueDate: due, remindOn: addDays(due, 1), outstanding: '2000.00', currency: 'ETB', status: 'SENT', delivery: { status: 'SENT', attempts: 1 } });

      await run(sale.id, addDays(due, 4));
      tg.script = [new ProviderError('PERMANENT', 'bad')];
      await delivery.processDue(25, soon());
      h = (await reminders.historyFor(sale.id)).data;
      expect(h.map((x) => x.status)).toEqual(['SENT', 'FAILED']);
      expect(h[1].delivery).toMatchObject({ status: 'FAILED', failureKind: 'PERMANENT' });
    });

    it('a customer without Telegram: the reminder is recorded and visibly SKIPPED, nothing is sent', async () => {
      const due = addDays(today, 1500);
      const sale = await newSale({ customerId: noChatCustomerId, paymentDueDate: new Date(due) });
      await run(sale.id, addDays(due, 1));
      expect((await reminders.historyFor(sale.id)).data[0]).toMatchObject({ sequence: 1, status: 'SKIPPED', skipReason: 'NO_LINKED_CHAT' });
      await delivery.processDue(25, soon());
      expect(tg.calls).toBe(0);
    });

    it('the due date cannot precede the sale date (database rule)', async () => {
      await expect(newSale({ saleDate: new Date('2026-06-10'), paymentDueDate: new Date('2026-06-01') })).rejects.toThrow(/payment_due_not_before_sale/);
    });
  });

  // ═════════════════════════ follow-ups due ═════════════════════════

  describe('inquiry follow-ups due', () => {
    const inquiry = async (over: Record<string, unknown> = {}) => {
      const i = await prisma.inquiry.create({
        data: { reference: `INQ-T-${randomUUID().slice(0, 8)}`, customerId, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: new Date('2027-01-01'), adults: 1, channel: 'phone', assignedTo: u.agent, createdBy: u.manager, status: 'IN_PROGRESS', ...over } as any,
      });
      inquiryIds.push(i.id);
      return i;
    };

    it('announces a due follow-up to its owner exactly once, however often it runs', async () => {
      const now = new Date();
      const i = await inquiry({ nextFollowUpAt: new Date(now.getTime() - 3_600_000) });
      await followUps.runDue(now);
      await followUps.runDue(now);
      await followUps.runDue(new Date(now.getTime() + 300_000));
      await drain();
      expect(await eventsOf(i.id, EVENT.INQUIRY_FOLLOW_UP_DUE)).toHaveLength(1);
      expect((await staffMsgs(u.agent, i.id)).map((n) => n.type)).toEqual(['INQUIRY_FOLLOW_UP']);
    });

    it('a rescheduled follow-up is announced again for its new time', async () => {
      const now = new Date();
      const i = await inquiry({ nextFollowUpAt: new Date(now.getTime() - 7_200_000) });
      await followUps.runDue(now);
      await prisma.inquiry.update({ where: { id: i.id }, data: { nextFollowUpAt: new Date(now.getTime() - 60_000) } });
      await followUps.runDue(now);
      expect(await eventsOf(i.id, EVENT.INQUIRY_FOLLOW_UP_DUE)).toHaveLength(2);
    });

    it('not yet due, unassigned, finished, or long overdue follow-ups are not announced', async () => {
      const now = new Date();
      const future = await inquiry({ nextFollowUpAt: new Date(now.getTime() + 3_600_000) });
      const unassigned = await inquiry({ assignedTo: null, status: 'NEW', nextFollowUpAt: new Date(now.getTime() - 60_000) });
      const closed = await inquiry({ status: 'CLOSED', nextFollowUpAt: new Date(now.getTime() - 60_000) });
      const cancelled = await inquiry({ status: 'CANCELLED', nextFollowUpAt: new Date(now.getTime() - 60_000) });
      const stale = await inquiry({ nextFollowUpAt: new Date(now.getTime() - 30 * 86_400_000) });
      await followUps.runDue(now);
      for (const i of [future, unassigned, closed, cancelled, stale]) expect(await eventsOf(i.id)).toHaveLength(0);
    });
  });

  // ═════════════════════════ customer follow-up e-mail (24 h, unanswered) ═════════════════════════

  describe('inquiry follow-up e-mail to the customer (24 h after submission, still unanswered, not converted)', () => {
    let custFollowUps: CustomerFollowUpsService;
    let emailCustomer: string;
    const mine: string[] = [];
    const H = 3_600_000;
    const inquiry = async (createdAt: Date, over: Record<string, unknown> = {}) => {
      const i = await prisma.inquiry.create({
        data: { reference: `INQ-F-${randomUUID().slice(0, 8)}`, customerId: emailCustomer, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: new Date('2027-01-01'), adults: 1, channel: 'phone', assignedTo: u.agent, createdBy: u.manager, status: 'IN_PROGRESS', createdAt, ...over } as any,
      });
      mine.push(i.id);
      return i;
    };
    const followUpRows = (inquiryId: string) => customerMsgs({ relatedId: inquiryId, type: 'INQUIRY_FOLLOW_UP' });

    beforeAll(async () => {
      custFollowUps = app.get(CustomerFollowUpsService);
      emailCustomer = (await prisma.customer.create({ data: { fullName: `${TAG} Mail Customer`, phone: phone(), email: `${TAG}-cust@example.com` } })).id;
    });
    beforeEach(async () => {
      await prisma.notification.updateMany({ where: { customerId: emailCustomer, status: { in: ['QUEUED', 'SENDING'] } }, data: { status: 'CANCELLED', lockedAt: null } });
    });
    afterAll(async () => {
      const n = await prisma.notification.findMany({ where: { customerId: emailCustomer }, select: { id: true } });
      await prisma.deliveryAttempt.deleteMany({ where: { targetId: { in: n.map((x) => x.id) } } });
      await prisma.notification.deleteMany({ where: { customerId: emailCustomer } });
      await prisma.$executeRaw`DELETE FROM domain_events WHERE payload->>'customerId' = ${emailCustomer}`;
      const sales = await prisma.sale.findMany({ where: { customerId: emailCustomer }, select: { id: true } });
      await prisma.sale.deleteMany({ where: { id: { in: sales.map((s) => s.id) } } });
      await prisma.inquiry.deleteMany({ where: { id: { in: mine } } });
      await prisma.telegramChat.deleteMany({ where: { customerId: emailCustomer } });
      await prisma.customer.delete({ where: { id: emailCustomer } });
    });

    it('24 h after submission an unanswered inquiry gets ONE follow-up e-mail, however often the job runs', async () => {
      const now = new Date();
      const i = await inquiry(new Date(now.getTime() - 25 * H));
      await custFollowUps.runDue(now);
      await custFollowUps.runDue(now);
      await custFollowUps.runDue(new Date(now.getTime() + 5 * 60_000));
      await drain();
      await drain();
      expect(await eventsOf(i.id, EVENT.INQUIRY_CUSTOMER_FOLLOW_UP)).toHaveLength(1);
      const rows = await followUpRows(i.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ channel: 'EMAIL', status: 'QUEUED', emailTemplate: 'inquiry_follow_up', relatedType: 'inquiries' });
      expect(rows[0].body).toContain(i.reference);
      expect(rows[0].body).not.toContain('options we shared'); // nobody has answered yet
      expect((await staffMsgs(u.agent, i.id)).filter((n) => n.type === 'INQUIRY_FOLLOW_UP')).toHaveLength(0); // customer-only

      const r = await delivery.processDue(500, soon());
      expect(r.sent).toBeGreaterThanOrEqual(1);
      expect(mail.sent.filter((m) => m.deliveryId === rows[0].id)).toHaveLength(1);
      expect(mail.sent.find((m) => m.deliveryId === rows[0].id)).toMatchObject({ address: `${TAG}-cust@example.com`, format: 'html' });
      await delivery.processDue(500, soon());
      expect(mail.sent.filter((m) => m.deliveryId === rows[0].id)).toHaveLength(1);
    });

    it('is not sent before 24 h, after the 72 h window, or for an answered, converted, closed or cancelled inquiry', async () => {
      const now = new Date();
      const young = await inquiry(new Date(now.getTime() - 23 * H));
      const old = await inquiry(new Date(now.getTime() - 80 * H));
      const answered = await inquiry(new Date(now.getTime() - 25 * H), { respondedAt: new Date(now.getTime() - 2 * H) });
      const responseSent = await inquiry(new Date(now.getTime() - 25 * H), { status: 'RESPONSE_SENT' });
      const converted = await inquiry(new Date(now.getTime() - 25 * H), { status: 'PRICE_CONFIRMED' });
      await newSale({ customerId: emailCustomer, inquiryId: converted.id });
      await prisma.inquiry.update({ where: { id: converted.id }, data: { status: 'CONVERTED_TO_SALE' } });
      const closed = await inquiry(new Date(now.getTime() - 25 * H), { status: 'CLOSED' });
      const cancelled = await inquiry(new Date(now.getTime() - 25 * H), { status: 'CANCELLED' });
      const withSale = await inquiry(new Date(now.getTime() - 25 * H), { status: 'PRICE_CONFIRMED' });
      await newSale({ customerId: emailCustomer, inquiryId: withSale.id });
      await custFollowUps.runDue(now);
      for (const i of [young, old, answered, responseSent, converted, closed, cancelled, withSale]) {
        expect([i.reference, (await eventsOf(i.id, EVENT.INQUIRY_CUSTOMER_FOLLOW_UP)).length]).toEqual([i.reference, 0]);
      }
    });

    it.each([
      ['answered', { respondedAt: new Date(), status: 'RESPONSE_SENT' }, 'ANSWERED'],
      ['converted', 'convert', 'CONVERTED'],
      ['closed', { status: 'CLOSED' }, 'ANSWERED'],
    ])('an inquiry %s after the e-mail was queued: the e-mail is cancelled, not sent', async (_label, change, reason) => {
      const now = new Date();
      const i = await inquiry(new Date(now.getTime() - 25 * H));
      await custFollowUps.runDue(now);
      await drain();
      const [row] = await followUpRows(i.id);
      expect(row.status).toBe('QUEUED');
      if (change === 'convert') {
        await newSale({ customerId: emailCustomer, inquiryId: i.id });
        await prisma.inquiry.update({ where: { id: i.id }, data: { status: 'CONVERTED_TO_SALE' } });
      } else await prisma.inquiry.update({ where: { id: i.id }, data: change as any });
      await delivery.processDue(500, soon());
      expect(await prisma.notification.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ status: 'CANCELLED', failureKind: reason });
      expect(mail.sent.filter((m) => m.deliveryId === row.id)).toHaveLength(0);
    });

    it('while e-mail is not configured, nothing is queued to send (a visible SKIPPED row), so nothing floods out when it is switched on', async () => {
      const now = new Date();
      const i = await inquiry(new Date(now.getTime() - 25 * H));
      mail.enabled = false;
      await custFollowUps.runDue(now);
      await drain();
      const [row] = await followUpRows(i.id);
      expect(row).toMatchObject({ status: 'SKIPPED', failureKind: 'EMAIL_NOT_CONFIGURED' });
      mail.enabled = true;
      await delivery.processDue(500, soon());
      expect(mail.sent.filter((m) => m.deliveryId === row.id)).toHaveLength(0);
    });

    it('an e-mail that cannot be rendered does not stop the event: staff notification and Telegram message still go, the event is DONE', async () => {
      const chat = BigInt(`5${Math.floor(Math.random() * 1e12)}`);
      await prisma.telegramChat.create({ data: { customerId: emailCustomer, chatId: chat, telegramUserId: chat + 1n, status: 'active', isVerified: true, isActive: true, linkedAt: new Date() } });
      const templates = await import('./email/email-templates');
      const spy = jest.spyOn(templates, 'renderEmail').mockImplementation(() => {
        throw new Error('template exploded');
      });
      const paymentId = uuid();
      try {
        const p = { paymentId, paymentReference: 'PAY-2026-00091', saleId: uuid(), saleReference: 'SAL-2026-00091', customerId: emailCustomer, salesAgentId: u.agent, receivedBy: u.agent, amount: '100.00', currency: 'ETB', method: 'CASH' };
        await prisma.$transaction((tx) => recordEvent(tx, { type: EVENT.PAYMENT_CONFIRMED, aggregateType: 'payments', aggregateId: paymentId, actorId: u.finance, payload: p }));
        await drain();
      } finally {
        spy.mockRestore();
      }
      const [ev] = await eventsOf(paymentId, EVENT.PAYMENT_CONFIRMED);
      expect(ev).toMatchObject({ status: 'DONE', attempts: 1 });
      const rows = await customerMsgs({ relatedId: paymentId });
      expect(rows.map((r) => `${r.channel}/${r.status}/${r.failureKind ?? ''}`).sort()).toEqual(['EMAIL/SKIPPED/RENDER_FAILED', 'TELEGRAM/QUEUED/']);
      expect((await staffMsgs(u.agent, paymentId)).length).toBeGreaterThanOrEqual(1);
    });
  });

  // ═════════════════════════ staff preferences and external channels ═════════════════════════

  describe('staff notification preferences', () => {
    const smtpOn = () => ((config as any).smtp = { enabled: true, host: 'x', port: 587, secure: false, from: 'a@b.co' });
    const smtpOff = () => ((config as any).smtp = { enabled: false, port: 587, secure: false });
    const telegramOn = () => ((config as any).telegram = { ...config.telegram, enabled: true, mode: 'polling', botUsername: 'bot' });
    const telegramOff = () => ((config as any).telegram = { ...config.telegram, enabled: false, mode: 'off' });
    afterEach(() => {
      smtpOff();
      telegramOff();
    });

    it('in-app is always on: with nothing enabled a user gets in-app only, and the core workflow does not need any external channel', async () => {
      const id = uuid();
      const r = await notifications.publish({ type: 'NEW_CUSTOMER', title: 'T', message: 'M', eventKey: `${TAG}:k:${id}`, userIds: [u.agent], relatedType: 'customers', relatedId: id });
      expect(r.created).toBe(1);
      expect((await staffMsgs(u.agent, id)).map((n) => [n.channel, n.status])).toEqual([['IN_APP', 'SENT']]);
      const p = await preferences.get(u.agent);
      expect(p.inApp).toMatchObject({ defaultEnabled: true });
    });

    it('can only be turned on when the channel exists and (for Telegram) the account is linked', async () => {
      await expect(preferences.update(u.agent, [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: true }] as any)).rejects.toMatchObject({ response: { code: 'CHANNEL_NOT_AVAILABLE' } });
      telegramOn();
      await expect(preferences.update(u.agent, [{ type: 'NEW_SALE', channel: 'TELEGRAM', enabled: true }] as any)).rejects.toMatchObject({ response: { code: 'TELEGRAM_NOT_LINKED' } });
      telegramOff();
      await expect(preferences.update(u.agent, [{ type: 'NEW_SALE', channel: 'TELEGRAM', enabled: true }] as any)).rejects.toMatchObject({ response: { code: 'CHANNEL_NOT_AVAILABLE' } });
      expect(await prisma.notificationPreference.count({ where: { userId: u.agent } })).toBe(0);
    });

    it('opting into e-mail adds an e-mail copy ONLY for that person and type; others and other types stay in-app only', async () => {
      smtpOn();
      await preferences.update(u.agent, [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: true }] as any);
      const id = uuid();
      await notifications.publish({ type: 'NEW_SALE', title: 'New sale', message: 'SAL-1', eventKey: `${TAG}:s:${id}`, userIds: [u.agent, u.agent2], relatedId: id });
      await notifications.publish({ type: 'NEW_INQUIRY', title: 'Other type', message: 'x', eventKey: `${TAG}:i:${id}`, userIds: [u.agent], relatedId: id });
      const mine = (await staffMsgs(u.agent, id)).map((n) => `${n.type}/${n.channel}/${n.status}`).sort();
      expect(mine).toEqual(['NEW_INQUIRY/IN_APP/SENT', 'NEW_SALE/EMAIL/PENDING', 'NEW_SALE/IN_APP/SENT']);
      expect((await staffMsgs(u.agent2, id)).map((n) => n.channel)).toEqual(['IN_APP']);
      await prisma.notificationPreference.deleteMany({ where: { userId: u.agent } });
    });

    it('delivers the e-mail copy through the provider to the user\'s address, and records the attempt', async () => {
      smtpOn();
      await preferences.update(u.agent, [{ type: 'PAYMENT_CONFIRMED', channel: 'EMAIL', enabled: true }] as any);
      const id = uuid();
      await notifications.publish({ type: 'PAYMENT_CONFIRMED', title: 'Payment confirmed: PAY-1', message: 'PAY-1: 100 ETB was confirmed.', eventKey: `${TAG}:m:${id}`, userIds: [u.agent], relatedId: id });
      const r = await notifications.processDue(200, soon());
      expect(r.sent).toBeGreaterThanOrEqual(1);
      expect(mail.sent.at(-1)).toMatchObject({ channel: 'EMAIL', address: `${TAG}-agent@test.local`, title: 'Payment confirmed: PAY-1', body: expect.stringContaining('PAY-1: 100 ETB was confirmed.'), format: 'html' }); // admin-alert template
      const row = (await staffMsgs(u.agent, id)).find((n) => n.channel === 'EMAIL')!;
      expect(row).toMatchObject({ status: 'SENT', attempts: 1 });
      expect(await attemptsOf(row.id)).toEqual([expect.objectContaining({ outcome: 'SENT', channel: 'EMAIL', provider: 'fake' })]);
      await prisma.notificationPreference.deleteMany({ where: { userId: u.agent } });
    });

    it('e-mail failures: a rejected mailbox fails without retry; a timeout retries with backoff', async () => {
      smtpOn();
      await preferences.update(u.agent, [{ type: 'REFUND_ISSUED', channel: 'EMAIL', enabled: true }] as any);
      const a = uuid();
      await notifications.publish({ type: 'REFUND_ISSUED', title: 'R1', message: 'm', eventKey: `${TAG}:r1:${a}`, userIds: [u.agent], relatedId: a });
      mail.script = [new ProviderError('RECIPIENT_UNREACHABLE', 'mailbox unknown', { code: '550' })];
      await notifications.processDue(200, soon());
      const dead = (await staffMsgs(u.agent, a)).find((n) => n.channel === 'EMAIL')!;
      expect(dead).toMatchObject({ status: 'FAILED', attempts: 1, failureKind: 'RECIPIENT_UNREACHABLE', nextAttemptAt: null });

      const b = uuid();
      await notifications.publish({ type: 'REFUND_ISSUED', title: 'R2', message: 'm', eventKey: `${TAG}:r2:${b}`, userIds: [u.agent], relatedId: b });
      mail.script = [new ProviderError('TRANSIENT', 'timeout', { code: 'ETIMEDOUT' })];
      const t0 = new Date();
      await notifications.processDue(200, t0);
      const retrying = (await staffMsgs(u.agent, b)).find((n) => n.channel === 'EMAIL')!;
      expect(retrying).toMatchObject({ status: 'FAILED', attempts: 1, failureKind: 'TRANSIENT' });
      expect(retrying.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 2 * 60_000 - 1000);
      await prisma.notificationPreference.deleteMany({ where: { userId: u.agent } });
    });

    it('while the e-mail provider is not configured the copies wait (PENDING); nothing is failed', async () => {
      smtpOn();
      await preferences.update(u.agent, [{ type: 'NEW_CUSTOMER', channel: 'EMAIL', enabled: true }] as any);
      const id = uuid();
      await notifications.publish({ type: 'NEW_CUSTOMER', title: 'T', message: 'm', eventKey: `${TAG}:w:${id}`, userIds: [u.agent], relatedId: id });
      mail.enabled = false;
      await notifications.processDue(200, soon());
      expect((await staffMsgs(u.agent, id)).find((n) => n.channel === 'EMAIL')).toMatchObject({ status: 'PENDING', attempts: 0 });
      mail.enabled = true;
      await notifications.processDue(200, soon());
      expect((await staffMsgs(u.agent, id)).find((n) => n.channel === 'EMAIL')!.status).toBe('SENT');
      await prisma.notificationPreference.deleteMany({ where: { userId: u.agent } });
    });

    it('preferences can be switched off again; unknown input is refused', async () => {
      smtpOn();
      await preferences.update(u.agent2, [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: true }, { type: 'NEW_INQUIRY', channel: 'EMAIL', enabled: true }] as any);
      await preferences.update(u.agent2, [{ type: 'NEW_SALE', channel: 'EMAIL', enabled: false }] as any);
      expect((await preferences.get(u.agent2)).preferences).toEqual([{ type: 'NEW_INQUIRY', channel: 'EMAIL', enabled: true }]);
      expect(await prisma.notificationPreference.count({ where: { userId: u.agent2, channel: 'IN_APP' as any } })).toBe(0);
      await expect(prisma.$executeRawUnsafe(`INSERT INTO notification_preferences (id, user_id, type, channel, enabled, updated_at) VALUES (gen_random_uuid(), '${u.agent2}', 'NEW_SALE', 'IN_APP', true, now())`)).rejects.toThrow(/external_only/);
      await prisma.notificationPreference.deleteMany({ where: { userId: u.agent2 } });
    });

    it('the masked e-mail hint never shows the full address', async () => {
      expect((await preferences.get(u.agent)).channels.email.address).toMatch(/^.\*\*\*@test\.local$/);
    });
  });

  // ═════════════════════════ Telegram linking and inbound ═════════════════════════

  describe('Telegram linking (staff and customers) and inbound updates', () => {
    const update = (text: string, from: bigint, chat = from, id = Math.floor(Math.random() * 1e9)) => ({
      update_id: id,
      message: { message_id: 1, chat: { id: Number(chat), type: 'private' }, from: { id: Number(from), is_bot: false, username: 'someone', first_name: 'Some' }, text },
    });
    const freshTg = () => BigInt(`3${Math.floor(Math.random() * 1e12)}`);

    it('a staff member links Telegram with a one-time token that is stored hashed and expires', async () => {
      (config as any).telegram = { ...config.telegram, enabled: true, mode: 'polling', botUsername: 'TestBot' };
      const issued = await staffLinks.issue(u.agent);
      expect(issued.token).toMatch(/^staff_[A-Za-z0-9_-]{43}$/);
      expect(issued.deepLink).toBe(`https://t.me/TestBot?start=${issued.token}`);
      const stored = await prisma.staffTelegramLink.findUniqueOrThrow({ where: { userId: u.agent } });
      expect(stored.tokenHash).toBe(sha(issued.token));
      expect(JSON.stringify(stored)).not.toContain(issued.token); // never the raw token

      const tgUser = freshTg();
      await handler.handle(update(`/start ${issued.token}`, tgUser));
      expect(botReplies.at(-1)).toEqual([tgUser.toString(), REPLIES.staffLinked]);
      const linked = await prisma.staffTelegramLink.findUniqueOrThrow({ where: { userId: u.agent } });
      expect(linked).toMatchObject({ chatId: tgUser, telegramUserId: tgUser, tokenHash: null, tokenExpiresAt: null });
      expect((await staffLinks.status(u.agent)).linked).toBe(true);

      // single use
      await handler.handle(update(`/start ${issued.token}`, freshTg()));
      expect(botReplies.at(-1)![1]).toBe(REPLIES.invalidLink);
    });

    it('a linked staff member can opt into Telegram copies, which are delivered to their chat; unlinking turns them off', async () => {
      (config as any).telegram = { ...config.telegram, enabled: true, mode: 'polling', botUsername: 'TestBot' };
      await preferences.update(u.agent, [{ type: 'PAYMENT_RECEIVED', channel: 'TELEGRAM', enabled: true }] as any);
      const id = uuid();
      await notifications.publish({ type: 'PAYMENT_RECEIVED', title: 'Awaiting confirmation', message: 'PAY-7', eventKey: `${TAG}:tg:${id}`, userIds: [u.agent], relatedId: id });
      await notifications.processDue(200, soon());
      const link = await prisma.staffTelegramLink.findUniqueOrThrow({ where: { userId: u.agent } });
      expect(tg.sent.at(-1)).toMatchObject({ channel: 'TELEGRAM', address: link.chatId!.toString(), body: expect.stringContaining('Awaiting confirmation'), format: 'html' });

      await preferences.unlinkTelegram(u.agent);
      expect((await staffLinks.status(u.agent)).linked).toBe(false);
      expect(await prisma.notificationPreference.count({ where: { userId: u.agent, channel: 'TELEGRAM' } })).toBe(0);
      const id2 = uuid();
      await notifications.publish({ type: 'PAYMENT_RECEIVED', title: 'again', message: 'PAY-8', eventKey: `${TAG}:tg2:${id2}`, userIds: [u.agent], relatedId: id2 });
      expect((await staffMsgs(u.agent, id2)).map((n) => n.channel)).toEqual(['IN_APP']);
    });

    it('an expired or unknown staff token is refused with a friendly reply', async () => {
      (config as any).telegram = { ...config.telegram, enabled: true, mode: 'polling', botUsername: 'TestBot' };
      const t = await staffLinks.issue(u.agent2);
      await prisma.staffTelegramLink.update({ where: { userId: u.agent2 }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
      await handler.handle(update(`/start ${t.token}`, freshTg()));
      expect(botReplies.at(-1)![1]).toBe(REPLIES.expiredLink);
      await handler.handle(update(`/start staff_${'x'.repeat(43)}`, freshTg()));
      expect(botReplies.at(-1)![1]).toBe(REPLIES.invalidLink);
    });

    it('a Telegram account that belongs to a customer can never become a staff chat', async () => {
      (config as any).telegram = { ...config.telegram, enabled: true, mode: 'polling', botUsername: 'TestBot' };
      const t = await staffLinks.issue(u.agent2);
      await handler.handle(update(`/start ${t.token}`, chatId)); // the customer's own Telegram
      expect(botReplies.at(-1)![1]).toBe(REPLIES.alreadyLinked);
      expect((await staffLinks.status(u.agent2)).linked).toBe(false);
    });

    it('a customer links with the token staff issued (existing verification); the same token cannot be used twice', async () => {
      const cust = (await prisma.customer.create({ data: { fullName: `${TAG} To Link`, phone: phone() } })).id;
      const link = await chats.link(cust, { id: u.agent, role: 'SALES_AGENT' as any });
      const tgUser = freshTg();
      await handler.handle(update(`/start ${link.token}`, tgUser));
      expect(botReplies.at(-1)).toEqual([tgUser.toString(), REPLIES.customerLinked]);
      expect(await prisma.telegramChat.findFirstOrThrow({ where: { customerId: cust } })).toMatchObject({ chatId: tgUser, isVerified: true, isActive: true, status: 'active' });
      await handler.handle(update(`/start ${link.token}`, freshTg()));
      expect(botReplies.at(-1)![1]).toBe(REPLIES.invalidLink);
      await prisma.telegramChat.deleteMany({ where: { customerId: cust } });
      await prisma.customer.delete({ where: { id: cust } });
    });

    it('text from a linked customer is stored for the agents; a stranger is kept as a contact and asked for a phone number (CR-002)', async () => {
      await handler.handle(update(`${TAG} Can I change my seat?`, chatId));
      expect((await prisma.incomingMessage.findMany({ where: { customerId } })).map((m) => m.text)).toContain(`${TAG} Can I change my seat?`);
      const n = botReplies.length;
      const stranger = freshTg();
      await handler.handle(update('hello?', stranger));
      expect(botReplies.length).toBe(n + 1);
      expect(botReplies.at(-1)![1]).toBe(REPLIES.contactReceived);
      expect(await prisma.telegramContact.count({ where: { chatId: stranger } })).toBe(1);
      expect(await prisma.incomingMessage.findMany({ where: { chatId: stranger } })).toMatchObject([{ text: 'hello?', customerId: null }]);
      await prisma.incomingMessage.deleteMany({ where: { chatId: stranger } });
      await prisma.telegramContact.deleteMany({ where: { chatId: stranger } });
    });

    it('a customer who blocks the bot is marked unreachable immediately, so nothing more is sent', async () => {
      const cust = (await prisma.customer.create({ data: { fullName: `${TAG} Leaves`, phone: phone() } })).id;
      const cid = freshTg();
      await prisma.telegramChat.create({ data: { customerId: cust, chatId: cid, status: 'active', isVerified: true, isActive: true } });
      await handler.handle({ update_id: Math.floor(Math.random() * 1e9), my_chat_member: { chat: { id: Number(cid), type: 'private' }, new_chat_member: { status: 'kicked' } } });
      expect(await prisma.telegramChat.findUniqueOrThrow({ where: { chatId: cid } })).toMatchObject({ status: 'blocked', isActive: false });
      await prisma.telegramChat.deleteMany({ where: { customerId: cust } });
      await prisma.customer.delete({ where: { id: cust } });
    });
  });

  describe('inbound updates are stored first, de-duplicated, then processed', () => {
    const newId = () => {
      const id = String(9_000_000_000 + Math.floor(Math.random() * 1e9));
      inboundIds.push(id);
      return id;
    };

    it('replays of the same update are dropped; processing marks it PROCESSED', async () => {
      const id = newId();
      const payload = { update_id: Number(id), message: { message_id: 1, chat: { id: Number(chatId), type: 'private' }, from: { id: Number(chatId), is_bot: false }, text: `${TAG} via inbound` } };
      expect(await inbound.receive(id, payload)).toBe(true);
      expect(await inbound.receive(id, payload)).toBe(false);
      expect(await prisma.inboundWebhookEvent.count({ where: { externalId: id } })).toBe(1);
      const r = await inbound.processDue(500);
      expect(r.processed).toBeGreaterThanOrEqual(1);
      expect(await prisma.inboundWebhookEvent.findFirstOrThrow({ where: { externalId: id } })).toMatchObject({ status: 'PROCESSED', attempts: 1, lastError: null });
      expect((await prisma.incomingMessage.findMany({ where: { customerId } })).filter((m) => m.text === `${TAG} via inbound`)).toHaveLength(1);
      await inbound.processDue(500);
      expect((await prisma.incomingMessage.findMany({ where: { customerId } })).filter((m) => m.text === `${TAG} via inbound`)).toHaveLength(1); // never twice
    });

    it('a handler failure is retried and finally marked FAILED, with the (redacted) reason', async () => {
      const id = newId();
      await inbound.receive(id, { update_id: Number(id), message: { message_id: 1, chat: { id: 1, type: 'private' }, from: { id: 1, is_bot: false }, text: 'x' } });
      const spy = jest.spyOn(handler, 'handle').mockRejectedValue(new Error('db down password=hunter2'));
      for (let i = 0; i < 6; i++) await inbound.processDue(500);
      spy.mockRestore();
      const row = await prisma.inboundWebhookEvent.findFirstOrThrow({ where: { externalId: id } });
      expect(row.status).toBe('FAILED');
      expect(row.attempts).toBe(5);
      expect(row.lastError).toBeTruthy();
      expect(row.lastError).not.toContain('hunter2');
    });

    it('processed updates are purged after the retention period; unprocessed ones are kept', async () => {
      const old = newId();
      const fresh = newId();
      await inbound.receive(old, { update_id: Number(old) });
      await inbound.receive(fresh, { update_id: Number(fresh) });
      await prisma.inboundWebhookEvent.updateMany({ where: { externalId: old }, data: { status: 'PROCESSED', processedAt: new Date(Date.now() - 30 * 86_400_000) } });
      await inbound.purge();
      expect(await prisma.inboundWebhookEvent.count({ where: { externalId: old } })).toBe(0);
      expect(await prisma.inboundWebhookEvent.count({ where: { externalId: fresh } })).toBe(1);
    });
  });

  describe('the webhook endpoint (production mode)', () => {
    const SECRET = 'a-very-long-webhook-secret-123';
    const post = (body: unknown, secret: string | null = SECRET) =>
      fetch(`${base}/api/v1/integrations/telegram/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) }, body: JSON.stringify(body) });
    const webhookOn = () => ((config as any).telegram = { ...config.telegram, enabled: true, mode: 'webhook', webhookSecret: SECRET, webhookUrl: 'https://x.example.com/h' });
    const webhookOff = () => ((config as any).telegram = { ...config.telegram, enabled: false, mode: 'off', webhookSecret: undefined });
    afterEach(webhookOff);

    it('refuses a missing / wrong secret with 403 and stores nothing', async () => {
      webhookOn();
      const id = 9_100_000_000 + Math.floor(Math.random() * 1e8);
      inboundIds.push(String(id));
      expect((await post({ update_id: id }, null)).status).toBe(403);
      expect((await post({ update_id: id }, 'wrong-secret-wrong-secret')).status).toBe(403);
      expect(await prisma.inboundWebhookEvent.count({ where: { externalId: String(id) } })).toBe(0);
    });

    it('refuses everything when the webhook is not the active mode (fails closed)', async () => {
      webhookOff();
      expect((await post({ update_id: 1 })).status).toBe(403);
    });

    it('accepts a correctly signed update with 200, stores it once even if Telegram retries, and processes it', async () => {
      webhookOn();
      const id = 9_200_000_000 + Math.floor(Math.random() * 1e8);
      inboundIds.push(String(id));
      const body = { update_id: id, message: { message_id: 5, chat: { id: Number(chatId), type: 'private' }, from: { id: Number(chatId), is_bot: false }, text: `${TAG} webhook text` } };
      const first = await post(body);
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ ok: true });
      expect((await post(body)).status).toBe(200); // Telegram retried: still 200, still one row
      expect(await prisma.inboundWebhookEvent.count({ where: { externalId: String(id) } })).toBe(1);
      for (let i = 0; i < 40 && !(await prisma.incomingMessage.count({ where: { customerId, text: `${TAG} webhook text` } })); i++) await new Promise((r) => setTimeout(r, 100));
      expect(await prisma.incomingMessage.count({ where: { customerId, text: `${TAG} webhook text` } })).toBe(1);
    });

    it('rejects a malformed update with 400', async () => {
      webhookOn();
      expect((await post({ no_update_id: true })).status).toBe(400);
      expect((await post({ update_id: 'abc' })).status).toBe(400);
      expect((await post({ update_id: 1.5 })).status).toBe(400);
    });
  });
});
