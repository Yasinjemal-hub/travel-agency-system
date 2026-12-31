import { NotificationChannel } from '@prisma/client';

/** A button under a message; `data` comes back when it is tapped (Telegram allows 64 bytes). */
export interface MessageButton {
  text: string;
  data: string;
}

/** What a provider is asked to send. The delivery layer has already resolved the address, rendered and escaped the text. */
export interface OutboundMessage {
  /** Idempotency handle (also used as the e-mail Message-ID). */
  deliveryId: string;
  correlationId?: string | null;
  channel: NotificationChannel;
  /** Telegram chat id (as a string) or an e-mail address. */
  address: string;
  title?: string;
  body: string;
  format: 'text' | 'html';
  /** E-mail only: a complete HTML document sent alongside `body` (the plain-text alternative). Other channels ignore it. */
  html?: string;
  /** Telegram only: one button per row. */
  buttons?: MessageButton[];
}

export interface DeliveryOutcome {
  providerMessageId?: string;
}

/**
 * The port every channel provider implements. Business and orchestration code knows a CHANNEL, never a vendor, so a
 * provider can be added or replaced without touching them (register it in the ProviderRegistry).
 */
export interface DeliveryProvider {
  readonly channel: NotificationChannel;
  readonly name: string;
  /** False when the provider is not configured: messages stay queued, they are never failed for it. */
  isEnabled(): boolean;
  /**
   * Optional test-mode gate (e-mail): false = this address must not receive anything. Checked when a message is queued,
   * again when it is sent, and inside send() itself. Providers without it allow every recipient.
   */
  allowsRecipient?(address: string | null | undefined): boolean;
  /** Resolves on success; throws ProviderError (classified) on failure. */
  send(message: OutboundMessage, opts?: { signal?: AbortSignal }): Promise<DeliveryOutcome>;
  health(): Promise<{ ok: boolean; detail?: string }>;
}
