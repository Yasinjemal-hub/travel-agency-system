import { SETTING_DEFAULTS, SettingsService } from './settings.service';

describe('SettingsService: Telegram self-registration', () => {
  const service = (rows: Array<{ key: string; value: string }>) =>
    new SettingsService({ setting: { findMany: async () => rows } } as any, {} as any);

  it('TG-02: is off by default, so a chat is linked only through a staff-issued link', async () => {
    expect(SETTING_DEFAULTS.telegramSelfRegistrationEnabled).toBe(false);
    expect((await service([]).get()).telegramSelfRegistrationEnabled).toBe(false);
  });

  it('can be switched on by an admin', async () => {
    const s = service([{ key: 'telegram_self_registration_enabled', value: 'true' }]);
    expect((await s.get()).telegramSelfRegistrationEnabled).toBe(true);
  });
});
