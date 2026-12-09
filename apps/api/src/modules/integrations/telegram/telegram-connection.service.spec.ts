import { TelegramConnectionService } from './telegram-connection.service';

describe('TelegramConnectionService.connect', () => {
  const setup = (mode: 'polling' | 'webhook', api: Record<string, jest.Mock>) =>
    new TelegramConnectionService({ telegram: { mode, webhookUrl: 'https://x.test', webhookSecret: 's' } } as any, { api } as any, {} as any, {} as any);

  it('keeps trying when Telegram is unreachable at start, then polls', async () => {
    const api = { deleteWebhook: jest.fn().mockRejectedValueOnce(new Error('network')).mockRejectedValueOnce(new Error('network')).mockResolvedValue(true), getUpdates: jest.fn() };
    const service = setup('polling', api);
    api.getUpdates.mockImplementation(async () => {
      service.onModuleDestroy();
      return [];
    });
    await service.connect(0);
    expect(api.deleteWebhook).toHaveBeenCalledTimes(3);
    expect(api.getUpdates).toHaveBeenCalledTimes(1);
  });

  it('registers the webhook once it gets through, and stops trying at shutdown', async () => {
    const ok = { setWebhook: jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(true) };
    await setup('webhook', ok).connect(0);
    expect(ok.setWebhook).toHaveBeenCalledTimes(2);

    const down = { setWebhook: jest.fn() };
    const service = setup('webhook', down);
    down.setWebhook.mockImplementation(async () => {
      service.onModuleDestroy();
      throw new Error('network');
    });
    await service.connect(0);
    expect(down.setWebhook).toHaveBeenCalledTimes(1);
  });
});
