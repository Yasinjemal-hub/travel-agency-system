import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationStatus, NotificationType, Prisma, TicketStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { htmlToPlainText, renderTemplateBody, telegramHtmlProblems, unknownPlaceholders } from '../templates/template-render';
import { AudienceDto, MessageListQueryDto, PreviewBroadcastDto, SendBroadcastDto } from './messages.dto';

/** PER-02 */
export const MAX_RECIPIENTS = 5000;
const CHUNK = 1000;
const BROADCAST_PLACEHOLDERS = ['{customer_name}', '{agency_name}', '{agency_phone}'];

const dayStart = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00.000+03:00`);
const dayEnd = (d: string) => new Date(`${d.slice(0, 10)}T23:59:59.999+03:00`);
const bad = (code: string, message: string) => new BadRequestException({ code, message });

export function audienceWhere(a: AudienceDto, now = new Date()): Prisma.CustomerWhereInput {
  const travel = a.departFrom || a.departTo || a.destination || a.airline || a.hasUpcomingTravel;
  if (!a.everyone && !a.customerIds?.length && !travel) throw bad('AUDIENCE_REQUIRED', 'Choose who receives the message');
  if (a.departFrom && a.departTo && a.departTo.slice(0, 10) < a.departFrom.slice(0, 10)) throw bad('INVALID_DATE_RANGE', 'The last departure day is before the first');
  const depart: Prisma.SaleSegmentWhereInput[] = [];
  if (a.departFrom) depart.push({ departAt: { gte: dayStart(a.departFrom) } });
  if (a.departTo) depart.push({ departAt: { lte: dayEnd(a.departTo) } });
  if (a.hasUpcomingTravel) depart.push({ departAt: { gt: now } });
  if (a.destination) depart.push({ destination: { equals: a.destination, mode: 'insensitive' } });
  if (a.airline) depart.push({ airline: { contains: a.airline, mode: 'insensitive' } });
  return {
    isActive: true,
    ...(a.customerIds?.length ? { id: { in: a.customerIds } } : {}),
    ...(travel ? { sales: { some: { ticketStatus: { notIn: [TicketStatus.CANCELLED, TicketStatus.REFUNDED] }, segments: { some: { AND: depart } } } } } : {}),
  };
}

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  // ───────────── broadcasts (TG-07) ─────────────

  private async recipients(db: Prisma.TransactionClient | PrismaService, audience: AudienceDto) {
    const rows = await db.customer.findMany({
      where: audienceWhere(audience),
      orderBy: { id: 'asc' },
      take: MAX_RECIPIENTS + 1,
      select: {
        id: true,
        fullName: true,
        telegramChats: { where: { isVerified: true, isActive: true, status: 'active', chatId: { not: null } }, orderBy: { linkedAt: 'desc' }, take: 1, select: { chatId: true, broadcastOptOut: true } },
      },
    });
    if (rows.length > MAX_RECIPIENTS) throw bad('AUDIENCE_TOO_LARGE', `A broadcast can reach up to ${MAX_RECIPIENTS} customers; narrow the filters`);
    const linked = rows.filter((r) => r.telegramChats.length);
    const reachable = linked.filter((r) => !r.telegramChats[0].broadcastOptOut);
    return { total: rows.length, noChat: rows.length - linked.length, optedOut: linked.length - reachable.length, reachable };
  }

  private validate(dto: PreviewBroadcastDto) {
    const unknown = unknownPlaceholders(dto.body, BROADCAST_PLACEHOLDERS);
    if (unknown.length) throw bad('UNKNOWN_PLACEHOLDER', `${unknown.join(', ')} cannot be used in a broadcast. Allowed: ${BROADCAST_PLACEHOLDERS.join(', ')}`);
    const problems = dto.parseMode === 'HTML' ? telegramHtmlProblems(dto.body) : [];
    if (problems.length) throw bad('INVALID_MARKUP', `Telegram would reject the formatting: ${problems.join('; ')}`);
  }

  private async renderer(dto: PreviewBroadcastDto) {
    const cfg = await this.settings.get();
    return (customerName: string) => renderTemplateBody(dto.body, { customer_name: customerName, agency_name: cfg.agencyName, agency_phone: cfg.agencyPhone }, dto.parseMode === 'HTML');
  }

  async preview(dto: PreviewBroadcastDto) {
    this.validate(dto);
    const r = await this.recipients(this.prisma, dto.audience);
    const sample = (await this.renderer(dto))(r.reachable[0]?.fullName ?? 'Abebe Bikila');
    return {
      total: r.total,
      reachable: r.reachable.length,
      noChat: r.noChat,
      optedOut: r.optedOut,
      sampleRecipients: r.reachable.slice(0, 5).map((c) => c.fullName),
      sampleText: dto.parseMode === 'HTML' ? htmlToPlainText(sample) : sample,
    };
  }

  /**
   * Queues one message per reachable customer, in one transaction with the broadcast and its audit entry: either everything
   * is queued or nothing. The delivery worker sends them in the background, throttled, after customers' own messages.
   */
  async send(dto: SendBroadcastDto, actor: { id: string; ipAddress?: string | null }) {
    this.validate(dto);
    const render = await this.renderer(dto);
    const parseMode = dto.parseMode ?? 'TEXT';
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const r = await this.recipients(tx, dto.audience);
          if (await tx.broadcast.count({ where: { id: dto.id } })) return; // a repeated request: already queued
          if (r.reachable.length !== dto.confirmedRecipients) {
            throw new ConflictException({ code: 'AUDIENCE_CHANGED', message: `The audience changed: ${r.reachable.length} customers can be reached now. Check the preview and confirm again.` });
          }
          const counts = { recipientCount: r.total, queuedCount: r.reachable.length, noChatCount: r.noChat, optedOutCount: r.optedOut };
          await tx.broadcast.create({
            data: { id: dto.id, title: dto.title, body: dto.body, parseMode, audience: JSON.parse(JSON.stringify(dto.audience)), ...counts, createdBy: actor.id },
          });
          for (let i = 0; i < r.reachable.length; i += CHUNK) {
            await tx.notification.createMany({
              data: r.reachable.slice(i, i + CHUNK).map((c) => ({
                type: NotificationType.BROADCAST,
                customerId: c.id,
                chatId: c.telegramChats[0].chatId,
                body: render(c.fullName),
                parseMode,
                broadcastId: dto.id,
                relatedType: 'broadcasts',
                relatedId: dto.id,
                idempotencyKey: `broadcast:${dto.id}:${c.id}`,
                createdBy: actor.id,
              })),
            });
          }
          await tx.auditLog.create({
            data: {
              userId: actor.id,
              action: 'BROADCAST_SENT',
              entityType: 'broadcasts',
              entityId: dto.id,
              after: JSON.stringify({ title: dto.title, body: dto.body, audience: dto.audience, ...counts }),
              ipAddress: actor.ipAddress ?? null,
            },
          });
        },
        { timeout: 60_000 },
      );
    } catch (e) {
      // Two identical requests at the same moment: the primary key let exactly one through.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    return this.broadcast(dto.id);
  }

  private async withDelivery<T extends { id: string }>(rows: T[]) {
    const counts = await this.prisma.notification.groupBy({ by: ['broadcastId', 'status'], where: { broadcastId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
    return rows.map((r) => {
      const n = (...s: NotificationStatus[]) => counts.filter((c) => c.broadcastId === r.id && s.includes(c.status)).reduce((sum, c) => sum + c._count._all, 0);
      return { ...r, delivery: { waiting: n('QUEUED', 'SENDING'), sent: n('SENT'), failed: n('FAILED'), skipped: n('SKIPPED', 'CANCELLED') } };
    });
  }

  async broadcasts(page = 1, pageSize = 25) {
    const [rows, total] = await Promise.all([
      this.prisma.broadcast.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize, include: { creator: { select: { id: true, name: true } } } }),
      this.prisma.broadcast.count(),
    ]);
    return { data: await this.withDelivery(rows), total, page, pageSize };
  }

  async broadcast(id: string) {
    const row = await this.prisma.broadcast.findUnique({ where: { id }, include: { creator: { select: { id: true, name: true } } } });
    if (!row) throw new NotFoundException('Broadcast not found');
    return (await this.withDelivery([row]))[0];
  }

  // ───────────── history (TG-08) ─────────────

  async list(q: MessageListQueryDto) {
    const { page = 1, pageSize = 25 } = q;
    const search = q.q?.trim();
    const where: Prisma.NotificationWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.channel ? { channel: q.channel } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.broadcastId ? { broadcastId: q.broadcastId } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: dayStart(q.from) } : {}), ...(q.to ? { lte: dayEnd(q.to) } : {}) } } : {}),
      ...(search ? { customer: { OR: [{ fullName: { contains: search, mode: 'insensitive' } }, { phone: { contains: search.replace(/[\s-]/g, '') } }] } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true, type: true, channel: true, status: true, subject: true, body: true, parseMode: true, scheduledFor: true, sentAt: true, attempts: true,
          failureKind: true, error: true, telegramMessageId: true, relatedType: true, relatedId: true, broadcastId: true, createdAt: true, createdBy: true,
          customer: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.notification.count({ where }),
    ]);
    const ids = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    return {
      data: rows.map(({ parseMode, createdBy, telegramMessageId, ...r }) => ({
        ...r,
        telegramMessageId: telegramMessageId?.toString() ?? null,
        body: parseMode === 'HTML' ? htmlToPlainText(r.body) : r.body,
        sentBy: users.find((u) => u.id === createdBy) ?? null,
        canRetry: r.status === 'FAILED',
      })),
      total,
      page,
      pageSize,
    };
  }
}
