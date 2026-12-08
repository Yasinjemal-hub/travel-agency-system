import { NotificationType } from '@prisma/client';
import { CustomerMessagesService, disabledBySettings } from './customer-messages.service';
import { SETTING_DEFAULTS } from '../../settings/settings.service';

/** TPL-01..05, TG-05/06, USR-05: what enqueue() writes, with a mocked transaction. */
describe('CustomerMessagesService.enqueue: templates and settings', () => {
  const draft = {
    customerId: 'c1',
    type: NotificationType.THANK_YOU,
    body: 'plain fallback',
    idempotencyKey: 'thank-you:s1',
    relatedType: 'sales',
    relatedId: 's1',
    createdBy: 'u1',
    templateData: { pnr: '<AB12>', reference: 'SAL-1' },
  };

  function make(template: { id: string; body: string; parseMode: string } | null, settings = SETTING_DEFAULTS) {
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx: any = {
      telegramChat: { findFirst: jest.fn().mockResolvedValue({ chatId: 42n }) },
      messageTemplate: { findFirst: jest.fn().mockResolvedValue(template) },
      customer: { findUnique: jest.fn().mockResolvedValue({ fullName: 'Abebe & Sons' }) },
      notification: { createMany },
    };
    const svc = new CustomerMessagesService(tx, {} as any, { get: async () => settings } as any);
    return { svc, tx, row: () => createMany.mock.calls[0][0].data[0] };
  }

  it('renders the active template with escaped values and sends it as HTML', async () => {
    const { svc, tx, row } = make({ id: 't1', body: 'Dear <b>{customer_name}</b>, PNR {pnr} ({agency_name})', parseMode: 'HTML' });
    await expect(svc.enqueue(tx, draft)).resolves.toBe('QUEUED');
    expect(row()).toMatchObject({
      body: `Dear <b>Abebe &amp; Sons</b>, PNR &lt;AB12&gt; (${SETTING_DEFAULTS.agencyName})`,
      parseMode: 'HTML',
      templateId: 't1',
      status: 'QUEUED',
    });
    expect(tx.messageTemplate.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { type: NotificationType.THANK_YOU, isActive: true } }));
  });

  it('no active template -> the plain-text body, parse mode TEXT', async () => {
    const { svc, tx, row } = make(null);
    await svc.enqueue(tx, draft);
    expect(row()).toMatchObject({ body: 'plain fallback', parseMode: 'TEXT', templateId: null });
  });

  it('a draft without templateData never reads templates', async () => {
    const { svc, tx, row } = make({ id: 't1', body: 'x', parseMode: 'HTML' });
    await svc.enqueue(tx, { ...draft, templateData: undefined });
    expect(tx.messageTemplate.findFirst).not.toHaveBeenCalled();
    expect(row().parseMode).toBe('TEXT');
  });

  it('a type switched off in Settings is stored as SKIPPED with the reason (visible, not sent)', async () => {
    const { svc, tx, row } = make(null, { ...SETTING_DEFAULTS, thankYouEnabled: false });
    await expect(svc.enqueue(tx, draft)).resolves.toBe('SKIPPED');
    expect(row()).toMatchObject({ status: 'SKIPPED', failureKind: 'DISABLED_IN_SETTINGS' });
  });

  it('switches map to their message types only', () => {
    const off = { ...SETTING_DEFAULTS, thankYouEnabled: false, paymentReceiptsEnabled: false, departureRemindersEnabled: false };
    expect(disabledBySettings(NotificationType.THANK_YOU, off)).toBe(true);
    expect(disabledBySettings(NotificationType.PAYMENT_RECEIPT, off)).toBe(true);
    expect(disabledBySettings(NotificationType.PRE_DEPARTURE_REMINDER, off)).toBe(true);
    expect(disabledBySettings(NotificationType.SUPPORT_RESPONSE, off)).toBe(false);
    expect(disabledBySettings(NotificationType.THANK_YOU, null)).toBe(false);
  });
});
