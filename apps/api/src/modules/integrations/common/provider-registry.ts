import { Injectable } from '@nestjs/common';
import { NotificationChannel } from '@prisma/client';
import { DeliveryProvider } from './delivery-provider';

/**
 * Providers register themselves here from their own module, so the notification layer depends on this registry and
 * never on a vendor module (no import cycle, and a new provider needs no change elsewhere).
 */
@Injectable()
export class ProviderRegistry {
  private readonly providers = new Map<NotificationChannel, DeliveryProvider>();

  register(provider: DeliveryProvider) {
    this.providers.set(provider.channel, provider);
  }

  get(channel: NotificationChannel): DeliveryProvider | undefined {
    return this.providers.get(channel);
  }

  /** Enabled provider for the channel, or undefined (not registered / not configured). */
  enabled(channel: NotificationChannel): DeliveryProvider | undefined {
    const p = this.providers.get(channel);
    return p?.isEnabled() ? p : undefined;
  }

  all(): DeliveryProvider[] {
    return [...this.providers.values()];
  }
}
