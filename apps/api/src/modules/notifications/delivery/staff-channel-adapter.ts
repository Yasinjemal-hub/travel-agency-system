import { NotificationChannel } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { ProviderError } from '../../integrations/common/provider-error';
import { ProviderRegistry } from '../../integrations/common/provider-registry';
import { renderStaffNotification } from '../../integrations/telegram/telegram-templates';
import type { NotificationChannelAdapter } from '../notifications.service';

/**
 * Bridges a staff notification (user_notifications) to whichever provider is registered for its channel.
 * It resolves the address (the user's e-mail, or their linked Telegram chat); the provider only sends.
 */
export class StaffChannelAdapter implements NotificationChannelAdapter {
  constructor(
    readonly channel: NotificationChannel,
    private readonly registry: ProviderRegistry,
    private readonly prisma: PrismaService,
  ) {}

  get name() {
    return this.registry.get(this.channel)?.name ?? 'none';
  }

  isEnabled() {
    return !!this.registry.enabled(this.channel);
  }

  async send(n: Parameters<NotificationChannelAdapter['send']>[0]): Promise<{ providerMessageId?: string } | void> {
    const provider = this.registry.enabled(this.channel);
    if (!provider) throw new ProviderError('PERMANENT', `${this.channel} is not configured`, { code: 'NOT_CONFIGURED' });

    let address: string | undefined;
    if (this.channel === NotificationChannel.EMAIL) {
      address = (await this.prisma.user.findUnique({ where: { id: n.userId }, select: { email: true, isActive: true } }).then((u) => (u?.isActive ? u.email : undefined))) ?? undefined;
    } else if (this.channel === NotificationChannel.TELEGRAM) {
      const link = await this.prisma.staffTelegramLink.findUnique({ where: { userId: n.userId }, select: { chatId: true } });
      address = link?.chatId?.toString();
    }
    if (!address) throw new ProviderError('RECIPIENT_UNREACHABLE', `no ${this.channel} address for this user`, { code: 'NO_ADDRESS' });

    // Telegram gets the formatted, escaped template; e-mail keeps the plain title + body.
    if (this.channel === NotificationChannel.TELEGRAM) {
      return provider.send({ deliveryId: n.id, channel: this.channel, address, body: renderStaffNotification(n).html, format: 'html' });
    }
    return provider.send({ deliveryId: n.id, channel: this.channel, address, title: n.title, body: n.message, format: 'text' });
  }
}
