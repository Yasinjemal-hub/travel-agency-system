/*
 * Re-tests the cases the QA sheet marks Fail / Partial ("Fail & partial" tab), in a real browser, role by role.
 * Same isolated stack and variables as walkthrough.mjs (see README.md); it creates data, so never run it on a live site.
 */
import { chromium } from 'playwright-core';

const WEB = process.env.E2E_WEB ?? 'http://localhost:5174';
const API = process.env.E2E_API ?? 'http://localhost:3100/api/v1';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL ?? 'admin@travelagency.et', password: process.env.E2E_ADMIN_PASSWORD };
const { hostname, port } = new URL(API);
if (!['localhost', '127.0.0.1'].includes(hostname) || port === '3000') {
  console.error('Refusing to run: E2E_API must be an isolated local API, not port 3000.');
  process.exit(2);
}
const TAG = 'qa' + Date.now().toString(36);
const PW = 'Perm#Pass456';
let failed = 0;
const ok = (tc, name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${tc}  ${name}${detail ? ` (${detail})` : ''}`);
};
const iso = (days) => new Date(Date.now() + days * 864e5).toISOString();

async function call(method, path, token, body) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}
const must = async (...a) => {
  const r = await call(...a);
  if (r.status >= 300) throw new Error(`${a[0]} ${a[1]} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};
const login = async (email, password) => (await must('POST', '/auth/login', null, { email, password })).accessToken;

const admin = await login(ADMIN.email, ADMIN.password);
const who = {};
for (const role of ['SALES_AGENT', 'FINANCE_OFFICER', 'MANAGER', 'ADMIN']) {
  const email = `${TAG}-${role.toLowerCase()}@test.local`;
  const u = await must('POST', '/users', admin, { name: `${TAG} ${role}`, email, temporaryPassword: 'Temp#Pass123', role });
  await must('POST', '/auth/change-password', await login(email, 'Temp#Pass123'), { currentPassword: 'Temp#Pass123', newPassword: PW });
  who[role] = { id: u.id, email, token: await login(email, PW) };
}
const agent = who.SALES_AGENT.token;
const fin = who.FINANCE_OFFICER.token;
const customer = await must('POST', '/customers', agent, { fullName: `${TAG} Hanna Tesfaye`, phone: '+2519' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), passportNo: 'EP7654321', passportExpiry: iso(2000).slice(0, 10) });
const option = { airline: 'Ethiopian Airlines', flightNumbers: 'ET600', departAt: iso(30), arriveAt: iso(30.2), stops: 0, travelClass: 'Economy', fareAdult: 30000, currency: 'ETB', expiresAt: iso(5) };
const inquiry = async () => {
  const i = await must('POST', '/inquiries', agent, { customerId: customer.id, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: iso(30).slice(0, 10), adults: 1, channel: 'phone', assignedTo: who.SALES_AGENT.id });
  await must('PATCH', `/inquiries/${i.id}/status`, agent, { status: 'IN_PROGRESS' });
  return i;
};
const sale = (over = {}) =>
  must('POST', '/sales', agent, { customerId: customer.id, pnr: 'ABC123', currency: 'ETB', subtotal: 30000, segments: [{ airline: 'Ethiopian Airlines', flightNo: 'ET600', origin: 'ADD', destination: 'DXB', departAt: iso(30), arriveAt: iso(30.2), travelClass: 'Economy' }], ...over });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const as = async (role) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on('pageerror', (e) => ok('-', 'no page error', false, e.message));
  await page.goto(`${WEB}/login?tab=staff`);
  await page.fill('input[type="email"]', who[role].email);
  await page.fill('input[type="password"]', PW);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
};
const seen = (loc) => loc.first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
const menuOf = async (page) => {
  await page.getByRole('button', { name: 'Change status' }).click();
  const items = await page.getByRole('menuitem').allInnerTexts();
  return items;
};

try {
  // ── sales agent ──
  const a = await as('SALES_AGENT');
  await a.goto(`${WEB}/inquiries/new`);
  const airport = a.locator('button[role="combobox"]').filter({ hasText: /ADD|airport|city/i }).first();
  for (const term of ['ADD', 'Addis']) {
    await airport.click();
    await a.getByPlaceholder('Type to search…').fill(term);
    ok('TC-INQ-006', `typing "${term}" finds Addis Ababa Bole`, await seen(a.getByRole('option', { name: /ADD · Addis Ababa.*Bole/ })));
    await a.keyboard.press('Escape');
  }

  const inq = await inquiry();
  await must('POST', `/inquiries/${inq.id}/options`, agent, option);
  await a.goto(`${WEB}/inquiries/${inq.id}`);
  await a.getByRole('button', { name: /Add.*option/i }).first().click();
  ok('TC-INQ-010', 'the option form has a field for the reason', await seen(a.getByLabel('Reason for the changed total')));
  await a.keyboard.press('Escape');
  await a.getByRole('list', { name: 'Price options' }).getByRole('button', { name: 'Edit' }).first().click(); // a complete option: only the reason is missing
  const form = a.getByRole('dialog');
  await form.getByLabel('Change total to (optional)').fill('65000');
  await form.getByRole('button', { name: 'Save' }).click();
  ok('TC-INQ-010', 'a changed total without a reason is blocked', await seen(form.getByText('Give the reason for the changed total')));
  await form.getByLabel('Reason for the changed total').fill('Agreed discount');
  await form.getByRole('button', { name: 'Save' }).click();
  ok('TC-INQ-010', 'saved once the reason is given', await seen(a.getByRole('list', { name: 'Price options' }).getByText(/65,000/)));
  const over = await call('POST', `/inquiries/${inq.id}/options`, agent, { ...option, overrideTotalPrice: 65000 });
  const good = await call('POST', `/inquiries/${inq.id}/options`, agent, { ...option, overrideTotalPrice: 65000, overrideReason: 'Agreed discount' });
  ok('TC-INQ-010', 'the API refuses it without a reason and saves it with one', over.status === 400 && good.status === 201 && Number(good.body.totalPrice) === 65000, `${over.status}, ${good.status}`);

  await must('PATCH', `/inquiries/${inq.id}/status`, agent, { status: 'RESPONSE_SENT' });
  await a.goto(`${WEB}/inquiries/${inq.id}`);
  ok('TC-INQ-013', '"Customer declined (close)" is offered once options were sent', (await menuOf(a)).includes('Customer declined (close)'));
  await a.getByRole('menuitem', { name: 'Customer declined (close)' }).click();
  await a.getByRole('dialog').locator('textarea').fill('Too expensive');
  await a.getByRole('dialog').getByRole('button').filter({ hasNotText: /Cancel|Close/ }).last().click();
  ok('TC-INQ-013', 'the inquiry becomes Closed', await seen(a.getByTestId('inquiry-status').filter({ hasText: 'Closed' })));
  ok('TC-INQ-016', 'a declined inquiry offers no conversion to a sale', (await a.getByRole('button', { name: /Convert/ }).count()) === 0);
  const opt = (await must('GET', `/inquiries/${inq.id}`, agent)).options[0];
  const conv = await call('POST', `/inquiries/${inq.id}/convert`, agent, { optionId: opt.id });
  ok('TC-INQ-016', 'and the API refuses it', conv.status === 409, String(conv.status));
  const reopen = async (role) => (await call('PATCH', `/inquiries/${inq.id}/status`, who[role].token, { status: 'IN_PROGRESS', reason: 'test' })).status;
  const r = [await reopen('SALES_AGENT'), await reopen('ADMIN'), await reopen('MANAGER')];
  ok('TC-INQ-015', 'reopen: agent 403, admin 403, manager 200', r.join() === '403,403,200', r.join());

  const s = await sale();
  await a.goto(`${WEB}/sales/${s.id}?tab=passengers`);
  await a.getByRole('tab', { name: /Passengers/ }).click();
  await a.getByRole('button', { name: 'Add passenger' }).click();
  await a.getByLabel(/First name/).fill('Liya');
  await a.getByLabel(/(Last name|Surname)/).fill('Tesfaye');
  await a.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  ok('TC-SAL-003', 'a passenger without a passport number is not saved', await seen(a.getByText('Enter the passport number')));
  const bare = await call('POST', `/sales/${s.id}/passengers`, agent, { firstName: 'Liya', lastName: 'Tesfaye', passengerType: 'adult' });
  ok('TC-SAL-003', 'and the API refuses it', bare.status === 400, bare.body?.error?.code);

  // ── payment, refund, ticket ──
  const paid = await must('POST', `/sales/${s.id}/payments`, fin, { amount: 30000, method: 'CASH' });
  const paymentId = paid.payment.id;
  if (paid.payment.status !== 'CONFIRMED') await must('PATCH', `/payments/${paymentId}/status`, fin, { status: 'CONFIRMED' });
  await a.goto(`${WEB}/sales/${s.id}`);
  await a.getByRole('button', { name: /Issue tickets/ }).first().click();
  const dlg = a.getByRole('dialog');
  const go = dlg.getByRole('button', { name: 'Issue tickets' });
  ok('TC-SAL-013', 'blocked without ticket numbers', await go.isDisabled());
  for (const i of await dlg.locator('input[inputmode="numeric"]').all()) await i.fill('0711234567890');
  ok('TC-SAL-013', 'PNR and issue date are shown', (await dlg.innerText()).includes('ABC123') && (await dlg.getByRole('button', { name: 'Clear date and time' }).count()) === 1);
  await dlg.getByRole('button', { name: 'Clear date and time' }).click();
  ok('TC-SAL-013', 'blocked without an issue date', (await go.isDisabled()) && (await seen(dlg.getByText('Enter the issue date'))));
  const refund = await call('POST', `/payments/${paymentId}/refund`, fin, { amount: 5000, reason: 'Date change penalty', method: 'CASH' });
  ok('TC-SAL-007', 'refund recorded', refund.status < 300, String(refund.status));
  const now = await must('GET', `/sales/${s.id}`, agent);
  const issue = await call('POST', `/sales/${s.id}/issue-tickets`, agent, { version: now.version, tickets: now.passengers.map((p) => ({ passengerId: p.id, ticketNumber: '0711234567890' })) });
  ok('TC-SAL-013', 'a sale that is only partly paid after a refund cannot be issued', issue.status === 400 && issue.body.error.code === 'ISSUE_REQUIRES_PAID', issue.body?.error?.code);

  const rest = await must('POST', `/sales/${s.id}/payments`, fin, { amount: 5000, method: 'CASH' });
  if (rest.payment.status !== 'CONFIRMED') await must('PATCH', `/payments/${rest.payment.id}/status`, fin, { status: 'CONFIRMED' });
  const full = await must('GET', `/sales/${s.id}`, agent);
  await must('POST', `/sales/${s.id}/issue-tickets`, agent, { version: full.version, tickets: full.passengers.map((p) => ({ passengerId: p.id, ticketNumber: String(Date.now()) })) });
  await a.goto(`${WEB}/sales/${s.id}`);
  await a.getByRole('tab', { name: /Flights/ }).click();
  const reminders = a.locator('section[aria-labelledby="reminders"]');
  ok('TC-E2E-001', 'once the ticket is issued, the sale shows when the reminder will be sent', (await seen(reminders.getByRole('listitem'))) && !/scheduled when the tickets are issued/.test(await reminders.innerText()), (await reminders.innerText()).replace(/\s+/g, ' '));

  // ── finance ──
  const f = await as('FINANCE_OFFICER');
  await f.goto(`${WEB}/reports/cancelled-refunded`);
  ok('TC-SAL-007', 'the refund is in "Cancelled and refunded tickets"', await seen(f.getByRole('row').filter({ hasText: s.reference }).filter({ hasText: '5,000' })));
  await f.goto(`${WEB}/customers/${customer.id}`);
  ok('TC-NFR-008', 'finance sees that the passport is hidden', await seen(f.getByText('Hidden for your role')));
  ok('TC-NFR-008', 'no part of the number is on the page', !(await f.locator('body').innerText()).includes('4321'));
  await f.goto(`${WEB}/reports/sales-by-airline?interval=month`);
  await f.getByRole('button', { name: 'Export' }).click();
  const [file] = await Promise.all([f.waitForEvent('download'), f.getByRole('menuitem', { name: /Excel/ }).click()]);
  ok('TC-NFR-008', 'finance can export a report', /xlsx$/.test(file.suggestedFilename()), file.suggestedFilename());
  const logs = JSON.stringify((await must('GET', '/audit-logs?action=REPORT_EXPORTED&pageSize=20', who.ADMIN.token)).data ?? []);
  ok('TC-NFR-008', 'the export is in the audit log', logs.includes('REPORT_EXPORTED'));

  await sale({ segments: [{ airline: 'Kenya Airways', flightNo: 'KQ401', origin: 'ADD', destination: 'NBO', departAt: iso(40), arriveAt: iso(40.1), travelClass: 'Economy' }] });
  for (const [key, label, value, other] of [['sales-by-airline', 'Airline', 'Kenya Airways', 'Ethiopian Airlines'], ['sales-by-destination', 'Destination', 'NBO', 'DXB']]) {
    await f.goto(`${WEB}/reports/${key}`);
    await seen(f.getByRole('cell', { name: other }));
    await f.getByRole('combobox', { name: label }).click();
    await f.getByRole('option', { name: value }).click();
    await f.getByRole('cell', { name: other }).first().waitFor({ state: 'detached' }).catch(() => {});
    ok('TC-RPT-004', `${label} filter shows only ${value}`, (await seen(f.getByRole('cell', { name: value }))) && (await f.getByRole('cell', { name: other }).count()) === 0);
  }

  // ── administrator ──
  const d = await as('ADMIN');
  await d.goto(`${WEB}/admin/settings`);
  const category = `Visa ${TAG}`;
  await seen(d.getByText('Support categories'));
  const add = d.locator('form').filter({ has: d.getByRole('button', { name: /Add/ }) }).last();
  await add.locator('input').fill(category);
  await add.getByRole('button', { name: /Add/ }).click();
  ok('TC-SUP-002', 'category added in Settings', await seen(d.getByText(category)));
  const cats = JSON.stringify(await must('GET', '/support-cases/categories', agent));
  ok('TC-SUP-002', 'and offered for new cases at once', cats.includes(category));
  await d.goto(`${WEB}/messages`);
  ok('TC-TG-013', 'history can be filtered by date', (await seen(d.getByRole('button', { name: 'From date' }))) && (await seen(d.getByRole('button', { name: 'To date' }))));
  ok('TC-TG-013', 'history shows the date', await seen(d.getByRole('columnheader', { name: 'Created' })));
  await d.goto(`${WEB}/analytics`);
  ok('TC-INQ-017', 'the dashboard lets an administrator change the overdue limit', await seen(d.getByRole('button', { name: /limit|change/i })));

  // ── password policy and lockout (a throwaway account) ──
  const weak = await call('POST', '/users', admin, { name: 'Weak', email: `${TAG}-weak@test.local`, temporaryPassword: 'abcdefg', role: 'SALES_AGENT' });
  const victim = { email: who.MANAGER.email };
  for (let i = 0; i < 5; i++) await call('POST', '/auth/login', null, { ...victim, password: 'Wrong#Pass999' });
  const locked = await call('POST', '/auth/login', null, { ...victim, password: PW });
  ok('TC-NFR-001', 'weak password refused; locked after 5 failures even with the right password', weak.status === 400 && locked.status === 403, `${weak.status}, ${locked.status} ${locked.body?.error?.message ?? ''}`);
} catch (e) {
  ok('-', 'run finished', false, e.message.slice(0, 600));
  for (const c of browser.contexts()) for (const p of c.pages()) console.log('  at', p.url());
}
await browser.close();
console.log(failed ? `${failed} check(s) failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
