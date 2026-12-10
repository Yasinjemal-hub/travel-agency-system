import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { generateLinkToken, hashToken, isTelegramId, maskId, safeEqual, TOKEN_RE, TTL_MINUTES } from './telegram-chat-rules';
import { ChangeTelegramChatStatusDto, VerifyTelegramDto } from './dto/telegram-chat.dto';

const props = (cls: any, plain: object) => validateSync(plainToInstance(cls, plain) as object, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);
const goodToken = 'A'.repeat(43);

describe('telegram chat rules', () => {
  it('tokens are unique, fit a Telegram /start payload and are never stored raw', () => {
    const a = generateLinkToken();
    const b = generateLinkToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(TOKEN_RE);
    expect(a.length).toBeLessThanOrEqual(64);
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(a)).not.toContain(a);
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).not.toBe(hashToken(b));
  });

  it('safeEqual compares exactly', () => {
    expect(safeEqual('secret-secret-1234', 'secret-secret-1234')).toBe(true);
    expect(safeEqual('secret-secret-1234', 'secret-secret-1235')).toBe(false);
    expect(safeEqual('short', 'a-much-longer-value')).toBe(false);
  });

  it('masks identifiers to the last four digits', () => {
    expect(maskId(BigInt(123456789))).toBe('••••6789');
    expect(maskId('-100123456')).toBe('••••3456');
    expect(maskId(null)).toBeNull();
    expect(maskId('12')).not.toContain('1');
  });

  it('accepts only exact positive integer Telegram ids', () => {
    for (const ok of ['123456789', 5, '9007199254740']) expect(isTelegramId(ok)).toBe(true);
    for (const bad of ['0', '-5', '1.5', 'abc', '', ' 12', '1e5', null, undefined, '12345678901234567890']) expect(isTelegramId(bad)).toBe(false);
    expect(isTelegramId('-1001234567890', { allowNegative: true })).toBe(true);
  });

  it('TTL defaults to 7 days (TG-02) and ignores nonsense configuration', () => {
    const old = process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES;
    delete process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES;
    expect(TTL_MINUTES()).toBe(7 * 24 * 60);
    process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES = '15';
    expect(TTL_MINUTES()).toBe(15);
    for (const bad of ['0', '-3', 'abc', '99999999']) {
      process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES = bad;
      expect(TTL_MINUTES()).toBe(7 * 24 * 60);
    }
    if (old === undefined) delete process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES;
    else process.env.TELEGRAM_LINK_TOKEN_TTL_MINUTES = old;
  });

  describe('VerifyTelegramDto', () => {
    const ok = { token: goodToken, telegramUserId: 12345, chatId: '12345' };
    it('accepts numbers and digit strings and keeps ids exact', () => {
      const dto = plainToInstance(VerifyTelegramDto, ok);
      expect(validateSync(dto)).toHaveLength(0);
      expect(dto.telegramUserId).toBe('12345');
    });
    it('rejects malformed tokens and ids, and unknown fields', () => {
      expect(props(VerifyTelegramDto, { ...ok, token: 'short' })).toContain('token');
      expect(props(VerifyTelegramDto, { ...ok, token: 'a b c d e f g h i j k l' })).toContain('token');
      expect(props(VerifyTelegramDto, { ...ok, token: "' OR 1=1 --xxxxxxxxxxxxxxxx" })).toContain('token');
      expect(props(VerifyTelegramDto, { ...ok, telegramUserId: 0 })).toContain('telegramUserId');
      expect(props(VerifyTelegramDto, { ...ok, telegramUserId: -4 })).toContain('telegramUserId');
      expect(props(VerifyTelegramDto, { ...ok, telegramUserId: 1.5 })).toContain('telegramUserId');
      expect(props(VerifyTelegramDto, { ...ok, chatId: 'abc' })).toContain('chatId');
      expect(props(VerifyTelegramDto, { ...ok, customerId: 'x' })).toContain('customerId'); // the customer comes from the token only
      expect(props(VerifyTelegramDto, { token: goodToken })).toEqual(expect.arrayContaining(['telegramUserId', 'chatId']));
    });
    it('allows a negative chat id (group) but never a negative user id', () => {
      expect(props(VerifyTelegramDto, { ...ok, chatId: '-1001234567' })).toEqual([]);
    });
  });

  it('status DTO accepts only real booleans (no "false" -> true coercion)', () => {
    expect(props(ChangeTelegramChatStatusDto, { isActive: false })).toEqual([]);
    expect(props(ChangeTelegramChatStatusDto, { isActive: 'false' })).toContain('isActive');
    expect(props(ChangeTelegramChatStatusDto, { isActive: 1 })).toContain('isActive');
  });
});
