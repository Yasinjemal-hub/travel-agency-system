import { Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { normalizePhone } from '../customers/dto/customer.dto';
import { EVENT } from '../events/event-types';
import { recordEvent } from '../events/record-event';
import { FILE_FIELDS } from '../integrations/telegram/contact-buttons';
import { maskId } from './telegram-chat-rules';

/** Who is writing: always taken from Telegram's own fields, never from typed text. */
export interface TelegramSender {
  telegramUserId: bigint;
  chatId: bigint;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

/** Anyone can write to the bot: at most this many messages per unlinked chat are stored in 24 hours. */
export const MAX_CONTACT_MESSAGES_PER_DAY = 50;
/** The newest messages shown with each contact. */
export const SHOWN_MESSAGES = 10;
const DAY_MS = 86_400_000;

const name = (v?: string | null) => v?.slice(0, 255) || null;

/** The number Telegram shares is international but may lack the "+". Null when it is not a usable number. */
export function contactPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '').replace(/^00/, '');
  const phone = normalizePhone(`+${digits}`);
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

/** Once a chat belongs to a customer, what the person wrote before that belongs to the customer too. */
export function adoptContactMessages(tx: Prisma.TransactionClient, chatId: bigint, customerId: string) {
  return tx.incomingMessage.updateMany({ where: { chatId, customerId: null }, data: { customerId } });
}

/**
 * CR-002: people who reach the bot and are not linked to a customer, so that staff can see and call them. Once they share their
 * own number they are linked by TelegramChatsService.linkByPhone (CR-003); who stays here needs an agent.
 */
@Injectable()
export class TelegramContactsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates the contact or refreshes its name. False for a staff member's own chat, which is not a contact. */
  async save(s: TelegramSender): Promise<boolean> {
    if (await this.prisma.staffTelegramLink.findFirst({ where: { OR: [{ telegramUserId: s.telegramUserId }, { chatId: s.chatId }] }, select: { id: true } })) return false;
    const names = { username: name(s.username), firstName: name(s.firstName), lastName: name(s.lastName) };
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.telegramContact.createMany({ data: [{ telegramUserId: s.telegramUserId, chatId: s.chatId, ...names }], skipDuplicates: true });
      const contact = await tx.telegramContact.update({ where: { telegramUserId: s.telegramUserId }, data: { ...names, lastSeenAt: new Date() }, select: { id: true } });
      if (!count) return;
      await recordEvent(tx, {
        type: EVENT.TELEGRAM_CONTACT_CREATED,
        aggregateType: 'telegram_contacts',
        aggregateId: contact.id,
        actorId: null,
        dedupeKey: `telegram_contact.created:${contact.id}`,
        payload: { contactId: contact.id },
      });
    });
    return true;
  }

  /** Stores what an unlinked person wrote. `first` = nothing else from this chat in the last 24 hours. */
  async addMessage(chatId: bigint, text: string, file?: { kind: string; fileId: string; fileName: string; sizeBytes: number | null }): Promise<{ stored: boolean; first: boolean }> {
    const recent = await this.prisma.incomingMessage.count({ where: { chatId, customerId: null, receivedAt: { gt: new Date(Date.now() - DAY_MS) } } });
    if (recent >= MAX_CONTACT_MESSAGES_PER_DAY) return { stored: false, first: false };
    await this.prisma.incomingMessage.create({ data: { chatId, customerId: null, text: text.slice(0, 4000), ...(file ? { file: { create: file } } : {}) } });
    return { stored: true, first: recent === 0 };
  }

  async setPhone(telegramUserId: bigint, phone: string) {
    await this.prisma.telegramContact.update({ where: { telegramUserId }, data: { phone } });
  }

  /** The people still waiting for a profile, newest activity first. Linked ones are left out: they are customers now. */
  async list(query: PaginationQueryDto, role: UserRole) {
    const { page = 1, pageSize = 25 } = query;
    const q = query.q?.trim();
    const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const digits = q?.replace(/\D/g, '');
    const where = Prisma.sql`
      NOT EXISTS (SELECT 1 FROM telegram_chats t WHERE t.telegram_user_id = c.telegram_user_id AND t.is_verified)
      ${like ? Prisma.sql`AND (concat_ws(' ', c.first_name, c.last_name) ILIKE ${like} OR c.username ILIKE ${like.replace('%@', '%')} ${digits ? Prisma.sql`OR c.phone LIKE ${`%${digits.replace(/^0/, '')}%`}` : Prisma.empty})` : Prisma.empty}`;

    const [ids, [{ total }]] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT c.id FROM telegram_contacts c WHERE ${where} ORDER BY c.last_seen_at DESC, c.id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`),
      this.prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`SELECT count(*)::int AS total FROM telegram_contacts c WHERE ${where}`),
    ]);
    const rows = await this.prisma.telegramContact.findMany({ where: { id: { in: ids.map((r) => r.id) } }, orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }] });
    const phones = rows.flatMap((r) => (r.phone ? [r.phone] : []));
    const [customers, messages] = await Promise.all([
      this.prisma.customer.findMany({ where: { phone: { in: phones } }, select: { id: true, fullName: true, phone: true } }),
      Promise.all(rows.map((r) => this.prisma.incomingMessage.findMany({ where: { chatId: r.chatId, customerId: null }, orderBy: { receivedAt: 'desc' }, take: SHOWN_MESSAGES, select: { id: true, text: true, receivedAt: true, file: { select: FILE_FIELDS } } }))),
    ]);
    const customerOf = new Map(customers.map(({ phone, ...c }) => [phone, c]));

    return {
      data: rows.map((r, i) => ({
        id: r.id,
        username: r.username,
        firstName: r.firstName,
        lastName: r.lastName,
        phone: r.phone,
        telegramUserId: role === UserRole.ADMIN ? r.telegramUserId.toString() : maskId(r.telegramUserId),
        createdAt: r.createdAt,
        lastSeenAt: r.lastSeenAt,
        /** A profile that already has this number. Staff still send it a personal link to connect the chat. */
        customer: (r.phone && customerOf.get(r.phone)) || null,
        messages: messages[i],
      })),
      total,
      page,
      pageSize,
    };
  }
}
