import { SETTING_DEFAULTS, SettingsService } from './settings.service';

describe('SettingsService: Telegram self-registration', () => {
  const service = (rows: Array<{ key: string; value: string }>) =>
    new SettingsService({ setting: { findMany: async () => rows } } as any, {} as any);

  it('is on by default, so a new customer who sends /start can register themselves', async () => {
    expect(SETTING_DEFAULTS.telegramSelfRegistrationEnabled).toBe(true);
    expect((await service([]).get()).telegramSelfRegistrationEnabled).toBe(true);
  });

  it('can still be switched off by an admin', async () => {
    const s = service([{ key: 'telegram_self_registration_enabled', value: 'false' }]);
    expect((await s.get()).telegramSelfRegistrationEnabled).toBe(false);
  });
});
