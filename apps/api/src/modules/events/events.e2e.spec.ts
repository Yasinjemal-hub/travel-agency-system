import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { DomainEventStatus, NotificationChannel, PrismaClient, UserRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import { EventsModule } from './events.module';
import { DomainEventsDispatcher, RETAIN_DONE_DAYS } from './domain-events.dispatcher';
import { recordEvent } from './record-event';
import { EVENT } from './event-types';
import { PrismaModule } from '../../prisma/prisma.module';
import { PrismaService } from '../../prisma/prisma.service';
import { MAX_ATTEMPTS, STUCK_SENDING_MS } from '../notifications/notification-rules';

/**
 * Outbox + dispatcher against a REAL PostgreSQL (opt-in, disposable DB: name contains "bench"/"tmp").
 * The pg-boss runner is disabled under Jest: these tests drive the dispatcher directly.
 */
const url = process.env.BENCH_DATABASE_URL;
const d = url ? describe : describe.skip;
jest.setTimeout(60_000);

const TAG = `evt${Date.now().toString(36)}`;

d('Domain events outbox and dispatcher (real PostgreSQL)', () => {
  let prisma: PrismaClient;
  let dispatcher: DomainEventsDispatcher;
  let close: () => Promise<void>;
  const u: Record<string, string> = {};
  let customerId: string;
  const aggregateIds: string[] = [];

  const aggId = () => {
    const id = randomUUID();
    aggregateIds.push(id);
    return id;
  };
  const paymentPayload = (over: Record<string, unknown> = {}) => ({
    paymentId: randomUUID(),
    paymentReference: `PAY-${TAG}`,
    saleId: randomUUID(),
    saleReference: `SAL-${TAG}`,
    customerId,
    salesAgentId: u.agent,
    receivedBy: u.agent,
    amount: '1000.00',
    currency: 'ETB',
    method: 'CASH',
    ...over,
  });
  /** Records a payment.recorded event in its own committed transaction. */
  const emit = async (over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const id = aggId();
    await prisma.$transaction((tx) =>
      recordEvent(tx, { type: EVENT.PAYMENT_RECORDED, aggregateType: 'payments', aggregateId: id, actorId: u.agent, payload: paymentPayload({ paymentId: id, ...over }), ...extra } as any),
    );
    return id;
  };
  const eventOf = (aggregateId: string) => prisma.domainEvent.findFirstOrThrow({ where: { aggregateId } });
  const inbox = (userId: string, relatedId: string) => prisma.userNotification.findMany({ where: { userId, relatedId } });
  /** Only this suite's events: other suites on the same database must not be touched. */
  const drain = async () => {
    let total = { claimed: 0, done: 0, retried: 0, failed: 0 };
    for (let i = 0; i < 20; i++) {
      const r = await dispatcher.processDue(200, new Date(Date.now() + 1000)); // created_at has microseconds, Date() only ms: look a moment ahead
      total = { claimed: total.claimed + r.claimed, done: total.done + r.done, retried: total.retried + r.retried, failed: total.failed + r.failed };
      if (!r.claimed) break;
    }
    return total;
  };

  beforeAll(async () => {
    if (!/bench|tmp/i.test(new URL(url!).pathname)) throw new Error('Refusing: database name must contain "bench" or "tmp"');
    prisma = new PrismaClient({ datasourceUrl: url });
    const mk = async (key: string, role: UserRole, isActive = true) => {
      u[key] = (await prisma.user.create({ data: { name: `${TAG} ${key}`, email: `${TAG}-${key}@test.local`, passwordHash: 'x', role, isActive, mustChangePassword: false } })).id;
    };
    await mk('agent', UserRole.SALES_AGENT);
    await mk('finance1', UserRole.FINANCE_OFFICER);
    await mk('finance2', UserRole.FINANCE_OFFICER);
    await mk('financeOff', UserRole.FINANCE_OFFICER, false);
    customerId = (await prisma.customer.create({ data: { fullName: `${TAG} Customer`, phone: `+2519${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` } })).id;

    const mod = await Test.createTestingModule({ imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), PrismaModule, EventsModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    await mod.init();
    dispatcher = mod.get(DomainEventsDispatcher);
    close = () => mod.close();
    await drain(); // start from an empty queue: leftovers from other suites are processed (and ignored) here
  }, 60_000);

  afterAll(async () => {
    await close?.();
    if (!prisma) return;
    const userIds = Object.values(u);
    await prisma.userNotification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.domainEvent.deleteMany({ where: { OR: [{ aggregateId: { in: aggregateIds } }, { actorId: { in: userIds } }] } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }, 60_000);

  describe('recordEvent', () => {
    it('is atomic with the surrounding transaction: rolled back -> no event; committed -> one PENDING event', async () => {
      const gone = aggId();
      await expect(
        prisma.$transaction(async (tx) => {
          await recordEvent(tx, { type: EVENT.PAYMENT_RECORDED, aggregateType: 'payments', aggregateId: gone, payload: paymentPayload() });
          throw new Error('business rule failed after the event was recorded');
        }),
      ).rejects.toThrow('business rule failed');
      expect(await prisma.domainEvent.count({ where: { aggregateId: gone } })).toBe(0);

      const kept = await emit();
      expect(await eventOf(kept)).toMatchObject({ type: 'payment.recorded', status: 'PENDING', attempts: 0, actorId: u.agent, aggregateType: 'payments' });
    });

    it('a once-only event recorded twice with the same key is stored once', async () => {
      const id = aggId();
      const rec = () => prisma.$transaction((tx) => recordEvent(tx, { type: EVENT.PAYMENT_CONFIRMED, aggregateType: 'payments', aggregateId: id, dedupeKey: `payment.confirmed:${id}`, payload: paymentPayload({ paymentId: id }) }));
      await rec();
      await rec();
      expect(await prisma.domainEvent.count({ where: { aggregateId: id } })).toBe(1);
    });

    it('a repeatable event gets a distinct key each time', async () => {
      const id = aggId();
      const rec = () => prisma.$transaction((tx) => recordEvent(tx, { type: EVENT.SUPPORT_CASE_ASSIGNED, aggregateType: 'support_cases', aggregateId: id, payload: { caseId: id, caseNumber: 'SUP-1', customerId, subject: 's', priority: 'LOW', createdBy: null, assignedTo: u.finance1 } }));
      await rec();
      await rec();
      const rows = await prisma.domainEvent.findMany({ where: { aggregateId: id } });
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.dedupeKey)).size).toBe(2);
    });
  });

  describe('dispatcher', () => {
    it('turns payment.recorded into notifications for ACTIVE finance officers only, never for the actor, and marks the event DONE', async () => {
      const id = await emit();
      const r = await drain();
      expect(r.done).toBeGreaterThanOrEqual(1);
      const e = await eventOf(id);
      expect(e).toMatchObject({ status: 'DONE', attempts: 1, lockedAt: null, lastError: null });
      expect(e.processedAt).not.toBeNull();

      const f1 = await inbox(u.finance1, id);
      expect(f1).toHaveLength(1);
      expect(f1[0]).toMatchObject({ type: 'PAYMENT_RECEIVED', channel: NotificationChannel.IN_APP, status: 'SENT', customerId, relatedType: 'payments', eventKey: e.dedupeKey });
      expect(f1[0].message).toContain(`PAY-${TAG}`);
      expect(await inbox(u.finance2, id)).toHaveLength(1);
      expect(await inbox(u.financeOff, id)).toHaveLength(0); // deactivated
      expect(await inbox(u.agent, id)).toHaveLength(0); // the actor
    });

    it('reprocessing the same event never duplicates notifications (idempotent per event key / user / channel)', async () => {
      const id = await emit();
      await drain();
      await prisma.domainEvent.update({ where: { dedupeKey: (await eventOf(id)).dedupeKey }, data: { status: 'PENDING', processedAt: null, nextAttemptAt: new Date() } });
      await drain();
      expect(await inbox(u.finance1, id)).toHaveLength(1);
      expect((await eventOf(id)).status).toBe('DONE');
    });

    it('two dispatchers running at once never process an event twice (SKIP LOCKED)', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 20; i++) ids.push(await emit());
      const [a, b] = await Promise.all([dispatcher.processDue(200), dispatcher.processDue(200)]);
      const rest = await drain();
      expect(a.claimed + b.claimed + rest.claimed).toBeGreaterThanOrEqual(20); // between them, all 20 (other suites' leftovers may add)
      const events = await prisma.domainEvent.findMany({ where: { aggregateId: { in: ids } } });
      expect(events.every((e) => e.status === 'DONE' && e.attempts === 1)).toBe(true); // exactly one attempt each
      for (const id of ids) expect(await inbox(u.finance1, id)).toHaveLength(1);
    });

    it('a failing event backs off, is retried, and becomes FAILED after the maximum attempts, with the reason kept', async () => {
      const id = aggId();
      const t0 = new Date();
      // due explicitly (not by a default clock) and a large batch, so older rows of other suites cannot crowd it out
      await prisma.domainEvent.create({
        data: { type: 'unknown.thing', dedupeKey: `bad:${id}`, aggregateType: 'x', aggregateId: id, actorId: u.agent, payload: {}, nextAttemptAt: new Date(t0.getTime() - 1000) },
      });
      const first = await dispatcher.processDue(5000, t0);
      expect(first.claimed).toBeGreaterThanOrEqual(1);
      expect(first.retried).toBeGreaterThanOrEqual(1);
      let e = await eventOf(id);
      expect(e).toMatchObject({ status: 'PENDING', attempts: 1 });
      expect(e.lastError).toMatch(/No notification rule/);
      expect(e.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(t0.getTime() + 2 * 60_000 - 1000); // backoff: not retried immediately

      expect((await dispatcher.processDue(200, new Date(t0.getTime() + 1000))).claimed).toBe(0 + (await countOtherDue(t0)));
      let now = t0.getTime();
      for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
        now += 3_600_000;
        await dispatcher.processDue(200, new Date(now));
        e = await eventOf(id);
        expect(e.attempts).toBe(attempt);
      }
      expect(e.status).toBe(DomainEventStatus.FAILED);
      expect(e.lastError).toBeTruthy();
      now += 3_600_000;
      await dispatcher.processDue(200, new Date(now));
      expect((await eventOf(id)).attempts).toBe(MAX_ATTEMPTS); // FAILED events are not picked up again
      expect(await dispatcher.failedCount()).toBeGreaterThanOrEqual(1);
    });

    /** Due events from other suites (not ours) that the "nothing new is due" assertion must allow for. */
    async function countOtherDue(at: Date) {
      return prisma.domainEvent.count({ where: { status: 'PENDING', nextAttemptAt: { lte: new Date(at.getTime() + 1000) }, aggregateId: { notIn: aggregateIds } } });
    }

    it('a failed event leaves no partial notifications behind (one transaction per event)', async () => {
      const id = aggId();
      await prisma.domainEvent.create({ data: { type: 'unknown.thing', dedupeKey: `atomic:${id}`, aggregateType: 'x', aggregateId: id, payload: {} } });
      await drain();
      expect(await prisma.userNotification.count({ where: { relatedId: id } })).toBe(0);
    });

    it('a claim abandoned by a crashed worker is taken over after the stuck timeout', async () => {
      const id = await emit();
      const t0 = new Date();
      await prisma.domainEvent.update({ where: { dedupeKey: (await eventOf(id)).dedupeKey }, data: { status: 'PROCESSING', lockedAt: t0, attempts: 1 } });
      await dispatcher.processDue(200, new Date(t0.getTime() + 1000));
      expect((await eventOf(id)).status).toBe('PROCESSING'); // a live claim is respected
      await dispatcher.processDue(200, new Date(t0.getTime() + STUCK_SENDING_MS + 1000));
      expect(await eventOf(id)).toMatchObject({ status: 'DONE', attempts: 2 });
      expect(await inbox(u.finance1, id)).toHaveLength(1);
    });

    it('events are processed oldest first', async () => {
      const a = await emit();
      const b = await emit();
      await drain();
      const [ea, eb] = [await eventOf(a), await eventOf(b)];
      expect(ea.processedAt!.getTime()).toBeLessThanOrEqual(eb.processedAt!.getTime());
    });

    it('purgeDone removes old processed events and keeps recent, pending and failed ones', async () => {
      const old = await emit();
      const recent = await emit();
      const pending = await emit();
      const failed = await emit();
      await drain();
      const old90 = new Date(Date.now() - (RETAIN_DONE_DAYS + 1) * 86_400_000);
      await prisma.domainEvent.updateMany({ where: { aggregateId: old }, data: { processedAt: old90 } });
      await prisma.domainEvent.updateMany({ where: { aggregateId: pending }, data: { status: 'PENDING', processedAt: null, nextAttemptAt: new Date(Date.now() + 3_600_000) } });
      await prisma.domainEvent.updateMany({ where: { aggregateId: failed }, data: { status: 'FAILED', processedAt: null } });
      await dispatcher.purgeDone();
      expect(await prisma.domainEvent.count({ where: { aggregateId: old } })).toBe(0);
      for (const keep of [recent, pending, failed]) expect(await prisma.domainEvent.count({ where: { aggregateId: keep } })).toBe(1);
    });
  });

  describe('database rules', () => {
    const sqlError = async (q: string) => {
      try {
        await prisma.$executeRawUnsafe(q);
        return null;
      } catch (e: any) {
        return String(e.message);
      }
    };

    it('dedupe_key is unique; attempts cannot be negative; DONE requires processed_at (and the reverse)', async () => {
      const id = await emit();
      const e = await eventOf(id);
      expect(await sqlError(`INSERT INTO domain_events (id, type, dedupe_key, aggregate_type, aggregate_id, payload) VALUES (gen_random_uuid(), 't', '${e.dedupeKey}', 'x', 'y', '{}')`)).toMatch(/dedupe_key|unique/i);
      expect(await sqlError(`UPDATE domain_events SET attempts = -1 WHERE id = '${e.id}'`)).toMatch(/attempts_non_negative/);
      expect(await sqlError(`UPDATE domain_events SET status = 'DONE' WHERE id = '${e.id}'`)).toMatch(/done_has_processed_at/);
      expect(await sqlError(`UPDATE domain_events SET processed_at = now() WHERE id = '${e.id}'`)).toMatch(/done_has_processed_at/);
    });
  });
});
