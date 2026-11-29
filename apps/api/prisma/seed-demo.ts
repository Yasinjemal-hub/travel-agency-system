/**
 * Demo data for local development: 50 customers with inquiries, sales, segments, passengers and payments
 * spread over the current year, plus three extra sales agents, so the dashboard, analytics and reports have
 * something to show. Run once:  npm run db:seed:demo --workspace=apps/api
 *
 * Never run against production. Rows are tagged with DEMO_TAG in `notes`; a second run is refused.
 */
import { InquiryStatus, PaymentStatus, Prisma, PrismaClient, TicketStatus, TravelClass, TripType, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

const prisma = new PrismaClient();
const DEMO_TAG = '[demo-seed]';

// Deterministic PRNG so the data looks the same on every fresh database.
let seed = 20261127;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const int = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const chance = (p: number) => rnd() < p;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const dateOnly = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const round = (n: number) => Math.round(n / 50) * 50;

const FIRST_M = ['Abel', 'Biniam', 'Dawit', 'Elias', 'Fitsum', 'Girma', 'Henok', 'Kaleb', 'Mikias', 'Nahom', 'Robel', 'Samuel', 'Tewodros', 'Yonas', 'Yared', 'Natnael', 'Ermias', 'Bereket'];
const FIRST_F = ['Almaz', 'Bethlehem', 'Eden', 'Feven', 'Hanna', 'Helen', 'Liya', 'Mahlet', 'Meron', 'Rahel', 'Selam', 'Tigist', 'Tsion', 'Yordanos', 'Hiwot', 'Saron', 'Ruth', 'Kidist'];
const LAST = ['Tadesse', 'Bekele', 'Haile', 'Mengistu', 'Alemu', 'Getachew', 'Wolde', 'Tesfaye', 'Kebede', 'Assefa', 'Gebremedhin', 'Desta', 'Abebe', 'Negash', 'Mulugeta', 'Fikre', 'Ayele', 'Worku'];
const CITIES = ['Bole, Addis Ababa', 'Kazanchis, Addis Ababa', 'Piassa, Addis Ababa', 'CMC, Addis Ababa', 'Sarbet, Addis Ababa', 'Hawassa', 'Bahir Dar', 'Mekelle', 'Adama', 'Dire Dawa'];

// Destinations from ADD with fare range (ETB per adult, one way) and airline.
const ROUTES = [
  { to: 'DXB', fare: [28000, 42000], airline: 'Ethiopian Airlines', code: 'ET', hours: 4 },
  { to: 'DXB', fare: [26000, 38000], airline: 'flydubai', code: 'FZ', hours: 4 },
  { to: 'IST', fare: [38000, 55000], airline: 'Turkish Airlines', code: 'TK', hours: 6 },
  { to: 'JED', fare: [24000, 36000], airline: 'Saudia', code: 'SV', hours: 3 },
  { to: 'NBO', fare: [16000, 24000], airline: 'Kenya Airways', code: 'KQ', hours: 2 },
  { to: 'LHR', fare: [62000, 90000], airline: 'Ethiopian Airlines', code: 'ET', hours: 9 },
  { to: 'IAD', fare: [85000, 125000], airline: 'Ethiopian Airlines', code: 'ET', hours: 17 },
  { to: 'FRA', fare: [58000, 82000], airline: 'Lufthansa', code: 'LH', hours: 8 },
  { to: 'BJR', fare: [5500, 8500], airline: 'Ethiopian Airlines', code: 'ET', hours: 1 },
  { to: 'GDQ', fare: [6000, 9000], airline: 'Ethiopian Airlines', code: 'ET', hours: 1 },
  { to: 'DIR', fare: [5000, 8000], airline: 'Ethiopian Airlines', code: 'ET', hours: 1 },
] as const;
const CLASS_FACTOR: Record<TravelClass, number> = { ECONOMY: 1, PREMIUM_ECONOMY: 1.4, BUSINESS: 2.6, FIRST: 3.8 };
const METHODS = ['CASH', 'BANK_TRANSFER', 'BANK_TRANSFER', 'MOBILE_MONEY', 'MOBILE_MONEY', 'CARD'] as const;
const BANKS = ['Commercial Bank of Ethiopia', 'Awash Bank', 'Dashen Bank', 'Bank of Abyssinia'];
const CHANNELS = ['walk-in', 'phone', 'telegram', 'telegram', 'email'];

const NEW_AGENTS = [
  { name: 'Hana Girma', email: 'hana.sales@travelagency.et' },
  { name: 'Kebede Alemu', email: 'kebede.sales@travelagency.et' },
  { name: 'Meron Tesfaye', email: 'meron.sales@travelagency.et' },
];

async function ref(tx: Prisma.TransactionClient, prefix: 'INQ' | 'SAL' | 'PAY') {
  const rows = await tx.$queryRaw<Array<{ ref: string }>>`SELECT next_reference(${prefix}) AS ref`;
  return rows[0].ref;
}

function genPassword() {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%'];
  const all = sets[0] + sets[1] + sets[2];
  const chars = sets.map((s) => s[crypto.randomInt(s.length)]);
  for (let i = 0; i < 10; i++) chars.push(all[crypto.randomInt(all.length)]);
  return chars.sort(() => crypto.randomInt(3) - 1).join('');
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production.');
  if (await prisma.customer.count({ where: { notes: { contains: DEMO_TAG } } })) {
    console.log('Demo data is already present; nothing to do.');
    return;
  }

  // ── Staff ──
  const createdAgents: { email: string; password: string }[] = [];
  for (const a of NEW_AGENTS) {
    if (await prisma.user.findUnique({ where: { email: a.email } })) continue;
    const password = genPassword();
    await prisma.user.create({
      data: { ...a, role: UserRole.SALES_AGENT, passwordHash: await bcrypt.hash(password, 12), mustChangePassword: false, createdAt: new Date('2026-01-02T08:00:00Z') },
    });
    createdAgents.push({ email: a.email, password });
  }
  const agents = await prisma.user.findMany({ where: { role: UserRole.SALES_AGENT, isActive: true }, select: { id: true } });
  const finance = await prisma.user.findFirst({ where: { role: UserRole.FINANCE_OFFICER, isActive: true }, select: { id: true } });
  const admin = await prisma.user.findFirst({ where: { role: UserRole.ADMIN, isActive: true }, select: { id: true } });
  if (!agents.length || !admin) throw new Error('Need at least one active SALES_AGENT and ADMIN.');
  const confirmer = finance?.id ?? admin.id;

  const now = new Date();
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 5));
  const span = Math.max(1, Math.floor((now.getTime() - yearStart.getTime()) / 86_400_000) - 5);
  const usedNames = new Set<string>();
  const totals = { customers: 0, inquiries: 0, sales: 0, payments: 0 };

  for (let i = 0; i < 50; i++) {
    const female = chance(0.5);
    let fullName: string;
    do fullName = `${pick(female ? FIRST_F : FIRST_M)} ${pick(LAST)}`;
    while (usedNames.has(fullName));
    usedNames.add(fullName);
    const [first, last] = fullName.split(' ');
    const createdAt = addDays(yearStart, Math.floor((i / 50) * span) + int(0, 3));
    createdAt.setUTCHours(int(5, 14), int(0, 59));
    const creator = pick(agents).id;

    await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          fullName,
          phone: `+2519${String(11000000 + i * 7919).padStart(8, '0')}`,
          email: chance(0.85) ? `${first}.${last}${int(1, 99)}@example.com`.toLowerCase() : null,
          gender: female ? 'Female' : 'Male',
          dateOfBirth: new Date(Date.UTC(int(1965, 2003), int(0, 11), int(1, 28))),
          nationality: chance(0.9) ? 'Ethiopian' : pick(['Kenyan', 'Eritrean', 'Sudanese']),
          address: pick(CITIES),
          notes: `${DEMO_TAG} Demo customer`,
          createdBy: creator,
          createdAt,
        },
      });
      totals.customers++;

      // 1–3 inquiries per customer, spread after the customer was created.
      const inquiries = int(1, 3);
      for (let k = 0; k < inquiries; k++) {
        const inqCreated = addDays(createdAt, k * int(10, 40) + int(0, 4));
        if (inqCreated > now) break;
        const route = pick(ROUTES);
        const international = !['BJR', 'GDQ', 'DIR'].includes(route.to);
        const travelClass: TravelClass = international && chance(0.15) ? pick([TravelClass.BUSINESS, TravelClass.PREMIUM_ECONOMY]) : TravelClass.ECONOMY;
        const tripType = chance(0.65) ? TripType.RETURN : TripType.ONE_WAY;
        const adults = int(1, 3);
        const children = chance(0.25) ? int(1, 2) : 0;
        const travelDate = dateOnly(addDays(inqCreated, int(12, 70)));
        const returnDate = tripType === TripType.RETURN ? dateOnly(addDays(travelDate, int(7, 30))) : null;
        const ageDays = (now.getTime() - inqCreated.getTime()) / 86_400_000;

        // Older inquiries mostly became sales; recent ones are still open.
        const converts = ageDays > 4 && chance(0.62);
        let status: InquiryStatus;
        if (converts) status = InquiryStatus.CONVERTED_TO_SALE;
        else if (ageDays < 10) status = pick([InquiryStatus.NEW, InquiryStatus.NEW, InquiryStatus.ASSIGNED, InquiryStatus.IN_PROGRESS, InquiryStatus.RESPONSE_SENT]);
        else status = pick([InquiryStatus.CLOSED, InquiryStatus.CANCELLED, InquiryStatus.RESPONSE_SENT, InquiryStatus.NEW]);
        const agentId = status === InquiryStatus.NEW ? null : pick(agents).id;

        const inquiry = await tx.inquiry.create({
          data: {
            reference: await ref(tx, 'INQ'),
            customerId: customer.id,
            tripType,
            origin: 'ADD',
            destination: route.to,
            travelDate,
            returnDate,
            adults,
            children,
            travelClass,
            preferredAirline: chance(0.5) ? route.airline : null,
            channel: pick(CHANNELS),
            status,
            assignedTo: agentId,
            respondedAt: agentId && status !== InquiryStatus.ASSIGNED ? addDays(inqCreated, 1) : null,
            budget: chance(0.4) ? round(route.fare[1] * adults * 1.2) : null,
            notes: DEMO_TAG,
            createdBy: creator,
            createdAt: inqCreated,
          },
        });
        totals.inquiries++;
        if (!converts || !agentId) continue;

        // ── Sale ──
        const legs = tripType === TripType.RETURN ? 2 : 1;
        const perAdult = round(int(route.fare[0], route.fare[1]) * CLASS_FACTOR[travelClass]) * legs;
        const subtotal = perAdult * adults + round(perAdult * 0.75) * children;
        const serviceFee = round(int(1000, 3500) * (adults + children));
        const discount = chance(0.15) ? round(subtotal * 0.03) : 0;
        const amountDue = subtotal + serviceFee - discount;
        let saleDate = dateOnly(addDays(inqCreated, int(1, 4)));
        if (saleDate > now) saleDate = dateOnly(now);
        const daysSinceSale = (now.getTime() - saleDate.getTime()) / 86_400_000;

        // How much is paid: older sales are settled; recent ones may be partly paid or unpaid.
        const cancelled = chance(0.06);
        const paidShare = cancelled ? 0 : daysSinceSale > 14 ? (chance(0.92) ? 1 : 0.5) : pick([0, 0.5, 1, 1]);
        const travelled = travelDate < now;
        let ticketStatus: TicketStatus;
        if (cancelled) ticketStatus = TicketStatus.CANCELLED;
        else if (paidShare === 1) ticketStatus = travelled ? TicketStatus.TRAVEL_COMPLETED : chance(0.75) ? TicketStatus.TICKET_ISSUED : TicketStatus.PAID;
        else if (paidShare > 0) ticketStatus = TicketStatus.PAYMENT_PENDING;
        else ticketStatus = TicketStatus.RESERVED;
        const issued = ticketStatus === TicketStatus.TICKET_ISSUED || ticketStatus === TicketStatus.TRAVEL_COMPLETED;

        const sale = await tx.sale.create({
          data: {
            reference: await ref(tx, 'SAL'),
            customerId: customer.id,
            inquiryId: inquiry.id,
            pnr: issued || paidShare > 0 ? crypto.randomBytes(3).toString('hex').toUpperCase() : null,
            ticketStatus,
            saleDate,
            paymentDueDate: dateOnly(addDays(saleDate, 7)),
            subtotal,
            serviceFee,
            discount,
            discountReason: discount ? 'Returning customer discount' : null,
            amountDue,
            notes: DEMO_TAG,
            issuedAt: issued ? addDays(saleDate, int(1, 3)) : null,
            cancelledAt: cancelled ? addDays(saleDate, int(1, 5)) : null,
            cancellationReason: cancelled ? 'Customer changed travel plans' : null,
            salesAgentId: agentId,
            createdBy: agentId,
            createdAt: saleDate,
          },
        });
        totals.sales++;

        const depart = new Date(travelDate);
        depart.setUTCHours(int(1, 22), pick([0, 15, 30, 45]));
        const flightNo = `${route.code}${int(300, 999)}`;
        const segs: { origin: string; destination: string; departAt: Date }[] = [{ origin: 'ADD', destination: route.to, departAt: depart }];
        if (returnDate) {
          const back = new Date(returnDate);
          back.setUTCHours(int(1, 22), pick([0, 15, 30, 45]));
          segs.push({ origin: route.to, destination: 'ADD', departAt: back });
        }
        await tx.saleSegment.createMany({
          data: segs.map((s, idx) => ({
            saleId: sale.id,
            sequence: idx + 1,
            airline: route.airline,
            flightNo: idx === 0 ? flightNo : `${route.code}${int(300, 999)}`,
            origin: s.origin,
            destination: s.destination,
            departAt: s.departAt,
            arriveAt: new Date(s.departAt.getTime() + route.hours * 3_600_000),
            travelClass,
          })),
        });

        // Lead passenger is the customer; companions get the family name.
        const pax: Prisma.PassengerCreateManyInput[] = [];
        for (let p = 0; p < adults + children; p++) {
          const child = p >= adults;
          const pf = p === 0 ? first : pick(chance(0.5) ? FIRST_F : FIRST_M);
          pax.push({
            saleId: sale.id,
            customerId: p === 0 ? customer.id : null,
            firstName: pf,
            lastName: last,
            fullName: `${pf} ${last}`,
            passengerType: child ? 'child' : 'adult',
            gender: p === 0 ? (female ? 'F' : 'M') : pick(['M', 'F']),
            nationality: 'ETH',
            ticketNumber: issued ? `071${String(int(0, 9_999_999_999)).padStart(10, '0')}` : null,
          });
        }
        await tx.passenger.createMany({ data: pax });

        // Payments: one full payment, or two instalments.
        if (paidShare > 0) {
          const target = Math.round(amountDue * paidShare);
          const parts = paidShare === 1 && chance(0.35) ? [Math.round(target * 0.5), target - Math.round(target * 0.5)] : [target];
          for (let n = 0; n < parts.length; n++) {
            let paidAt = addDays(saleDate, n * int(2, 5) + int(0, 2));
            paidAt.setUTCHours(int(6, 14), int(0, 59));
            if (paidAt > now) paidAt = new Date(now.getTime() - 3_600_000);
            const method = pick(METHODS);
            await tx.payment.create({
              data: {
                paymentReference: await ref(tx, 'PAY'),
                saleId: sale.id,
                amount: parts[n],
                method,
                status: PaymentStatus.CONFIRMED,
                channel: method === 'BANK_TRANSFER' ? pick(BANKS) : method === 'MOBILE_MONEY' ? 'Telebirr' : null,
                referenceNo: method === 'CASH' ? null : `DEMO${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
                paidAt,
                receivedBy: agentId,
                confirmedAt: new Date(paidAt.getTime() + 2 * 3_600_000),
                confirmedBy: confirmer,
                note: DEMO_TAG,
                createdAt: paidAt,
              },
            });
            totals.payments++;
          }
        }
      }
    }, { timeout: 30_000 });
  }

  console.log(`Created ${totals.customers} customers, ${totals.inquiries} inquiries, ${totals.sales} sales, ${totals.payments} payments.`);
  if (createdAgents.length) {
    console.log('New sales agents (save these passwords, they are not stored anywhere else):');
    for (const a of createdAgents) console.log(`  ${a.email}  ${a.password}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
