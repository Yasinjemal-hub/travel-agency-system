import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InquiryStatus, Prisma } from '@prisma/client';
import { auditTime } from '../../common/utils/audit-time';
import { ReferenceService } from '../../common/references/reference.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EVENT } from '../events/event-types';
import { recordEvent } from '../events/record-event';
import { customerConditions, resolveTrip } from '../inquiries/inquiries.service';
import { DELIVERED_REASON } from '../inquiries/options-delivered';
import { routeOf } from '../inquiries/trip-legs';
import { SettingsService } from '../settings/settings.service';
import { generateLinkToken, hashToken, TOKEN_RE } from '../telegram-chats/telegram-chat-rules';
import { PublicInquiryDto } from './public-inquiry.dto';

export const WEBSITE_CHANNEL = 'website';
export const LINK_DAYS = 90;
/** WEB-05: enough for a family planning several trips, not for flooding the sales team. */
export const MAX_PER_PHONE_PER_DAY = 3;
const DAY_MS = 86_400_000;

/** What the visitor is told about the progress; staff statuses stay internal. */
export type PublicStage = 'WORKING' | 'OPTIONS_READY' | 'BOOKED' | 'CLOSED';
const STAGE: Record<InquiryStatus, PublicStage> = {
  NEW: 'WORKING',
  ASSIGNED: 'WORKING',
  IN_PROGRESS: 'WORKING',
  PRICE_CONFIRMED: 'WORKING',
  RESPONSE_SENT: 'OPTIONS_READY',
  CONVERTED_TO_SALE: 'BOOKED',
  CLOSED: 'CLOSED',
  CANCELLED: 'CLOSED',
};

/**
 * CR-001 phase 1: inquiries sent from the website without an account. Everything here is reachable by anyone, so:
 *  - nothing in an answer depends on whether the phone number is already a customer (WEB-04);
 *  - the private link is the only way to read an inquiry back, and it shows that inquiry only (WEB-02, WEB-03).
 */
@Injectable()
export class PublicInquiriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferenceService,
    private readonly settings: SettingsService,
  ) {}

  async agency() {
    const s = await this.settings.get();
    return { name: s.agencyName, phone: s.agencyPhone, inquiriesOpen: s.websiteInquiriesEnabled };
  }

  async create(dto: PublicInquiryDto, ipAddress: string | null) {
    if (!(await this.settings.get()).websiteInquiriesEnabled) {
      throw new ForbiddenException({ code: 'ONLINE_INQUIRIES_OFF', message: 'Online requests are closed at the moment. Please contact the agency' });
    }
    const trip = resolveTrip(dto);
    const token = generateLinkToken();
    const expiresAt = new Date(Date.now() + LINK_DAYS * DAY_MS);
    // A robot filled the hidden field: it gets an ordinary answer and nothing is recorded.
    if (dto.website?.trim()) return { reference: `INQ-${new Date().getFullYear()}-00000`, token, expiresAt };

    const reference = await this.prisma.$transaction(async (tx) => {
      // one at a time per phone number: two requests at once must not create the customer twice or pass the limit together
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`website-inquiry:${dto.phone}`}, 0))`;
      const known = await tx.customer.findUnique({ where: { phone: dto.phone }, select: { id: true, fullName: true, isActive: true } });
      if (known && !known.isActive) {
        // WEB-04: worded so that it does not say the number is known
        throw new ConflictException({ code: 'CANNOT_RECORD_ONLINE', message: 'We could not take this request online. Please call the agency' });
      }
      if (known) {
        const today = await tx.inquiry.count({ where: { customerId: known.id, channel: WEBSITE_CHANNEL, createdAt: { gt: new Date(Date.now() - DAY_MS) } } });
        if (today >= MAX_PER_PHONE_PER_DAY) {
          throw new HttpException({ code: 'TOO_MANY_REQUESTS', message: 'You have sent several requests today. Please call the agency to add another' }, HttpStatus.TOO_MANY_REQUESTS);
        }
      }
      const customerId = known?.id ?? (await this.newCustomer(tx, dto, ipAddress));
      // The profile is never changed from here: anybody can type anybody's number.
      const otherName = known && known.fullName.trim().toLowerCase() !== dto.fullName.trim().toLowerCase();
      const notes = [otherName ? `[Website] The visitor gave the name "${dto.fullName}". Check that this is the same person.` : null, dto.notes || null].filter(Boolean).join('\n') || null;

      const inquiry = await tx.inquiry.create({
        data: {
          reference: await this.references.next('INQ', tx),
          customerId,
          tripType: dto.tripType,
          origin: trip.origin,
          destination: trip.destination,
          travelDate: new Date(trip.travelDate),
          returnDate: trip.returnDate ? new Date(trip.returnDate) : null,
          legs: trip.legs ? (trip.legs as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
          adults: dto.adults ?? 1,
          children: dto.children ?? 0,
          infants: dto.infants ?? 0,
          preferredAirline: dto.preferredAirline || null,
          travelClass: dto.travelClass,
          channel: WEBSITE_CHANNEL,
          notes,
          status: InquiryStatus.NEW,
        },
      });
      await tx.inquiryPublicLink.create({ data: { inquiryId: inquiry.id, tokenHash: hashToken(token), expiresAt } });
      await this.audit(tx, 'inquiries', inquiry.id, inquiry, ipAddress);
      await recordEvent(tx, {
        type: EVENT.INQUIRY_CREATED,
        aggregateType: 'inquiries',
        aggregateId: inquiry.id,
        actorId: null,
        dedupeKey: `inquiry.created:${inquiry.id}`,
        payload: { inquiryId: inquiry.id, reference: inquiry.reference, customerId, origin: inquiry.origin, destination: inquiry.destination, assignedTo: null, createdBy: null },
      });
      return inquiry.reference;
    });
    return { reference, token, expiresAt };
  }

  private async newCustomer(tx: Prisma.TransactionClient, dto: PublicInquiryDto, ipAddress: string | null): Promise<string> {
    const customer = await tx.customer.create({ data: { fullName: dto.fullName, phone: dto.phone, notes: 'Added from the website. The phone number is not verified yet.' } });
    await this.audit(tx, 'customers', customer.id, { fullName: customer.fullName, phone: customer.phone, source: WEBSITE_CHANNEL }, ipAddress);
    await recordEvent(tx, {
      type: EVENT.CUSTOMER_CREATED,
      aggregateType: 'customers',
      aggregateId: customer.id,
      actorId: null,
      dedupeKey: `customer.created:${customer.id}`,
      payload: { customerId: customer.id, createdBy: null },
    });
    return customer.id;
  }

  private audit(tx: Prisma.TransactionClient, entityType: string, entityId: string, after: unknown, ipAddress: string | null) {
    return tx.auditLog.create({ data: { userId: null, action: 'CREATE', entityType, entityId, after: JSON.stringify(after), ipAddress, createdAt: auditTime() } });
  }

  /** WEB-03: what the holder of the link sees. Every field is listed here on purpose; nothing is passed through. */
  async track(token: string) {
    const link = TOKEN_RE.test(token) ? await this.prisma.inquiryPublicLink.findUnique({ where: { tokenHash: hashToken(token) }, include: { inquiry: { include: { options: { orderBy: { createdAt: 'asc' } } } } } }) : null;
    if (!link || link.expiresAt <= new Date()) {
      throw new NotFoundException({ code: 'LINK_NOT_FOUND', message: 'This link is not valid or has expired. Please contact the agency' });
    }
    const i = link.inquiry;
    const stage = STAGE[i.status];
    const sent = stage === 'OPTIONS_READY' ? await this.sentOptionIds(i.id) : null;
    const visible = stage === 'OPTIONS_READY' ? i.options.filter((o) => !sent || sent.includes(o.id)) : stage === 'BOOKED' ? i.options.filter((o) => o.selected) : [];
    const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
    return {
      reference: i.reference,
      stage,
      sentAt: i.createdAt,
      tripType: i.tripType,
      route: routeOf(i),
      travelDate: day(i.travelDate),
      returnDate: day(i.returnDate),
      adults: i.adults,
      children: i.children,
      infants: i.infants,
      options: visible.map((o) => ({
        id: o.id,
        airline: o.airline,
        flightNumbers: o.flightNumbers,
        departAt: o.departAt,
        arriveAt: o.arriveAt,
        stops: o.stops,
        travelClass: o.travelClass,
        totalPrice: o.totalPrice.toFixed(2),
        currency: o.currency,
        baggage: o.baggage,
        conditions: customerConditions(o.conditions) || null,
        expiresAt: o.expiresAt,
      })),
    };
  }

  /** Staff may send only some options through Telegram: the page then shows those. Null = given another way, so all of them. */
  private async sentOptionIds(inquiryId: string): Promise<string[] | null> {
    const last = (action: string, contains: string) =>
      this.prisma.auditLog.findFirst({ where: { entityType: 'inquiries', entityId: inquiryId, action, after: { contains } }, orderBy: { createdAt: 'desc' }, select: { after: true } });
    const response = await last('STATUS_CHANGE', `"status":"${InquiryStatus.RESPONSE_SENT}"`);
    if (!response?.after?.includes(DELIVERED_REASON)) return null;
    const ids = JSON.parse((await last('OPTIONS_SENT', '"optionIds"'))?.after ?? '{}').optionIds;
    return Array.isArray(ids) ? ids : null;
  }
}
