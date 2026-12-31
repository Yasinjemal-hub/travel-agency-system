import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { safeErrorMessage } from '../../../common/logging/redact';
import { QueueService, queueEnabled, sleep } from '../../queue/queue.service';
import { IntegrationsConfig } from '../common/integrations.config';
import { InboundWebhookService } from './inbound-webhook.service';
import { TelegramProvider } from './telegram.provider';

export const JOB_INBOUND = 'inbound.telegram';
const POLL_SECONDS = 25;
const RETRY_MS = 15_000;

/**
 * How updates reach us, by mode (TELEGRAM_MODE):
 *   polling  local development: long polling (getUpdates). No public URL needed. ONE instance only.
 *   webhook  production: Telegram calls POST /api/v1/integrations/telegram/webhook; we register it at boot.
 *   off      nothing is received.
 * Either way updates are stored first (InboundWebhookService) and processed by the same handler.
 */
@Injectable()
export class TelegramConnectionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(TelegramConnectionService.name);
  private stopping = false;
  private offset: number | undefined;

  constructor(
    private readonly config: IntegrationsConfig,
    private readonly provider: TelegramProvider,
    private readonly inbound: InboundWebhookService,
    private readonly queue: QueueService,
  ) {}

  async onApplicationBootstrap() {
    const t = this.config.telegram;
    if (!queueEnabled() || !t.enabled || !this.provider.api) return; // never under Jest, never when off

    // Durable processing of stored updates (covers a crash between "stored" and "handled") + housekeeping.
    await this.queue.work(JOB_INBOUND, async () => {
      await this.inbound.sendForgottenRequests();
      await this.queue.pollFor(async () => (await this.inbound.processDue()).claimed, 50, 2);
    });
    await this.queue.schedule(JOB_INBOUND, '* * * * *');

    void this.connect(); // in the background: an unreachable Telegram must not hold up the start of the API
  }

  /** Telegram may be unreachable when the API starts: keep trying until it answers. */
  async connect(retryMs = RETRY_MS): Promise<void> {
    const t = this.config.telegram;
    const api = this.provider.api!;
    while (!this.stopping) {
      try {
        if (t.mode === 'webhook') {
          await api.setWebhook(t.webhookUrl!, t.webhookSecret!);
          this.log.log('Telegram webhook registered');
        } else if (t.mode === 'polling') {
          await api.deleteWebhook(); // polling and a webhook are mutually exclusive
          this.log.log('Telegram long polling started (development mode)');
          await this.pollLoop();
        }
        return;
      } catch (e) {
        this.log.error(`Telegram could not be started, trying again in ${retryMs / 1000} s: ${safeErrorMessage(e)}`);
        await sleep(retryMs);
      }
    }
  }

  onModuleDestroy() {
    this.stopping = true;
  }

  private async pollLoop() {
    const api = this.provider.api!;
    while (!this.stopping) {
      try {
        const updates = await api.getUpdates(this.offset, POLL_SECONDS);
        for (const u of updates) {
          this.offset = Math.max(this.offset ?? 0, Number(u.update_id) + 1);
          await this.inbound.receive(u.update_id, u);
        }
        if (updates.length) await this.inbound.processDue();
      } catch (e) {
        // 409 = another poller / a webhook is active; network trouble: wait, then try again
        this.log.warn(`Telegram polling error: ${safeErrorMessage(e)}`);
        await sleep(5_000);
      }
    }
  }
}
