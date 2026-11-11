import { PrismaClient, UserRole, NotificationType } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seed...');

  // 1. Seed default Admin User (SEC-01: bcrypt cost 12)
  const adminEmail = 'admin@travelagency.et';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });

  if (!existingAdmin) {
    const passwordHash = await bcrypt.hash('Admin1234!', 12);
    await prisma.user.create({
      data: {
        name: 'System Administrator',
        email: adminEmail,
        passwordHash,
        role: UserRole.ADMIN,
        isActive: true,
        mustChangePassword: false,
      },
    });
    console.log('  ✓ Admin user created (admin@travelagency.et / Admin1234!)');
  }

  // 2. Seed Common Airports (INQ-02: ADD / Addis Ababa Bole)
  const airports = [
    { iataCode: 'ADD', city: 'Addis Ababa', airportName: 'Bole International Airport', country: 'Ethiopia' },
    { iataCode: 'DXB', city: 'Dubai', airportName: 'Dubai International Airport', country: 'United Arab Emirates' },
    { iataCode: 'IST', city: 'Istanbul', airportName: 'Istanbul Airport', country: 'Turkey' },
    { iataCode: 'JED', city: 'Jeddah', airportName: 'King Abdulaziz International Airport', country: 'Saudi Arabia' },
    { iataCode: 'NBO', city: 'Nairobi', airportName: 'Jomo Kenyatta International Airport', country: 'Kenya' },
    { iataCode: 'LHR', city: 'London', airportName: 'Heathrow Airport', country: 'United Kingdom' },
    { iataCode: 'IAD', city: 'Washington D.C.', airportName: 'Washington Dulles International Airport', country: 'United States' },
    { iataCode: 'FRA', city: 'Frankfurt', airportName: 'Frankfurt Airport', country: 'Germany' },
    { iataCode: 'BJR', city: 'Bahir Dar', airportName: 'Bahir Dar Ginbot 20 Airport', country: 'Ethiopia' },
    { iataCode: 'GDQ', city: 'Gondar', airportName: 'Atse Tewodros Airport', country: 'Ethiopia' },
    { iataCode: 'DIR', city: 'Dire Dawa', airportName: 'Aba Tenna Dejazmach Yilma International Airport', country: 'Ethiopia' },
  ];

  for (const ap of airports) {
    await prisma.airport.upsert({
      where: { iataCode: ap.iataCode },
      update: {},
      create: ap,
    });
  }
  console.log(`  ✓ Seeded ${airports.length} common airports`);

  // 3. Seed Support Categories (SUP-02)
  const categories = [
    'Ticket booking assistance',
    'Flight schedule inquiry',
    'Ticket change',
    'Cancellation and refund',
    'Payment issue',
    'Baggage',
    'Travel documentation',
    'General',
  ];

  for (const name of categories) {
    await prisma.supportCategory.upsert({
      where: { name },
      update: {},
      create: { name, isActive: true },
    });
  }
  console.log(`  ✓ Seeded ${categories.length} support categories`);

  // 4. Seed Default Message Templates (TPL-01)
  const templates = [
    {
      type: NotificationType.PRICE_RESPONSE,
      name: 'Default Price & Availability Response',
      body: 'Hello <b>{customer_name}</b>,\n\nHere are the flight options for route <b>{route}</b>:\n\n{options}\n\nContact us at {agency_phone} to confirm your booking.',
      parseMode: 'HTML',
    },
    {
      type: NotificationType.THANK_YOU,
      name: 'Default Ticket Issuance Thank You',
      body: 'Dear <b>{customer_name}</b>,\n\nThank you for booking with us! Your ticket for flight <b>{flight_no}</b> ({route}) on <b>{departure_date}</b> has been issued.\n\n<b>PNR:</b> {pnr}\n\nWe wish you a pleasant journey!',
      parseMode: 'HTML',
    },
    {
      type: NotificationType.PRE_DEPARTURE_REMINDER,
      name: 'Default Pre-Departure Reminder',
      body: 'Reminder for <b>{customer_name}</b>:\n\nYour flight <b>{flight_no}</b> on <b>{airline}</b> departs at <b>{departure_time}</b> on <b>{departure_date}</b>.\nPNR: {pnr}.\n\nPlease arrive at the airport 3 hours prior to departure.',
      parseMode: 'HTML',
    },
    {
      type: NotificationType.SUPPORT_RESPONSE,
      name: 'Default Support Case Update',
      body: 'Hello <b>{customer_name}</b>,\n\nRegarding your support request:\n{options}\n\nOur team is here to assist you.',
      parseMode: 'HTML',
    },
    {
      type: NotificationType.BROADCAST,
      name: 'Default Agency Announcement',
      body: 'Dear valued traveler,\n\n{options}\n\nBest regards,\nSky Link Travel Agency',
      parseMode: 'HTML',
    },
  ];

  for (const tpl of templates) {
    const existing = await prisma.messageTemplate.findFirst({ where: { type: tpl.type } });
    if (!existing) {
      await prisma.messageTemplate.create({
        data: { ...tpl, isActive: true },
      });
    }
  }
  console.log(`  ✓ Seeded default templates for all 5 notification types`);

  // 5. Seed default agency settings (USR-05)
  const settings = [
    { key: 'agency_name', value: JSON.stringify('Sky Link Travel') },
    { key: 'agency_phone', value: JSON.stringify('+251 11 661 0000') },
    { key: 'default_currency', value: JSON.stringify('ETB') },
    { key: 'timezone', value: JSON.stringify('Africa/Addis_Ababa') },
    { key: 'inquiry_overdue_threshold_hours', value: JSON.stringify(2) },
    { key: 'reminder_intervals_hours', value: JSON.stringify([24]) },
  ];

  for (const s of settings) {
    await prisma.setting.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }
  console.log(`  ✓ Seeded default agency settings`);

  console.log('✅ Seed completed successfully!');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

