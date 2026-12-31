import { Injectable, OnModuleInit } from '@nestjs/common';
import { NotificationChannel } from '@prisma/client';
import { DeliveryOutcome, DeliveryProvider, OutboundMessage } from '../common/delivery-provider';
import { IntegrationsConfig } from '../common/integrations.config';
import { ProviderError } from '../common/provider-error';
import { ProviderRegistry } from '../common/provider-registry';
import { TelegramApi } from './telegram-api';

/** Telegram rejects text longer than 4096 characters. */
export const TELEGRAM_MAX_TEXT = 4096;

export const truncateForTelegram = (text: string) => (text.length <= TELEGRAM_MAX_TEXT ? text : `${text.slice(0, TELEGRAM_MAX_TEXT - 1)}…`);

/** The Telegram implementation of DeliveryProvider. It registers itself; nothing else knows it exists. */
@Injectable()
export class TelegramProvider implements DeliveryProvider, OnModuleInit {
  readonly channel = NotificationChannel.TELEGRAM;
  readonly name = 'telegram-bot-api';
  /** Exposed so the poller / webhook handler talk to Telegram through the same client. */
  readonly api?: TelegramApi;

  constructor(
    private readonly config: IntegrationsConfig,
    private readonly registry: ProviderRegistry,
  ) {
    if (config.telegram.token) this.api = new TelegramApi({ token: config.telegram.token, apiBase: config.telegram.apiBase });
  }

  onModuleInit() {
    this.registry.register(this);
  }

  isEnabled() {
    return this.config.telegram.enabled && !!this.api;
  }

  async send(message: OutboundMessage): Promise<DeliveryOutcome> {
    if (!this.api || !this.isEnabled()) throw new ProviderError('PERMANENT', 'telegram is not configured', { code: 'NOT_CONFIGURED' });
    if (!/^-?\d{1,20}$/.test(message.address)) throw new ProviderError('RECIPIENT_UNREACHABLE', 'invalid telegram chat id', { code: 'BAD_ADDRESS' });
    const text = truncateForTelegram(message.title ? `${message.title}\n\n${message.body}` : message.body);
    const keyboard = message.buttons?.length ? { inline_keyboard: message.buttons.map((b) => [{ text: b.text, callback_data: b.data }]) } : undefined;
    const sent = await this.api.sendMessage(message.address, text, message.format === 'html', keyboard);
    return { providerMessageId: String(sent.message_id) };
  }

  async health() {
    if (!this.api || !this.isEnabled()) return { ok: false, detail: 'not configured' };
    try {
      const me = await this.api.getMe();
      return { ok: true, detail: me.username ? `@${me.username}` : undefined };
    } catch (e) {
      return { ok: false, detail: (e as Error).message };
    }
  }
}
