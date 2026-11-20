import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { backoffMs, MAX_ATTEMPTS, scrubPersonalData, truncate } from './notification-rules';
import { ListNotificationsQueryDto } from './dto/notification.dto';

const props = (plain: object) => validateSync(plainToInstance(ListNotificationsQueryDto, plain) as object, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);

describe('notification rules', () => {
  it('scrubs e-mail addresses and phone numbers but keeps ordinary text and amounts', () => {
    expect(scrubPersonalData('Payment from abebe.b@example.com received')).toBe('Payment from [email] received');
    expect(scrubPersonalData('Call +251 911 234 567 now')).toBe('Call [phone] now');
    expect(scrubPersonalData('Call 0911-234-567 or (011) 551 1234')).toBe('Call [phone] or [phone]');
    expect(scrubPersonalData('Sale SAL-2026-00012 paid 15000.50 ETB')).toBe('Sale SAL-2026-00012 paid 15000.50 ETB');
    expect(scrubPersonalData('PAY-2026-00001 refunded 1234567.89 on 2026-11-19 (ref 20261119)')).toBe('PAY-2026-00001 refunded 1234567.89 on 2026-11-19 (ref 20261119)');
    expect(scrubPersonalData('Reach 251911234567 or +251911234567.')).toBe('Reach [phone] or [phone].');
    expect(scrubPersonalData('  lots   of   space ')).toBe('lots of space');
  });

  it('truncates with an ellipsis', () => {
    expect(truncate('abc', 5)).toBe('abc');
    expect(truncate('abcdefgh', 5)).toBe('abcd…');
    expect(truncate('abcdefgh', 5)).toHaveLength(5);
  });

  it('backs off exponentially and the retry budget is bounded', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([2, 4, 8, 16].map((m) => m * 60_000));
    expect(backoffMs(0)).toBe(backoffMs(1));
    expect(MAX_ATTEMPTS).toBeGreaterThanOrEqual(2);
  });

  describe('ListNotificationsQueryDto', () => {
    it('accepts valid filters and defaults paging', () => {
      const dto = plainToInstance(ListNotificationsQueryDto, { type: 'NEW_SALE', channel: 'TELEGRAM', unread: 'true' });
      expect(validateSync(dto)).toHaveLength(0);
      expect(dto).toMatchObject({ page: 1, pageSize: 25, unread: true });
    });
    it('rejects unknown enums, bad paging, bad ids and unknown fields', () => {
      expect(props({ type: 'NOPE' })).toContain('type');
      expect(props({ channel: 'SMS' })).toContain('channel');
      expect(props({ status: 'DONE' })).toContain('status');
      expect(props({ page: 0 })).toContain('page');
      expect(props({ pageSize: 101 })).toContain('pageSize');
      expect(props({ userId: 'x' })).toContain('userId');
      expect(props({ evil: 1 })).toContain('evil');
    });
    it('reads booleans strictly: "false" is false, garbage is rejected', () => {
      expect(plainToInstance(ListNotificationsQueryDto, { unread: 'false' }).unread).toBe(false);
      expect(props({ unread: 'maybe' })).toContain('unread');
      expect(props({ includeArchived: 'yes' })).toContain('includeArchived');
    });
  });
});
