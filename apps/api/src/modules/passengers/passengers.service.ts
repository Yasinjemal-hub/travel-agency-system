import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, TicketStatus, UserRole } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { PassportCryptoService, maskPassport } from '../../common/crypto/passport-crypto.service';
import { hasPermission } from '../../common/constants/permissions.matrix';
import { auditTime } from '../../common/utils/audit-time';
import { eatToday } from '../../common/utils/eat-date';
import { LOCKING_TX } from '../../common/utils/tx-options';
import { CreatePassengerDto, PassengerInputDto, UpdatePassengerDto } from './dto/passenger.dto';
import {
  PassengerType,
  PassengerWarning,
  TripDates,
  fullNameOf,
  nameKey,
  splitFullName,
  validateComposition,
  validatePassengerType,
  validatePassport,
} from './passenger-rules';

export interface PassengerActor {
  id: string;
  role: UserRole;
  ipAddress?: string | null;
}

/**
 * The columns a passenger is ever loaded with. Responses are built field by field from this, never by
 * spreading the row, so the ciphertext and the duplicate-check hash cannot reach a client.
 */
export const PASSENGER_SELECT = {
  id: true,
  saleId: true,
  fullName: true,
  firstName: true,
  middleName: true,
  lastName: true,
  passengerType: true,
  dateOfBirth: true,
  gender: true,
  nationality: true,
  passportNumberEnc: true,
  passportHash: true,
  passportExpiryDate: true,
  ticketNumber: true,
  customerId: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PassengerSelect;
export type PassengerRow = Prisma.PassengerGetPayload<{ select: typeof PASSENGER_SELECT }>;

type Tx = Prisma.TransactionClient;

/** Passengers can be added, and names / dates / type changed, until a ticket is issued. */
const IDENTITY_EDITABLE: readonly TicketStatus[] = [TicketStatus.RESERVED, TicketStatus.PAYMENT_PENDING, TicketStatus.PAID];
/** A renewed passport can still be recorded after issue (the airline needs it at check-in). */
const PASSPORT_EDITABLE: readonly TicketStatus[] = [...IDENTITY_EDITABLE, TicketStatus.TICKET_ISSUED];
const MAX_PER_SALE = 99;

const bad = (code: string, message: string, fields?: Record<string, unknown>) =>
  new BadRequestException({ code, message, ...(fields ? { fields } : {}) });

const ds = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const toDate = (s: string | null | undefined) => (s ? new Date(s.slice(0, 10)) : null);

/** What the audit trail records about a passenger: never the number, never the ciphertext. */
interface Snapshot {
  id: string;
  firstName: string;
  middleName: string | null;
  lastName: string;
  passengerType: string;
  dateOfBirth: string | null;
  gender: string | null;
  nationality: string | null;
  passportNumber: string | null; // masked
  passportDigest: string | null; // short keyed digest: shows THAT the number changed
  passportExpiryDate: string | null;
}

/** Fields of the audit snapshots that are not shown as "changed" to a reader. */
const SNAPSHOT_FIELD_LABEL: Record<string, string> = { passportDigest: 'passportNumber' };

@Injectable()
export class PassengersService {
  private readonly logger = new Logger(PassengersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: PassportCryptoService,
  ) {}

  // ───────────────────────── access ─────────────────────────

  /** Date of birth, gender and passport data go only to the roles that sell (SALES:UPDATE). */
  private canSeePersonalData(role: UserRole) {
    return hasPermission(role, 'SALES', 'UPDATE');
  }

  /** USR-04: a sales agent works with own sales only. 404, so other agents' sales are not revealed. */
  private assertOwns(sale: { salesAgentId: string | null }, actor: PassengerActor, notFound: string) {
    if (actor.role === UserRole.SALES_AGENT && sale.salesAgentId !== actor.id) throw new NotFoundException(notFound);
  }

  /** Locks the sale row so a cancellation / issue cannot race a passenger change. */
  private async lockSale(tx: Tx, saleId: string, actor: PassengerActor, notFound = `Sale with ID ${saleId} not found`) {
    await tx.$queryRaw`SELECT id FROM sales WHERE id = ${saleId}::uuid FOR UPDATE`;
    const sale = await tx.sale.findUnique({
      where: { id: saleId },
      select: { id: true, reference: true, salesAgentId: true, ticketStatus: true, segments: { select: { departAt: true, arriveAt: true } } },
    });
    if (!sale) throw new NotFoundException(notFound);
    this.assertOwns(sale, actor, notFound);
    return sale;
  }

  private assertStatus(status: TicketStatus, allowed: readonly TicketStatus[], what: string) {
    if (!allowed.includes(status)) {
      throw new ConflictException({
        code: 'SALE_LOCKED',
        message: `Cannot ${what} on a ${status} sale`,
        fields: { status },
      });
    }
  }

  /** The dates passenger rules are checked against, taken from the sale's segments (EAT calendar days). */
  tripDates(segments: Array<{ departAt: Date; arriveAt: Date }>): TripDates {
    const today = eatToday();
    if (segments.length === 0) return { firstDeparture: today, lastArrival: today, today };
    const dep = Math.min(...segments.map((s) => s.departAt.getTime()));
    const arr = Math.max(...segments.map((s) => s.arriveAt.getTime()));
    return { firstDeparture: eatToday(new Date(dep)), lastArrival: eatToday(new Date(arr)), today };
  }

  // ───────────────────────── presentation ─────────────────────────

  /** The number as stored, or null when the value cannot be read (e.g. a lost key). Logs the id only. */
  private decryptSafe(row: Pick<PassengerRow, 'id' | 'passportNumberEnc'>): string | null {
    if (!row.passportNumberEnc) return null;
    try {
      return this.crypto.decrypt(row.passportNumberEnc, row.id);
    } catch {
      this.logger.error(`Passport value of passenger ${row.id} cannot be decrypted (key missing or data damaged)`);
      return null;
    }
  }

  /**
   * One passenger as a client sees it. Passport numbers are masked ("*****4567"); support and finance
   * get no date of birth, gender or passport data at all. `reveal` returns the full number and is
   * only ever set by findOne after authorisation and an audit entry.
   */
  present(row: PassengerRow, actor: PassengerActor, reveal = false) {
    const base = {
      id: row.id,
      saleId: row.saleId,
      firstName: row.firstName,
      middleName: row.middleName,
      lastName: row.lastName,
      fullName: row.fullName,
      passengerType: row.passengerType,
      nationality: row.nationality,
      ticketNumber: row.ticketNumber,
      customerId: row.customerId,
      hasPassport: !!row.passportNumberEnc,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (!this.canSeePersonalData(actor.role)) return base;

    const plain = this.decryptSafe(row);
    return {
      ...base,
      dateOfBirth: ds(row.dateOfBirth),
      gender: row.gender,
      passportNumber: plain ? (reveal ? plain : maskPassport(plain)) : null,
      ...(row.passportNumberEnc && !plain ? { passportUnreadable: true } : {}),
      passportExpiryDate: ds(row.passportExpiryDate),
    };
  }

  private snapshot(row: Pick<PassengerRow, 'id' | 'saleId' | 'firstName' | 'middleName' | 'lastName' | 'passengerType' | 'dateOfBirth' | 'gender' | 'nationality' | 'passportExpiryDate'>, plainPassport: string | null): Snapshot {
    return {
      id: row.id,
      firstName: row.firstName,
      middleName: row.middleName,
      lastName: row.lastName,
      passengerType: row.passengerType,
      dateOfBirth: ds(row.dateOfBirth),
      gender: row.gender,
      nationality: row.nationality,
      passportNumber: plainPassport ? maskPassport(plainPassport) : null,
      passportDigest: plainPassport ? this.crypto.digest(plainPassport, row.saleId) : null,
      passportExpiryDate: ds(row.passportExpiryDate),
    };
  }

  /** Field names that differ between two snapshots, as shown in the sale history. */
  private changedFields(before: Snapshot | null, after: Snapshot): string[] {
    const keys = Object.keys(after) as Array<keyof Snapshot>;
    const out = new Set<string>();
    for (const k of keys) {
      if (k === 'id') continue;
      if (JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after[k] ?? null)) out.add(SNAPSHOT_FIELD_LABEL[k] ?? k);
    }
    return [...out].sort();
  }

  private async audit(tx: Tx, actor: PassengerActor, entityType: 'passengers' | 'sales', action: string, entityId: string, before: unknown, after: unknown) {
    await tx.auditLog.create({
      data: {
        userId: actor.id,
        action,
        entityType,
        entityId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        ipAddress: actor.ipAddress ?? null,
        createdAt: auditTime(),
      },
    });
  }

  // ───────────────────────── building rows (shared with SalesService) ─────────────────────────

  /** Validates one person against the trip and returns the row to insert, with the passport encrypted. */
  buildRow(saleId: string, input: PassengerInputDto, trip: TripDates, customerId: string | null = null) {
    validatePassengerType(input.passengerType, input.dateOfBirth, trip.firstDeparture);
    const passportNumber = input.passportNumber ? this.crypto.normalize(input.passportNumber) : null;
    const warnings = validatePassport({ passportNumber, passportExpiryDate: input.passportExpiryDate }, trip);

    const id = randomUUID(); // known before the insert: the ciphertext is bound to it
    const row: Prisma.PassengerUncheckedCreateInput = {
      id,
      saleId,
      fullName: fullNameOf(input),
      firstName: input.firstName,
      middleName: input.middleName ?? null,
      lastName: input.lastName,
      passengerType: input.passengerType,
      dateOfBirth: toDate(input.dateOfBirth),
      gender: input.gender ?? null,
      nationality: input.nationality ?? null,
      passportNumberEnc: passportNumber ? this.crypto.encrypt(passportNumber, id) : null,
      passportHash: passportNumber ? this.crypto.index(passportNumber, saleId) : null,
      passportExpiryDate: toDate(input.passportExpiryDate),
      customerId,
    };
    return { row, warnings, passportNumber };
  }

  /**
   * The initial passenger list of a new sale (SAL-01). The whole list is validated together:
   * one adult at least, no more infants than adults, and nobody entered twice.
   */
  prepareRows(saleId: string, inputs: PassengerInputDto[], trip: TripDates, customer: { id: string; fullName: string }) {
    validateComposition(inputs.map((p) => p.passengerType));
    const built = inputs.map((p) => {
      const b = this.buildRow(saleId, p, trip, nameKey(p) === nameKey(splitFullName(customer.fullName)) ? customer.id : null);
      return { ...b, input: p };
    });
    built.forEach((a, i) => {
      built.slice(0, i).forEach((b) => {
        const samePassport = a.row.passportHash && a.row.passportHash === b.row.passportHash;
        const sameName = nameKey(a.input) === nameKey(b.input);
        const dobDiffer = a.input.dateOfBirth && b.input.dateOfBirth && a.input.dateOfBirth !== b.input.dateOfBirth;
        if (samePassport || (sameName && !dobDiffer)) {
          throw new ConflictException({
            code: 'DUPLICATE_PASSENGER',
            message: `The passenger list contains the same person twice (${fullNameOf(a.input)})`,
            fields: { reason: samePassport ? 'passport' : 'same_name', canConfirm: false },
          });
        }
      });
    });
    return { rows: built.map((b) => b.row), warnings: built.flatMap((b) => b.warnings) };
  }

  /**
   * The customer as the lead passenger, when a sale is created without a passenger list. Profile data
   * is copied only where it passes the same rules as typed-in data: a sale is never refused because
   * of an old or incomplete profile.
   */
  defaultLeadPassenger(
    saleId: string,
    customer: { id: string; fullName: string; passportNoEnc: string | null; passportExpiry: Date | null; nationality: string | null; gender: string | null; dateOfBirth: Date | null },
    trip: TripDates,
  ) {
    const parts = splitFullName(customer.fullName);
    const base: PassengerInputDto = { firstName: parts.firstName, middleName: parts.middleName ?? undefined, lastName: parts.lastName, passengerType: 'adult' };
    const gender = customer.gender?.trim().toUpperCase();
    const nationality = customer.nationality?.trim().toUpperCase();
    const extras: Partial<PassengerInputDto> = {
      ...(gender === 'M' || gender === 'F' || gender === 'X' ? { gender } : {}),
      ...(nationality && /^[A-Z]{3}$/.test(nationality) ? { nationality } : {}),
      ...(customer.dateOfBirth ? { dateOfBirth: ds(customer.dateOfBirth)! } : {}),
    };
    // The profile keeps the number encrypted (bound to the customer row); decrypt it only to copy it, re-encrypted, onto the passenger.
    let profilePassport: string | null = null;
    if (customer.passportNoEnc) {
      try {
        profilePassport = this.crypto.decrypt(customer.passportNoEnc, customer.id);
      } catch {
        profilePassport = null; // an unreadable value is simply not copied: a sale is never refused because of the profile
      }
    }
    const passport: Partial<PassengerInputDto> =
      profilePassport && customer.passportExpiry
        ? { passportNumber: this.crypto.normalize(profilePassport), passportExpiryDate: ds(customer.passportExpiry)! }
        : {};

    for (const attempt of [{ ...base, ...extras, ...passport }, { ...base, ...extras }, base]) {
      try {
        if (attempt.passportNumber && !/^[A-Z0-9]{5,20}$/.test(attempt.passportNumber)) throw new Error('invalid passport');
        return this.buildRow(saleId, attempt, trip, customer.id).row;
      } catch {
        /* drop the optional data that failed and try again */
      }
    }
    return this.buildRow(saleId, base, trip, customer.id).row;
  }

  // ───────────────────────── duplicates ─────────────────────────

  private duplicate(existingId: string | undefined, reason: 'passport' | 'name_and_date_of_birth' | 'same_name') {
    const canConfirm = reason === 'same_name';
    return new ConflictException({
      code: 'DUPLICATE_PASSENGER',
      message:
        reason === 'passport'
          ? 'Another passenger on this sale already has this passport number'
          : reason === 'name_and_date_of_birth'
            ? 'A passenger with the same name and date of birth is already on this sale'
            : 'A passenger with the same name is already on this sale. If this is a different person, send confirmDuplicate: true',
      // Only the id: the other passenger's details are not echoed
      fields: { ...(existingId ? { existingPassengerId: existingId } : {}), reason, canConfirm },
    });
  }

  /**
   * Same passport = same person. Same name and date of birth = same person. Same name where a date of
   * birth is unknown is ambiguous (two Mohameds), so it needs an explicit confirmation.
   */
  private checkDuplicate(
    others: Array<{ id: string; firstName: string; middleName: string | null; lastName: string; dateOfBirth: Date | null; passportHash: string | null }>,
    me: { firstName: string; middleName: string | null; lastName: string; dateOfBirth: Date | null; passportHash: string | null },
    confirm?: boolean,
  ) {
    for (const o of others) {
      if (me.passportHash && o.passportHash === me.passportHash) throw this.duplicate(o.id, 'passport');
      if (nameKey(o) !== nameKey(me)) continue;
      if (o.dateOfBirth && me.dateOfBirth) {
        if (ds(o.dateOfBirth) === ds(me.dateOfBirth)) throw this.duplicate(o.id, 'name_and_date_of_birth');
        continue; // same name, different birthdays: two people
      }
      if (!confirm) throw this.duplicate(o.id, 'same_name');
    }
  }

  private isPassportCollision(err: unknown) {
    return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
  }

  /**
   * A sale's trip dates are about to change: every registered passenger must still fit the new dates
   * (passport valid until the last flight lands, passenger type still right for the age on the new
   * departure day). Refuses the change, naming passenger ids and reasons only, never personal data.
   */
  async assertFitsTrip(tx: Tx, saleId: string, segments: Array<{ departAt: Date; arriveAt: Date }>) {
    const trip = this.tripDates(segments);
    const rows = await tx.passenger.findMany({
      where: { saleId },
      select: { id: true, passengerType: true, dateOfBirth: true, passportExpiryDate: true },
    });
    const problems: Array<{ passengerId: string; code: string }> = [];
    for (const r of rows) {
      try {
        validatePassengerType(r.passengerType as PassengerType, ds(r.dateOfBirth), trip.firstDeparture);
        // the number itself is irrelevant to these date rules: only its expiry is checked
        if (r.passportExpiryDate) validatePassport({ passportNumber: 'on-file', passportExpiryDate: ds(r.passportExpiryDate) }, trip);
      } catch (e) {
        problems.push({ passengerId: r.id, code: (e as BadRequestException).getResponse()['code' as keyof object] as string });
      }
    }
    if (problems.length) {
      throw new ConflictException({
        code: 'TRIP_CHANGE_CONFLICTS_WITH_PASSENGERS',
        message: 'The new travel dates do not fit every registered passenger (passport validity or passenger type). Update the passengers first.',
        fields: { passengers: problems },
      });
    }
  }

  // ───────────────────────── queries ─────────────────────────

  async list(saleId: string, actor: PassengerActor) {
    const sale = await this.prisma.sale.findUnique({ where: { id: saleId }, select: { id: true, salesAgentId: true } });
    const notFound = `Sale with ID ${saleId} not found`;
    if (!sale) throw new NotFoundException(notFound);
    this.assertOwns(sale, actor, notFound);

    const rows = await this.prisma.passenger.findMany({ where: { saleId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: PASSENGER_SELECT });
    return { data: rows.map((r) => this.present(r, actor)), total: rows.length };
  }

  /**
   * GET /passengers/:id. `revealPassport` returns the full number: only for roles that sell (Admin,
   * Manager, the owning agent), and the access is written to the audit log BEFORE the number leaves.
   * If that audit write fails, the request fails.
   */
  async findOne(id: string, actor: PassengerActor, revealPassport = false) {
    const notFound = `Passenger with ID ${id} not found`;
    const row = await this.prisma.passenger.findUnique({ where: { id }, select: { ...PASSENGER_SELECT, sale: { select: { salesAgentId: true } } } });
    if (!row) throw new NotFoundException(notFound);
    this.assertOwns(row.sale, actor, notFound);

    if (revealPassport && !this.canSeePersonalData(actor.role)) {
      throw new ForbiddenException({ code: 'PASSPORT_ACCESS_DENIED', message: `Role ${actor.role} may not view full passport numbers` });
    }
    const reveal = revealPassport && !!row.passportNumberEnc;
    if (reveal) {
      await this.prisma.$transaction((tx) => this.audit(tx, actor, 'passengers', 'PASSPORT_VIEWED', id, null, { passengerId: id, saleId: row.saleId }));
    }
    const { sale: _sale, ...passenger } = row;
    return this.present(passenger, actor, reveal);
  }

  // ───────────────────────── commands ─────────────────────────

  /** POST /sales/:saleId/passengers */
  async create(saleId: string, dto: CreatePassengerDto, actor: PassengerActor) {
    // SAL-02: staff record the passport with the passenger. (The lead passenger copied from the customer's profile may still lack one.)
    if (!dto.passportNumber) throw bad('PASSPORT_NUMBER_REQUIRED', 'Enter the passport number of the passenger (SAL-02)');
    let result: { row: PassengerRow; warnings: PassengerWarning[] };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const sale = await this.lockSale(tx, saleId, actor);
        this.assertStatus(sale.ticketStatus, IDENTITY_EDITABLE, 'add passengers');

        const { row: data, warnings, passportNumber } = this.buildRow(saleId, dto, this.tripDates(sale.segments));
        const existing = await tx.passenger.findMany({
          where: { saleId },
          select: { id: true, firstName: true, middleName: true, lastName: true, dateOfBirth: true, passengerType: true, passportHash: true },
        });
        if (existing.length >= MAX_PER_SALE) throw bad('TOO_MANY_PASSENGERS', `A sale can have at most ${MAX_PER_SALE} passengers`);
        validateComposition([...existing.map((e) => e.passengerType), dto.passengerType]);
        this.checkDuplicate(
          existing,
          { firstName: dto.firstName, middleName: dto.middleName ?? null, lastName: dto.lastName, dateOfBirth: toDate(dto.dateOfBirth), passportHash: (data.passportHash as string | null) ?? null },
          dto.confirmDuplicate,
        );

        const row = await tx.passenger.create({ data, select: PASSENGER_SELECT });
        const after = this.snapshot(row, passportNumber);
        await this.audit(tx, actor, 'passengers', 'CREATE', row.id, null, after);
        await this.audit(tx, actor, 'sales', 'PASSENGER_ADDED', saleId, null, { passengerId: row.id, name: row.fullName, passengerType: row.passengerType });
        return { row, warnings };
      }, LOCKING_TX);
    } catch (err) {
      // Two simultaneous requests with one passport: the unique index lets exactly one in.
      if (this.isPassportCollision(err)) throw this.duplicate(undefined, 'passport');
      throw err;
    }
    return { ...this.present(result.row, actor), warnings: result.warnings };
  }

  /** PATCH /passengers/:id */
  async update(id: string, dto: UpdatePassengerDto, actor: PassengerActor) {
    let result: { row: PassengerRow; warnings: PassengerWarning[] };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const notFound = `Passenger with ID ${id} not found`;
        const owner = await tx.passenger.findUnique({ where: { id }, select: { saleId: true } });
        if (!owner) throw new NotFoundException(notFound);
        const sale = await this.lockSale(tx, owner.saleId, actor, notFound);
        const before = await tx.passenger.findUnique({ where: { id }, select: PASSENGER_SELECT });
        if (!before) throw new NotFoundException(notFound);

        if (before.version !== dto.version) {
          throw new ConflictException({
            code: 'STALE_VERSION',
            message: `Passenger was changed by someone else (now version ${before.version}); reload and try again`,
            fields: { currentVersion: before.version, yourVersion: dto.version },
          });
        }

        const trip = this.tripDates(sale.segments);
        const plainBefore = this.decryptSafe(before);

        // ── merged result ──
        const firstName = dto.firstName ?? before.firstName;
        const middleName = dto.middleName === undefined ? before.middleName : dto.middleName;
        const lastName = dto.lastName ?? before.lastName;
        const passengerType = (dto.passengerType ?? before.passengerType) as PassengerType;
        const dateOfBirth = dto.dateOfBirth === undefined ? ds(before.dateOfBirth) : dto.dateOfBirth ? dto.dateOfBirth.slice(0, 10) : null;
        const gender = dto.gender === undefined ? before.gender : dto.gender;
        const nationality = dto.nationality === undefined ? before.nationality : dto.nationality;
        const passportNumber = dto.passportNumber === undefined ? plainBefore : dto.passportNumber ? this.crypto.normalize(dto.passportNumber) : null;
        const passportExpiryDate =
          dto.passportExpiryDate !== undefined
            ? dto.passportExpiryDate
              ? dto.passportExpiryDate.slice(0, 10)
              : null
            : dto.passportNumber === null
              ? null // removing the passport removes its expiry too
              : ds(before.passportExpiryDate);

        const newHash = passportNumber ? this.crypto.index(passportNumber, before.saleId) : null;
        // The ciphertext differs on every write (random IV): compare the keyed hash instead.
        const numberChanged = newHash !== before.passportHash;
        const nameChanged = firstName !== before.firstName || middleName !== before.middleName || lastName !== before.lastName;
        const dobChanged = dateOfBirth !== ds(before.dateOfBirth);
        const typeChanged = passengerType !== before.passengerType;
        const genderChanged = gender !== before.gender;
        const identityChanged = nameChanged || dobChanged || typeChanged || genderChanged;
        const passportChanged = numberChanged || passportExpiryDate !== ds(before.passportExpiryDate) || nationality !== before.nationality;

        if (!identityChanged && !passportChanged) return { row: before, warnings: [] }; // nothing changed: no write, no version bump

        if (identityChanged) this.assertStatus(sale.ticketStatus, IDENTITY_EDITABLE, 'change names, date of birth or type of a passenger');
        if (passportChanged) this.assertStatus(sale.ticketStatus, PASSPORT_EDITABLE, 'change passport details');

        // Validate only what this change touches: an unrelated edit is never blocked by data that was fine before.
        if (typeChanged || dobChanged) validatePassengerType(passengerType, dateOfBirth, trip.firstDeparture);
        let warnings: PassengerWarning[] = [];
        if (numberChanged || passportExpiryDate !== ds(before.passportExpiryDate)) warnings = validatePassport({ passportNumber, passportExpiryDate }, trip);

        const others = await tx.passenger.findMany({
          where: { saleId: before.saleId, NOT: { id } },
          select: { id: true, firstName: true, middleName: true, lastName: true, dateOfBirth: true, passengerType: true, passportHash: true },
        });
        if (typeChanged) validateComposition([...others.map((o) => o.passengerType), passengerType]);
        if (nameChanged || dobChanged || numberChanged) {
          this.checkDuplicate(others, { firstName, middleName, lastName, dateOfBirth: toDate(dateOfBirth), passportHash: newHash }, dto.confirmDuplicate);
        }

        // ── write ──
        const data: Prisma.PassengerUncheckedUpdateInput = { version: { increment: 1 } };
        if (nameChanged) Object.assign(data, { firstName, middleName, lastName, fullName: fullNameOf({ firstName, middleName, lastName }) });
        if (typeChanged) data.passengerType = passengerType;
        if (dobChanged) data.dateOfBirth = toDate(dateOfBirth);
        if (genderChanged) data.gender = gender;
        if (nationality !== before.nationality) data.nationality = nationality;
        if (passportExpiryDate !== ds(before.passportExpiryDate)) data.passportExpiryDate = toDate(passportExpiryDate);
        if (numberChanged) {
          data.passportNumberEnc = passportNumber ? this.crypto.encrypt(passportNumber, id) : null;
          data.passportHash = newHash;
        } else if (before.passportNumberEnc && plainBefore && this.crypto.needsRotation(before.passportNumberEnc)) {
          data.passportNumberEnc = this.crypto.encrypt(plainBefore, id); // move to the active key while we are writing anyway
        }

        const row = await tx.passenger.update({ where: { id }, data, select: PASSENGER_SELECT });
        const beforeSnap = this.snapshot(before, plainBefore);
        const afterSnap = this.snapshot(row, passportNumber);
        await this.audit(tx, actor, 'passengers', 'UPDATE', id, beforeSnap, afterSnap);
        await this.audit(tx, actor, 'sales', 'PASSENGER_UPDATED', before.saleId, null, {
          passengerId: id,
          name: row.fullName,
          changes: this.changedFields(beforeSnap, afterSnap),
        });
        return { row, warnings };
      }, LOCKING_TX);
    } catch (err) {
      if (this.isPassportCollision(err)) throw this.duplicate(undefined, 'passport');
      throw err;
    }
    return { ...this.present(result.row, actor), warnings: result.warnings };
  }

  /** DELETE /passengers/:id: only while passengers can still be added; whoever stays must still be a valid party (SAL-01). */
  async remove(id: string, actor: PassengerActor) {
    return this.prisma.$transaction(async (tx) => {
      const notFound = `Passenger with ID ${id} not found`;
      const owner = await tx.passenger.findUnique({ where: { id }, select: { saleId: true } });
      if (!owner) throw new NotFoundException(notFound);
      const sale = await this.lockSale(tx, owner.saleId, actor, notFound);
      this.assertStatus(sale.ticketStatus, IDENTITY_EDITABLE, 'remove passengers');

      // read again under the lock: somebody may have removed the same person a moment ago
      const row = await tx.passenger.findUnique({ where: { id }, select: PASSENGER_SELECT });
      if (!row) throw new NotFoundException(notFound);
      const staying = await tx.passenger.findMany({ where: { saleId: sale.id, id: { not: id } }, select: { passengerType: true } });
      validateComposition(staying.map((p) => p.passengerType));

      await tx.passenger.delete({ where: { id } });
      await this.audit(tx, actor, 'passengers', 'DELETE', id, this.snapshot(row, this.decryptSafe(row)), null);
      await this.audit(tx, actor, 'sales', 'PASSENGER_REMOVED', sale.id, { passengerId: id, name: row.fullName, passengerType: row.passengerType }, null);
      return { id, removed: true };
    }, LOCKING_TX);
  }
}
