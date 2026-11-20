import { ConflictException } from '@nestjs/common';
import { NotificationChannel, UserNotificationStatus, UserNotificationType } from '@prisma/client';
import { ProviderError } from '../integrations/common/provider-error';
import { PreferencesController } from './preferences.controller';
import { NotificationsService } from './notifications.service';

/** A tiny in-memory stand-in for the one table the delivery path touches, so these run without a database. */
function harness(opts: { optedIn: boolean; send?: () => Promise<{ providerMessageId?: string } | void>; status?: UserNotificationStatus }) {
  const row: any = {
    id: 'n1', userId: 'u1', customerId: null, type: UserNotificationType.PAYMENT_CONFIRMED, title: 't', message: 'm',
    channel: NotificationChannel.TELEGRAM, status: opts.status ?? UserNotificationStatus.PENDING, attempts: 0,
    nextAttemptAt: null, correlationId: null, relatedType: null, relatedId: null, providerMessageId: null,
  };
  const prisma: any = {
    userNotification: {
      findMany: jest.fn(async () => [{ id: row.id }]),
      findUnique: jest.fn(async () => ({ ...row })),
      findUniqueOrThrow: jest.fn(async () => ({ ...row })),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const okStatus = !where.status || (where.status.in ? where.status.in.includes(row.status) : where.status === row.status);
        const claimable = where.OR ? [UserNotificationStatus.PENDING, UserNotificationStatus.FAILED].includes(row.status) : true;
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
  return { svc: new NotificationsService(prisma, [adapter]), row, prisma, send };
}

describe('central notification engine', () => {
  it('sends an opted-in external copy, stores the provider reference and marks it SENT (accepted, not "delivered")', async () => {
    const h = harness({ optedIn: true });
    const r = await h.svc.processDue();
    expect(r).toEqual({ attempted: 1, sent: 1, failed: 0 });
    expect(h.row.status).toBe(UserNotificationStatus.SENT);
    expect(h.row.providerMessageId).toBe('tg-42');
    expect(Object.values(UserNotificationStatus)).not.toContain('DELIVERED'); // no provider evidence, so the state does not exist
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
    const h = harness({ optedIn: true, status: UserNotificationStatus.SENDING });
    h.row.updatedAt = new Date(); // fresh claim, not stuck
    expect(await h.svc.processDue()).toEqual({ attempted: 0, sent: 0, failed: 0 });
    expect(h.send).not.toHaveBeenCalled();
  });
});

describe('preferences API verbs', () => {
  const route = (name: string) => {
    const fn = (PreferencesController.prototype as any)[name];
    return { path: Reflect.getMetadata('path', fn), method: Reflect.getMetadata('method', fn) }; // 1 = PUT, 4 = PATCH in @nestjs/common RequestMethod
  };
  it('PATCH /notifications/preferences exists, and PUT is kept for existing clients', () => {
    expect(route('update').method).toBe(4); // RequestMethod.PATCH
    expect(route('updateLegacy').method).toBe(1); // RequestMethod.PUT
    expect(Reflect.getMetadata('path', PreferencesController)).toBe('notifications/preferences');
  });
});
