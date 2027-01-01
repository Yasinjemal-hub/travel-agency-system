import { BadRequestException, ConflictException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TelegramChat, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ChangeTelegramChatStatusDto, UpdateTelegramProfileDto, VerifyTelegramDto } from './dto/telegram-chat.dto';
import { EVENT } from '../events/event-types';
import { recordEvent } from '../events/record-event';
import { adoptContactMessages, SHOWN_MESSAGES, TelegramSender } from './telegram-contacts.service';
import { generateLinkToken, hashToken, maskId, TTL_MINUTES } from './telegram-chat-rules';

export interface ChatActor {
  id: string | null; // null for the bot
  role?: UserRole;
  ipAddress?: string | null;
}

export interface LinkedByPhone {
  customerId: string;
  created: boolean;
  /** What the person wrote before, oldest first. */
  messages: Array<{ text: string; fileId: string | null }>;
}

const err = (E: new (b: object) => Error, code: string, message: string) => new E({ code, message });

@Injectable()
export class TelegramChatsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Staff starts a link: only a hashed, expiring, single-use token is stored; the raw token is returned once. */
  async link(customerId: string, actor: ChatActor) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, isActive: true } });
    if (!customer || !customer.isActive) throw err(NotFoundException, 'CUSTOMER_NOT_FOUND', 'Customer not found');

    const token = generateLinkToken();
    const expiresAt = new Date(Date.now() + TTL_MINUTES() * 60_000);

    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockCustomer(tx, customerId);
      const verified = await tx.telegramChat.findFirst({ where: { customerId, isVerified: true }, select: { id: true } });
      if (verified) {
        throw err(ConflictException, 'CUSTOMER_ALREADY_LINKED', 'This customer already has a verified Telegram account; unlink it first');
      }
      // One live token per customer: issuing a new one revokes earlier unused ones.
      await tx.telegramChat.deleteMany({ where: { customerId, isVerified: false, chatId: null } });
      const created = await tx.telegramChat.create({
        data: { customerId, status: 'pending', isVerified: false, isActive: true, linkCode: hashToken(token), linkCodeExpiresAt: expiresAt },
      });
      await this.audit(tx, actor, 'TELEGRAM_LINK_ISSUED', created.id, null, { customerId, expiresAt }); // never the token
      return created;
    });

    const bot = process.env.TELEGRAM_BOT_USERNAME || 'TravelAgencyEtBot';
    return { id: row.id, token, deepLink: `https://t.me/${bot}?start=${token}`, expiresAt };
  }

  /** The bot proves the Telegram identity; the token proves the staff-issued customer. Both are needed. */
  async verify(dto: VerifyTelegramDto, actor: ChatActor) {
    const hash = hashToken(dto.token);
    const now = new Date();

    const result = await this.guardUnique(() =>
      this.prisma.$transaction(async (tx) => {
        // New rows hold the hash. Legacy rows (customers module) hold the raw 32-char code, so the raw value is also
        // tried, but never when it looks like a stored hash: a leaked database value must not work as a token.
        const candidates = /^[0-9a-f]{64}$/.test(dto.token) ? [hash] : [hash, dto.token];
        const pending = await tx.telegramChat.findFirst({
          where: { linkCode: { in: candidates }, isVerified: false, customerId: { not: null } },
        });
        if (!pending) throw err(BadRequestException, 'INVALID_TOKEN', 'This link is invalid or has already been used');
        if (!pending.linkCodeExpiresAt || pending.linkCodeExpiresAt <= now) {
          throw err(GoneException, 'TOKEN_EXPIRED', 'This link has expired; ask for a new one');
        }
        const customerId = pending.customerId!;
        await this.lockCustomer(tx, customerId);

        const customer = await tx.customer.findUnique({ where: { id: customerId }, select: { isActive: true } });
        if (!customer?.isActive) throw err(BadRequestException, 'INVALID_TOKEN', 'This link is invalid or has already been used');

        const otherVerified = await tx.telegramChat.findFirst({ where: { customerId, isVerified: true, id: { not: pending.id } }, select: { id: true } });
        if (otherVerified) throw err(ConflictException, 'CUSTOMER_ALREADY_LINKED', 'This customer already has a verified Telegram account');

        const inUse = await tx.telegramChat.findFirst({
          where: { id: { not: pending.id }, OR: [{ telegramUserId: BigInt(dto.telegramUserId) }, { chatId: BigInt(dto.chatId) }] },
          select: { id: true },
        });
        if (inUse) {
          throw err(ConflictException, 'TELEGRAM_ACCOUNT_ALREADY_LINKED', 'This Telegram account is already linked to a customer');
        }

        // Atomic single-use claim: of two concurrent verifications of one token, exactly one updates a row.
        const claim = await tx.telegramChat.updateMany({
          where: { id: pending.id, linkCode: pending.linkCode, isVerified: false, linkCodeExpiresAt: { gt: now } },
          data: {
            linkCode: null,
            linkCodeExpiresAt: null,
            chatId: BigInt(dto.chatId),
            telegramUserId: BigInt(dto.telegramUserId),
            username: dto.username ?? null,
            firstName: dto.firstName ?? null,
            lastName: dto.lastName ?? null,
            isVerified: true,
            isActive: true,
            status: 'active',
            linkedAt: now,
          },
        });
        if (claim.count !== 1) throw err(BadRequestException, 'INVALID_TOKEN', 'This link is invalid or has already been used');

        await adoptContactMessages(tx, BigInt(dto.chatId), customerId);
        const done = await tx.telegramChat.findUniqueOrThrow({ where: { id: pending.id } });
        await this.audit(tx, actor, 'TELEGRAM_VERIFIED', done.id, null, { customerId, telegramUserId: maskId(done.telegramUserId) });
        return done;
      }),
    );
    return this.view(result, UserRole.SUPPORT_AGENT); // the bot never needs the raw identifiers back
  }

  /**
   * CR-003: links the chat of somebody who shared their own number (Telegram vouches for it). The customer with that number is
   * linked; without one, a customer is created from the Telegram name. Null, and nothing changed, when an agent has to look at
   * it: the customer is inactive, has another Telegram account, or was unlinked by staff (Start must not undo that).
   */
  async linkByPhone(s: TelegramSender, phone: string): Promise<LinkedByPhone | null> {
    return this.prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tg-phone:' + phone}))`;
        const known = await tx.customer.findUnique({ where: { phone }, select: { id: true, isActive: true } });
        if (known) {
          if (!known.isActive) return null;
          await this.lockCustomer(tx, known.id);
          if (await tx.telegramChat.findFirst({ where: { customerId: known.id, isVerified: true }, select: { id: true } })) return null;
          if (await this.unlinkedByStaff(tx, known.id)) return null;
        }
        if (await tx.telegramChat.findFirst({ where: { OR: [{ telegramUserId: s.telegramUserId }, { chatId: s.chatId }] }, select: { id: true } })) return null;

        const names = { username: s.username?.slice(0, 255) || null, firstName: s.firstName?.slice(0, 255) || null, lastName: s.lastName?.slice(0, 255) || null };
        const now = new Date();
        const customerId = known?.id ?? (await this.createFromTelegram(tx, [names.firstName, names.lastName].filter(Boolean).join(' '), phone, now));
        await tx.telegramChat.deleteMany({ where: { customerId, isVerified: false, chatId: null } }); // a personal link still waiting is not needed any more
        const chat = await tx.telegramChat.create({
          data: { customerId, chatId: s.chatId, telegramUserId: s.telegramUserId, ...names, isVerified: true, isActive: true, status: 'active', linkedAt: now },
        });
        // Until now staff saw these with the contact, which leaves that list: the caller passes them on to the inbox.
        const latest = await tx.incomingMessage.findMany({
          where: { chatId: s.chatId, customerId: null },
          orderBy: { receivedAt: 'desc' },
          take: SHOWN_MESSAGES,
          select: { text: true, file: { select: { id: true } } },
        });
        await adoptContactMessages(tx, s.chatId, customerId);
        await this.audit(tx, { id: null }, 'TELEGRAM_AUTO_LINKED', chat.id, null, { customerId, telegramUserId: maskId(s.telegramUserId), customerCreated: !known });
        return { customerId, created: !known, messages: latest.reverse().map((m) => ({ text: m.text, fileId: m.file?.id ?? null })) };
      })
      .catch((e) => {
        // Somebody else (an agent, or the same person's second tap) was first: the contact stays, and the next Start tries again.
        if (e?.code === 'P2002') return null;
        throw e;
      });
  }

  /** Like an agent-created customer: staff are told. The name is what the person calls themselves on Telegram; agents correct it. */
  private async createFromTelegram(tx: Prisma.TransactionClient, name: string, phone: string, now: Date) {
    const { id } = await tx.customer.create({ data: { fullName: name.slice(0, 255) || 'Telegram customer', phone, registeredVia: 'TELEGRAM', registeredAt: now }, select: { id: true } });
    await recordEvent(tx, { type: EVENT.CUSTOMER_CREATED, aggregateType: 'customers', aggregateId: id, actorId: null, payload: { customerId: id, createdBy: null }, dedupeKey: `customer.created:${id}` });
    return id;
  }

  /** Whether staff ever removed a working link of this customer. Cancelling a link nobody had used does not count. */
  private async unlinkedByStaff(tx: Prisma.TransactionClient, customerId: string): Promise<boolean> {
    // Written by unlink() below (about the chat) and by the customer profile (about the customer).
    const removed = await tx.auditLog.findMany({ where: { action: 'TELEGRAM_UNLINKED', OR: [{ entityId: customerId }, { before: { contains: customerId } }] }, select: { before: true } });
    return removed.some(({ before }) => {
      const was = JSON.parse(before ?? '{}');
      return was.isVerified === true || !!was.telegramChats?.some((c: { chatId: string | null }) => c.chatId);
    });
  }

  /** Bot-driven: Telegram names change; the verified account (by Telegram user id) keeps its profile current. */
  async updateProfile(dto: UpdateTelegramProfileDto, actor: ChatActor) {
    const chat = await this.prisma.telegramChat.findUnique({ where: { telegramUserId: BigInt(dto.telegramUserId) } });
    if (!chat || !chat.isVerified) throw err(NotFoundException, 'TELEGRAM_CHAT_NOT_FOUND', 'No verified Telegram chat for this account');
    const data: Prisma.TelegramChatUpdateInput = {};
    for (const k of ['username', 'firstName', 'lastName'] as const) if (dto[k] !== undefined) data[k] = dto[k];
    if (!Object.keys(data).length) throw err(BadRequestException, 'NO_CHANGES', 'Nothing to update');

    const updated = await this.prisma.$transaction(async (tx) => {
      const u = await tx.telegramChat.update({ where: { id: chat.id }, data });
      await this.audit(tx, actor, 'TELEGRAM_PROFILE_UPDATED', chat.id, this.names(chat), this.names(u));
      return u;
    });
    return this.view(updated, UserRole.SUPPORT_AGENT);
  }

  async getForCustomer(customerId: string, role: UserRole) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) throw err(NotFoundException, 'CUSTOMER_NOT_FOUND', 'Customer not found');
    const rows = await this.prisma.telegramChat.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' } });
    const chat = rows.find((r) => r.isVerified) ?? null;
    const pending = rows.find((r) => !r.isVerified && r.linkCodeExpiresAt);
    return {
      customerId,
      chat: chat ? this.view(chat, role) : null,
      // Never the token or its hash: only whether a link is outstanding.
      pendingLink: pending?.linkCodeExpiresAt ? { expiresAt: pending.linkCodeExpiresAt, expired: pending.linkCodeExpiresAt <= new Date() } : null,
    };
  }

  async setStatus(id: string, dto: ChangeTelegramChatStatusDto, actor: ChatActor) {
    return this.prisma.$transaction(async (tx) => {
      const chat = await tx.telegramChat.findUnique({ where: { id } });
      if (!chat) throw err(NotFoundException, 'TELEGRAM_CHAT_NOT_FOUND', 'Telegram chat not found');
      if (!chat.isVerified) throw err(ConflictException, 'CHAT_NOT_VERIFIED', 'Only a verified chat can be activated or deactivated');
      if (chat.isActive === dto.isActive) return this.view(chat, actor.role!); // harmless repeat: no change, no audit
      const updated = await tx.telegramChat.update({ where: { id }, data: { isActive: dto.isActive, status: dto.isActive ? 'active' : 'blocked' } });
      await this.audit(tx, actor, dto.isActive ? 'TELEGRAM_ACTIVATED' : 'TELEGRAM_DEACTIVATED', id, { isActive: chat.isActive }, { isActive: dto.isActive, reason: dto.reason ?? null });
      return this.view(updated, actor.role!);
    });
  }

  async unlink(id: string, actor: ChatActor) {
    return this.prisma.$transaction(async (tx) => {
      const chat = await tx.telegramChat.findUnique({ where: { id } });
      if (!chat) throw err(NotFoundException, 'TELEGRAM_CHAT_NOT_FOUND', 'Telegram chat not found');
      await tx.telegramChat.delete({ where: { id } });
      await this.audit(tx, actor, 'TELEGRAM_UNLINKED', id, { customerId: chat.customerId, isVerified: chat.isVerified, telegramUserId: maskId(chat.telegramUserId) }, null);
      return { message: chat.isVerified ? 'Telegram account unlinked' : 'Pending link revoked', id };
    });
  }

  // ───────────── helpers ─────────────

  /** Telegram identifiers are personal data: administrators see them in full, everyone else a masked form. */
  view(c: TelegramChat, role: UserRole) {
    const full = role === UserRole.ADMIN;
    return {
      id: c.id,
      customerId: c.customerId,
      isVerified: c.isVerified,
      isActive: c.isActive,
      status: c.status,
      username: c.username,
      firstName: c.firstName,
      lastName: c.lastName,
      telegramUserId: full ? c.telegramUserId?.toString() ?? null : maskId(c.telegramUserId),
      chatId: full ? c.chatId?.toString() ?? null : maskId(c.chatId),
      linkedAt: c.linkedAt,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    };
  }

  private names = (c: TelegramChat) => ({ username: c.username, firstName: c.firstName, lastName: c.lastName });

  /** Serialises link/verify per customer so two parallel requests cannot both pass the "already linked" check. */
  private async lockCustomer(tx: Prisma.TransactionClient, customerId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tg-link:' + customerId}))`;
  }

  private async audit(tx: Prisma.TransactionClient, actor: ChatActor, action: string, entityId: string, before: unknown, after: unknown) {
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action,
        entityType: 'telegram_chats',
        entityId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: actor.ipAddress ?? null,
      },
    });
  }

  /** Unique-index backstop behind the checks above (races, legacy rows). */
  private async guardUnique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e: any) {
      if (e?.code === 'P2002') {
        throw err(ConflictException, 'TELEGRAM_ACCOUNT_ALREADY_LINKED', 'This Telegram account or customer is already linked');
      }
      throw e;
    }
  }
}
