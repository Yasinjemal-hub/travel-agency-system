import { PrismaClient, UserRole, NotificationType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seed...');

  // 1. Seed default Admin User (SEC-01: bcrypt cost 12)
  const adminEmail = 'admin@travelagency.et';
  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });

  // SEC-07: never a password written in the repository. Use SEED_ADMIN_PASSWORD, or a random one shown once.
  const supplied = process.env.SEED_ADMIN_PASSWORD?.trim();
  if (supplied && !(supplied.length >= 8 && /[A-Za-z]/.test(supplied) && /\d/.test(supplied))) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 8 characters with letters and numbers (SEC-01)');
  }

  if (existingAdmin && supplied && process.env.SEED_ADMIN_RESET_PASSWORD === 'true') {
    // Opt-in recovery: reset the existing admin to SEED_ADMIN_PASSWORD. Remove SEED_ADMIN_RESET_PASSWORD
    // afterwards, or every restart will put this password back.
    await prisma.user.update({
      where: { email: adminEmail },
      data: { passwordHash: await bcrypt.hash(supplied, 12), isActive: true, mustChangePassword: true },
    });
    console.log(`  ✓ Admin password reset from SEED_ADMIN_PASSWORD: ${adminEmail}`);
  }

  if (!existingAdmin) {
    const initialPassword = supplied || `Tmp-${randomBytes(9).toString('base64url')}1a`;
    const passwordHash = await bcrypt.hash(initialPassword, 12);
    await prisma.user.create({
      data: {
        name: 'System Administrator',
        email: adminEmail,
        passwordHash,
        role: UserRole.ADMIN,
        isActive: true,
        mustChangePassword: true, // USR-02: the first login must replace it
      },
    });
    console.log(`  ✓ Admin user created: ${adminEmail}`);
    if (!supplied) console.log(`    Temporary password (shown once, must be changed at first login): ${initialPassword}`);
  }

  // 2. Seed Common Airports (INQ-02: ADD / Addis Ababa Bole)
  const airports = [
    { iataCode: 'ADD', city: 'Addis Ababa', name: 'Bole International Airport', country: 'Ethiopia' },
    { iataCode: 'DXB', city: 'Dubai', name: 'Dubai International Airport', country: 'United Arab Emirates' },
    { iataCode: 'IST', city: 'Istanbul', name: 'Istanbul Airport', country: 'Turkey' },
    { iataCode: 'JED', city: 'Jeddah', name: 'King Abdulaziz International Airport', country: 'Saudi Arabia' },
    { iataCode: 'NBO', city: 'Nairobi', name: 'Jomo Kenyatta International Airport', country: 'Kenya' },
    { iataCode: 'LHR', city: 'London', name: 'Heathrow Airport', country: 'United Kingdom' },
    { iataCode: 'IAD', city: 'Washington D.C.', name: 'Washington Dulles International Airport', country: 'United States' },
    { iataCode: 'FRA', city: 'Frankfurt', name: 'Frankfurt Airport', country: 'Germany' },
    { iataCode: 'BJR', city: 'Bahir Dar', name: 'Bahir Dar Ginbot 20 Airport', country: 'Ethiopia' },
    { iataCode: 'GDQ', city: 'Gondar', name: 'Atse Tewodros Airport', country: 'Ethiopia' },
    { iataCode: 'DIR', city: 'Dire Dawa', name: 'Aba Tenna Dejazmach Yilma International Airport', country: 'Ethiopia' },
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
      body: 'Dear {customer_name},\n\n{message}\n\nBest regards,\n{agency_name}',
      parseMode: 'HTML',
    },
    {
      type: NotificationType.PAYMENT_RECEIPT,
      name: 'Default Payment Receipt',
      body: 'Payment received: {amount} for booking {reference} (payment {payment_reference}). Thank you!\n\n{agency_name}',
      parseMode: 'HTML',
    },
    {
      // sent before AND after the due date
      type: NotificationType.PAYMENT_REMINDER,
      name: 'Default Payment Reminder',
      body: 'Reminder: a balance of {amount} for booking {reference} is to be paid. Due date: {due_date}.\n\nPlease complete your payment, or contact us if you have already paid.\n\n{agency_name}',
      parseMode: 'HTML',
    },
    {
      type: NotificationType.SUPPORT_CONFIRMATION,
      name: 'Default Support Request Received',
      body: 'We have received your support request {case_number}. Our support team will attend to your request shortly.\n\n{agency_name}',
      parseMode: 'HTML',
    },
  ];

  // The first version of the announcement could not be used in a broadcast ({options}). Replaced only where nobody edited it.
  await prisma.messageTemplate.updateMany({
    where: { type: NotificationType.BROADCAST, body: 'Dear valued traveler,\n\n{options}\n\nBest regards,\nYasin Travel' },
    data: { body: templates.find((t) => t.type === NotificationType.BROADCAST)!.body },
  });

  for (const tpl of templates) {
    const existing = await prisma.messageTemplate.findFirst({ where: { type: tpl.type } });
    if (!existing) {
      await prisma.messageTemplate.create({
        data: { ...tpl, isActive: true },
      });
    }
  }
  console.log(`  ✓ Seeded default templates for ${templates.length} message types`);

  // 5. Seed default agency settings (USR-05)
  const settings = [
    { key: 'agency_name', value: JSON.stringify('Yasin Travel') },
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

