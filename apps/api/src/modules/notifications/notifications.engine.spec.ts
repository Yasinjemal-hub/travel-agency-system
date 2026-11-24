import { ConflictException } from '@nestjs/common';
import { NotificationChannel, UserNotificationStatus, UserNotificationType } from '@prisma/client';
import { ProviderError } from '../integrations/common/provider-error';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';
import { NotificationDispatch } from './delivery/notification-dispatch';
import { jobIdFor } from './delivery/bull-notification-queue';
import { ESSENTIAL_TYPES } from './notification-rules';
import { NotificationsService } from './notifications.service';

/** A tiny in-memory stand-in for the one table the delivery path touches, so these run without a database. */
function harness(opts: { optedIn: boolean; send?: () => Promise<{ providerMessageId?: string } | void>; status?: UserNotificationStatus; dispatch?: NotificationDispatch }) {
  const row: any = {
    id: 'n1', userId: 'u1', customerId: null, type: UserNotificationType.PAYMENT_CONFIRMED, title: 't', message: 'm',
    channel: NotificationChannel.TELEGRAM, status: opts.status ?? UserNotificationStatus.PENDING, attempts: 0,
    nextAttemptAt: null, correlationId: null, relatedType: null, relatedId: null, providerMessageId: null,
  };
  const matches = (c: any) => c.status === row.status && (!c.updatedAt || (row.updatedAt ?? new Date(0)) < c.updatedAt.lt);
  const prisma: any = {
    userNotification: {
      findMany: jest.fn(async ({ where }: any = {}) => {
        const ok = !where?.OR || where.OR.some(matches);
        return ok ? [{ id: row.id, status: row.status, attempts: row.attempts }] : [];
      }),
      findUnique: jest.fn(async () => ({ ...row })),
      findUniqueOrThrow: jest.fn(async () => ({ ...row })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const okStatus = !where.status || (where.status.in ? where.status.in.includes(row.status) : where.status === row.status);
        const claimable = where.OR ? where.OR.some(matches) : true;
        if (where.attempts !== undefined && where.attempts !== row.attempts) return { count: 0 };
        if (!okStatus || !claimable) return { count: 0 };
        Object.assign(row, { ...data, attempts: data.attempts?.increment ? row.attempts + 1 : (data.attempts ?? row.attempts) });
        return { count: 1 };
      }),
      update: jest.fn(async ({ data }: any) => Object.assign(row, data)),
    },
    notificationPreference: { findFirst: jest.fn(async () => (opts.optedIn ? { id: 'p1' } : null)) },
    deliveryAttempt: { create: jest.fn(async () => ({})) },
  };
  const send = jest.fn(opts.send ?? (async () => ({ providerMessageId: 'tg-42' })));
  const adapter: any = { channel: NotificationChannel.TELEGRAM, name: 'fake', isEnabled: () => true, send };
  return { svc: new NotificationsService(prisma, [adapter], opts.dispatch), row, prisma, send };
}

describe('central notification engine', () => {
  it('sends an opted-in external copy, stores the provider reference and marks it SENT (accepted, not "delivered")', async () => {
    const h = harness({ optedIn: true });
    const r = await h.svc.processDue();
    expect(r).toEqual({ attempted: 1, sent: 1, failed: 0 });
    expect(h.row.status).toBe(UserNotificationStatus.SENT);
    expect(h.row.providerMessageId).toBe('tg-42');
    expect(h.row.status).not.toBe(UserNotificationStatus.DELIVERED); // acceptance alone is never "delivered"; only a provider receipt is
  });

  it('withdraws a queued copy when the user switched that channel off: CANCELLED, nothing sent', async () => {
    const h = harness({ optedIn: false });
    const r = await h.svc.processDue();
    expect(h.send).not.toHaveBeenCalled();
    expect(h.row.status).toBe(UserNotificationStatus.CANCELLED);
    expect(h.row.failureKind).toBe('OPT_OUT');
    expect(r.attempted).toBe(0);
  });

  it('a failed delivery is recorded as FAILED with a scheduled retry, and the error kind is kept', async () => {
    const h = harness({ optedIn: true, send: async () => { throw new ProviderError('TRANSIENT', 'timeout', { code: 'ETIMEDOUT' }); } });
    const r = await h.svc.processDue();
    expect(r).toEqual({ attempted: 1, sent: 0, failed: 1 });
    expect(h.row.status).toBe(UserNotificationStatus.FAILED);
    expect(h.row.failureKind).toBe('TRANSIENT');
    expect(h.row.nextAttemptAt).toBeInstanceOf(Date);
    expect(h.row.attempts).toBe(1);
  });

  it('a permanent failure is not scheduled for retry', async () => {
    const h = harness({ optedIn: true, send: async () => { throw new ProviderError('PERMANENT', 'bad token', { code: 'AUTH' }); } });
    await h.svc.processDue();
    expect(h.row.status).toBe(UserNotificationStatus.FAILED);
    expect(h.row.nextAttemptAt).toBeNull();
  });

  it('only FAILED notifications can be retried: CANCELLED and SENT are refused', async () => {
    for (const status of [UserNotificationStatus.CANCELLED, UserNotificationStatus.SENT]) {
      const h = harness({ optedIn: true, status });
      await expect(h.svc.retry('n1')).rejects.toBeInstanceOf(ConflictException);
    }
  });

  it('a second worker cannot claim a row that is already being sent', async () => {
    const h = harness({ optedIn: true, status: UserNotificationStatus.PROCESSING });
    h.row.updatedAt = new Date(); // fresh claim, not stuck
    expect(await h.svc.processDue()).toEqual({ attempted: 0, sent: 0, failed: 0 });
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe('preferences API verbs', () => {
  const route = (name: string) => {
    const fn = (PreferencesController.prototype as any)[name];
    return { path: Reflect.getMetadata('path', fn), method: Reflect.getMetadata('method', fn) }; // 2 = PUT, 4 = PATCH in @nestjs/common RequestMethod
  };
  it('PATCH /notifications/preferences exists, and PUT is kept for existing clients', () => {
    expect(route('update').method).toBe(4); // RequestMethod.PATCH
    expect(route('updateLegacy').method).toBe(2); // RequestMethod.PUT
    expect(Reflect.getMetadata('path', PreferencesController)).toBe('notifications/preferences');
  });
});


describe('queue submission (outbox relay)', () => {
  const fakeQueue = () => {
    const jobs = new Map<string, string>();
    const q: NotificationDispatch & { jobs: Map<string, string>; fail?: boolean } = {
      enabled: true,
      jobs,
      enqueue: async (id, attempt) => {
        if (q.fail) throw new Error('redis down');
        jobs.set(jobIdFor(id, attempt), id); // like BullMQ: the same job id is one job
      },
    };
    return q;
  };

  it('moves a due PENDING row to QUEUED and submits it once; resubmitting the same attempt leaves one job', async () => {
    const dispatch = fakeQueue();
    const h = harness({ optedIn: true, dispatch });
    expect(await h.svc.enqueueDue()).toEqual({ queued: 1, resubmitted: 0 });
    expect(h.row.status).toBe(UserNotificationStatus.QUEUED);
    expect([...dispatch.jobs.keys()]).toEqual(['n1_1']);
    await dispatch.enqueue('n1', 1); // a duplicate submission
    expect(dispatch.jobs.size).toBe(1);
    expect(h.send).not.toHaveBeenCalled(); // submitting is not sending
  });

  it('the direct polling loop leaves queued rows to the queue worker', async () => {
    const h = harness({ optedIn: true, status: UserNotificationStatus.QUEUED, dispatch: fakeQueue() });
    expect(await h.svc.processDue()).toEqual({ attempted: 0, sent: 0, failed: 0 });
    expect(h.send).not.toHaveBeenCalled();
  });

  it('the queue worker sends a QUEUED row: PROCESSING then SENT with the provider reference', async () => {
    const h = harness({ optedIn: true, status: UserNotificationStatus.QUEUED, dispatch: fakeQueue() });
    await h.svc.deliverQueued('n1');
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.row.status).toBe(UserNotificationStatus.SENT);
    expect(h.row.providerMessageId).toBe('tg-42');
    await h.svc.deliverQueued('n1'); // a duplicate job for an already sent row does nothing
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('a queued copy is withdrawn when the user turned the channel off meanwhile', async () => {
    const h = harness({ optedIn: false, status: UserNotificationStatus.QUEUED, dispatch: fakeQueue() });
    await h.svc.deliverQueued('n1');
    expect(h.send).not.toHaveBeenCalled();
    expect(h.row.status).toBe(UserNotificationStatus.CANCELLED);
  });

  it('when the queue is unreachable the row goes back to PENDING (nothing is lost) and the relay stops', async () => {
    const dispatch = fakeQueue();
    dispatch.fail = true;
    const h = harness({ optedIn: true, dispatch });
    expect(await h.svc.enqueueDue()).toEqual({ queued: 0, resubmitted: 0 });
    expect(h.row.status).toBe(UserNotificationStatus.PENDING);
  });

  it('a failed queued delivery is FAILED with a retry time and is queued again as attempt 2', async () => {
    const dispatch = fakeQueue();
    const h = harness({ optedIn: true, status: UserNotificationStatus.QUEUED, dispatch, send: async () => { throw new ProviderError('TRANSIENT', 'timeout', { code: 'ETIMEDOUT' }); } });
    await h.svc.deliverQueued('n1');
    expect(h.row.status).toBe(UserNotificationStatus.FAILED);
    await h.svc.enqueueDue(100, new Date(h.row.nextAttemptAt.getTime() + 1000));
    expect(h.row.status).toBe(UserNotificationStatus.QUEUED);
    expect([...dispatch.jobs.keys()]).toContain('n1_2');
  });
});

describe('delivery evidence', () => {
  it('a receipt turns SENT into DELIVERED; nothing else can become DELIVERED', async () => {
    const h = harness({ optedIn: true, status: UserNotificationStatus.SENT });
    h.row.providerMessageId = 'tg-42';
    h.prisma.userNotification.updateMany = jest.fn(async ({ where, data }: any) => {
      if (where.status !== h.row.status || where.providerMessageId !== h.row.providerMessageId) return { count: 0 };
      Object.assign(h.row, data);
      return { count: 1 };
    });
    expect(await h.svc.recordDeliveryReceipt(NotificationChannel.TELEGRAM, 'other')).toBe(false);
    expect(await h.svc.recordDeliveryReceipt(NotificationChannel.TELEGRAM, 'tg-42')).toBe(true);
    expect(h.row.status).toBe(UserNotificationStatus.DELIVERED);
    expect(h.row.deliveredAt).toBeInstanceOf(Date);
  });
});

describe('publish: duplicates and in-app preference', () => {
  const pub = (createMany: jest.Mock, off: string[] = []) => {
    const prisma: any = {
      user: { findMany: jest.fn(async () => [{ id: 'u1' }, { id: 'u2' }]) },
      notificationPreference: { findMany: jest.fn(async ({ where }: any) => (where.channel === NotificationChannel.IN_APP ? off.map((userId) => ({ userId })) : [])) },
      staffTelegramLink: { findMany: jest.fn(async () => []) },
      userNotification: { createMany },
    };
    return new NotificationsService(prisma, []);
  };
  const base = { type: UserNotificationType.NEW_SALE, title: 't', message: 'm', eventKey: 'sale.created:s1', userIds: ['u1', 'u2'] };

  it('reprocessing the same event creates nothing new (skipDuplicates on the unique event key)', async () => {
    const createMany = jest.fn().mockResolvedValueOnce({ count: 2 }).mockResolvedValueOnce({ count: 0 });
    const svc = pub(createMany);
    expect(await svc.publish(base)).toMatchObject({ created: 2, duplicates: 0 });
    expect(await svc.publish(base)).toMatchObject({ created: 0, duplicates: 2 });
    expect(createMany.mock.calls[0][0].skipDuplicates).toBe(true);
  });

  it('skips the in-app copy for a user who switched it off for that type', async () => {
    const createMany = jest.fn(async ({ data }: any) => ({ count: data.length }));
    await pub(createMany, ['u2']).publish(base);
    expect(createMany.mock.calls[0][0].data.map((d: any) => d.userId)).toEqual(['u1']);
  });

  it('never skips essential operational types', async () => {
    const createMany = jest.fn(async ({ data }: any) => ({ count: data.length }));
    await pub(createMany, ['u2']).publish({ ...base, type: ESSENTIAL_TYPES[0] });
    expect(createMany.mock.calls[0][0].data).toHaveLength(2);
  });
});

describe('preferences: categories and in-app', () => {
  const setup = () => {
    const calls: any[] = [];
    const tx: any = {
      notificationPreference: {
        upsert: jest.fn(async (a: any) => calls.push(['upsert', a.create])),
        deleteMany: jest.fn(async (a: any) => calls.push(['delete', a.where])),
        findMany: jest.fn(async () => []),
      },
      auditLog: { create: jest.fn() },
    };
    const prisma: any = { ...tx, $transaction: async (fn: any) => fn(tx), user: { findUniqueOrThrow: async () => ({ email: 'a@b.co' }) } };
    const config: any = { telegram: { enabled: true }, smtp: { enabled: true } };
    const links: any = { status: async () => ({ linked: true, linkedAt: null }) };
    return { svc: new PreferencesService(prisma, config, links), calls };
  };

  it('a category applies to every type in it', async () => {
    const { svc, calls } = setup();
    await svc.update('u1', [{ category: 'SUPPORT', channel: NotificationChannel.EMAIL, enabled: true }]);
    expect(calls.filter((c) => c[0] === 'upsert').map((c) => c[1].type).sort()).toEqual(['SUPPORT_CASE_ASSIGNED', 'SUPPORT_CASE_CREATED', 'SUPPORT_CASE_RESOLVED', 'SUPPORT_CASE_UPDATED']);
  });

  it('switching in-app off stores an opt-out row; switching it on removes it', async () => {
    const { svc, calls } = setup();
    await svc.update('u1', [{ type: UserNotificationType.NEW_SALE, channel: NotificationChannel.IN_APP, enabled: false }]);
    expect(calls[0]).toEqual(['upsert', expect.objectContaining({ channel: 'IN_APP', enabled: false })]);
    await svc.update('u1', [{ type: UserNotificationType.NEW_SALE, channel: NotificationChannel.IN_APP, enabled: true }]);
    expect(calls[1][0]).toBe('delete');
  });

  it('essential operational notifications cannot be switched off in-app', async () => {
    const { svc } = setup();
    await expect(svc.update('u1', [{ type: ESSENTIAL_TYPES[0], channel: NotificationChannel.IN_APP, enabled: false }])).rejects.toMatchObject({ response: { code: 'ESSENTIAL_NOTIFICATION' } });
  });

  it('exactly one of type or category is required', async () => {
    const { svc } = setup();
    await expect(svc.update('u1', [{ channel: NotificationChannel.EMAIL, enabled: true }])).rejects.toMatchObject({ response: { code: 'INVALID_PREFERENCE' } });
  });
});
