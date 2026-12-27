import { BadRequestException, ConflictException, GoneException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { PassportCryptoService } from '../../common/crypto/passport-crypto.service';
import { customerPassportColumns } from '../customers/customer-passport';
import { generateLinkToken, hashToken, TOKEN_RE } from '../telegram-chats/telegram-chat-rules';
import { adoptContactMessages } from '../telegram-chats/telegram-contacts.service';
import { recordEvent } from '../events/record-event';
import { EVENT } from '../events/event-types';
import { RegisterCustomerDto } from './dto/register.dto';
import { assertCustomerPortalEnabled, portalLoginUrl, registrationTtlMinutes, registrationUrl } from './portal-config';

const err = (E: new (b: object) => Error, code: string, message: string) => new E({ code, message });

export const BCRYPT_COST = 12; // same as staff
/** Max new links per Telegram account per hour: /start spam cannot flood the table. */
export const MAX_LINKS_PER_HOUR = 10;

export interface TelegramIdentity {
  telegramUserId: bigint;
  chatId: bigint;
  username?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  languageCode?: string | null;
}

export type StartOutcome =
  | { kind: 'registered'; portalUrl: string }
  | { kind: 'linked-without-portal' }
  | { kind: 'link'; url: string; expiresAt: Date }
  | { kind: 'throttled' };

/**
 * Telegram self-registration: issues the personal link and turns it into a customer + Telegram link, atomically.
 * Knows nothing about sending messages (the bot / controller do that after the commit).
 */
@Injectable()
export class TelegramRegistrationService {
  private readonly log = new Logger(TelegramRegistrationService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: PassportCryptoService,
  ) {}

  /** The bot's reply to a bare /start. Re-issuing a link revokes the previous active one (one active link per account). */
  async onStart(id: TelegramIdentity): Promise<StartOutcome> {
    const chat = await this.prisma.telegramChat.findUnique({
      where: { telegramUserId: id.telegramUserId },
      include: { customer: { select: { passwordHash: true, isActive: true } } },
    });
    if (chat?.isVerified && chat.customer) {
      return chat.customer.passwordHash ? { kind: 'registered', portalUrl: portalLoginUrl() } : { kind: 'linked-without-portal' };
    }
    const now = new Date();
    const recent = await this.prisma.telegramRegistrationToken.count({
      where: { telegramUserId: id.telegramUserId, createdAt: { gt: new Date(now.getTime() - 3_600_000) } },
    });
    if (recent >= MAX_LINKS_PER_HOUR) return { kind: 'throttled' };

    const token = generateLinkToken();
    const expiresAt = new Date(now.getTime() + registrationTtlMinutes() * 60_000);
    await this.prisma.$transaction(async (tx) => {
      await tx.telegramRegistrationToken.updateMany({
        where: { telegramUserId: id.telegramUserId, consumedAt: null, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.telegramRegistrationToken.create({
        data: {
          tokenHash: hashToken(token),
          telegramUserId: id.telegramUserId,
          chatId: id.chatId,
          expiresAt,
          username: id.username?.slice(0, 255) ?? null,
          firstName: id.firstName?.slice(0, 255) ?? null,
          lastName: id.lastName?.slice(0, 255) ?? null,
          languageCode: id.languageCode?.slice(0, 20) ?? null,
        },
      });
    });
    return { kind: 'link', url: registrationUrl(token), expiresAt };
  }

  /** Validates a token for the registration page. Returns only what the form needs (never the Telegram user id). */
  async peek(token: string) {
    const row = await this.load(token);
    return { firstName: row.firstName, lastName: row.lastName, username: row.username, expiresAt: row.expiresAt };
  }

  private async load(token: string) {
    assertCustomerPortalEnabled(); // registering creates a login
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw err(NotFoundException, 'INVALID_TOKEN', 'This registration link is invalid');
    const row = await this.prisma.telegramRegistrationToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row || row.revokedAt) throw err(NotFoundException, 'INVALID_TOKEN', 'This registration link is invalid or was replaced by a newer one');
    if (row.consumedAt) throw err(GoneException, 'TOKEN_USED', 'This registration link has already been used');
    if (row.expiresAt <= new Date()) throw err(GoneException, 'TOKEN_EXPIRED', 'This registration link has expired. Send /start to the bot for a new one');
    return row;
  }

  /**
   * Creates the customer and links Telegram in ONE transaction that also consumes the token. Any failure (duplicate
   * phone, email, Telegram account...) rolls everything back, leaving the token usable so the person can correct the form.
   */
  async register(token: string, dto: RegisterCustomerDto) {
    if (dto.password !== dto.passwordConfirm) throw err(BadRequestException, 'PASSWORD_MISMATCH', 'Passwords do not match');
    const row = await this.load(token); // cheap checks first: nobody pays for a bcrypt hash with a bad token
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    const email = dto.email.trim();
    const emailNormalized = email.toLowerCase();
    const now = new Date();

    try {
      const customer = await this.prisma.$transaction(async (tx) => {
        // Atomic single-use claim: of two concurrent submissions of one token exactly one updates the row.
        const claim = await tx.telegramRegistrationToken.updateMany({
          where: { id: row.id, consumedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        if (claim.count !== 1) throw err(GoneException, 'TOKEN_USED', 'This registration link has already been used or has expired');

        // Business rules: never attach to, or merge with, an existing profile.
        if (await tx.customer.findUnique({ where: { phone: dto.phone }, select: { id: true } })) {
          throw err(ConflictException, 'PHONE_ALREADY_REGISTERED', 'This phone number already belongs to a customer profile. Please contact the agency; accounts are never merged automatically');
        }
        if (await tx.customer.findFirst({ where: { OR: [{ emailNormalized }, { email: { equals: email, mode: 'insensitive' } }] }, select: { id: true } })) {
          throw err(ConflictException, 'EMAIL_ALREADY_REGISTERED', 'This email address is already registered');
        }
        if (await tx.telegramChat.findFirst({ where: { OR: [{ telegramUserId: row.telegramUserId }, { chatId: row.chatId }] }, select: { id: true } })) {
          throw err(ConflictException, 'TELEGRAM_ACCOUNT_ALREADY_LINKED', 'This Telegram account is already linked to a customer');
        }

        const id = randomUUID(); // known up front: the passport ciphertext is bound to the row id
        const created = await tx.customer.create({
          data: {
            id,
            fullName: dto.fullName,
            phone: dto.phone,
            email,
            emailNormalized,
            nationality: dto.nationality || null,
            gender: dto.gender || null,
            address: dto.address || null,
            ...(dto.passportNo ? customerPassportColumns(this.crypto, id, dto.passportNo) : {}),
            passwordHash,
            registeredVia: 'TELEGRAM',
            registeredAt: now,
          },
          select: { id: true, fullName: true },
        });
        await tx.telegramChat.create({
          data: {
            customerId: created.id,
            chatId: row.chatId,
            telegramUserId: row.telegramUserId,
            username: row.username,
            firstName: row.firstName,
            lastName: row.lastName,
            isVerified: true,
            isActive: true,
            status: 'active',
            linkedAt: now,
          },
        });
        await adoptContactMessages(tx, row.chatId, created.id);
        await tx.telegramRegistrationToken.update({ where: { id: row.id }, data: { consumedByCustomerId: created.id } });
        // Same event an agent-created customer raises: staff are told, and the customer gets the welcome e-mail (if they have one and have not opted out).
        await recordEvent(tx, { type: EVENT.CUSTOMER_CREATED, aggregateType: 'customers', aggregateId: created.id, actorId: null, payload: { customerId: created.id, createdBy: null }, dedupeKey: `customer.created:${created.id}` });
        await tx.auditLog.create({ data: { action: 'CUSTOMER_SELF_REGISTERED', entityType: 'customer', entityId: created.id, after: JSON.stringify({ via: 'TELEGRAM' }) } });
        return created;
      });
      return { customer, chatId: row.chatId };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const target = String((e.meta as { target?: unknown } | undefined)?.target ?? '');
        if (target.includes('phone')) throw err(ConflictException, 'PHONE_ALREADY_REGISTERED', 'This phone number already belongs to a customer profile. Please contact the agency');
        if (target.includes('email')) throw err(ConflictException, 'EMAIL_ALREADY_REGISTERED', 'This email address is already registered');
        throw err(ConflictException, 'TELEGRAM_ACCOUNT_ALREADY_LINKED', 'This Telegram account is already linked to a customer');
      }
      throw e;
    }
  }
}
