/*
 * Staff-app walkthrough: drives the real UI in Chrome as five roles and checks the full business flow.
 * Runs ONLY against an isolated stack (API on a disposable database), never the dev API on port 3000.
 *   E2E_WEB   web dev server   (default http://localhost:5174)
 *   E2E_API   API base URL      (default http://localhost:3100/api/v1)
 *   CHROME_PATH                 (default C:/Program Files/Google/Chrome/Application/chrome.exe)
 *   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD   seeded administrator of that database
 * Options: --width 1440|768|375   --shots <dir>   (see e2e/README.md)
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : fallback; };
const WIDTH = Number(arg('--width', '1440'));
const WEB = process.env.E2E_WEB ?? 'http://localhost:5174';
const API = process.env.E2E_API ?? 'http://localhost:3100/api/v1';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL ?? 'admin@travelagency.et', password: process.env.E2E_ADMIN_PASSWORD ?? 'Admin1234!' };
if (new URL(API).port === '3000') {
  console.error('Refusing to run: E2E_API points at port 3000 (the development API and its real data). Use an isolated API.');
  process.exit(2);
}
const OUT = path.resolve(arg('--shots', path.join(HERE, 'shots', String(WIDTH))));
fs.mkdirSync(OUT, { recursive: true });
const TAG = 'ui' + Date.now().toString(36);
const PW = 'Perm#Pass456';
const results = [];
const problems = [];
const ok = (name, cond, detail = '') => { results.push({ name, ok: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

async function api(method, p, token, body) {
  const r = await fetch(API + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}
async function seed() {
  const admin = (await api('POST', '/auth/login', null, ADMIN)).body.accessToken;
  const users = {};
  for (const [w, role] of [['agent', 'SALES_AGENT'], ['fin', 'FINANCE_OFFICER'], ['sup', 'SUPPORT_AGENT'], ['mgr', 'MANAGER']]) {
    const email = `${TAG}-${w}@test.local`;
    const u = await api('POST', '/users', admin, { name: `${TAG} ${w}`, email, temporaryPassword: 'Temp#Pass123', role });
    const t = (await api('POST', '/auth/login', null, { email, password: 'Temp#Pass123' })).body.accessToken;
    await api('POST', '/auth/change-password', t, { currentPassword: 'Temp#Pass123', newPassword: PW });
    users[w] = { id: u.body.id, email };
  }
  {
    const email = `${TAG}-fresh@test.local`;
    const u = await api('POST', '/users', admin, { name: `${TAG} fresh`, email, temporaryPassword: 'Temp#Pass123', role: 'SALES_AGENT' });
    users.fresh = { id: u.body.id, email };
  }
  // Where customers pay: shown in the payment details of a sale.
  await api('PATCH', '/settings', admin, { bankAccounts: [{ bankName: 'Walk Bank', accountName: 'Walk Travel', accountNumber: '1000123456789', currency: 'ETB' }] });
  const cust = await api('POST', '/customers', admin, { fullName: `${TAG} Hanna Tesfaye`, phone: '+2519' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), nationality: 'ET' });
  // An unassigned inquiry, for the "pick it up yourself" view of a sales agent.
  const travelDate = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const open = await api('POST', '/inquiries', admin, { customerId: cust.body.id, tripType: 'ONE_WAY', origin: 'ADD', destination: 'NBO', travelDate, adults: 1, channel: 'phone' });
  return { users, customer: cust.body, unassignedInquiry: open.body, adminToken: admin };
}

let PAGE;
async function main() {
  const { users, customer, unassignedInquiry, adminToken } = await seed();
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: WIDTH < 800 ? 812 : 900 } });
  const page = await ctx.newPage();
  PAGE = page;
  page.setDefaultNavigationTimeout(180000);
  page.setDefaultTimeout(30000);
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text().slice(0, 200)}`); });
  page.on('response', (r) => { if (r.status() === 404) problems.push(`404 ${r.url().replace(WEB, '')}`); });
  page.on('pageerror', (e) => problems.push(`pageerror on ${page.url().replace(WEB, '')}: ${e.message.slice(0, 200)}`));
  page.on('response', (r) => { if (r.url().includes('/api/v1/') && r.status() >= 400 && !r.url().includes('/auth/refresh')) problems.push(`HTTP ${r.status()} ${r.request().method()} ${r.url().replace(/.*\/api\/v1/, '')}`); });
  // Every screenshot also checks that the page does not scroll sideways at this width.
  // In-app navigation without a page reload (each reload spends a rate-limited session refresh, as it would for a
  // person pressing F5); full loads stay for the login page and the very first visit.
  const go = async (target) => {
    const p = String(target).replace(WEB, '');
    const onApp = page.url().startsWith(WEB) && !new URL(page.url()).pathname.startsWith('/login');
    if (!onApp || p.startsWith('/login')) return page.goto(WEB + p);
    await page.evaluate((to) => {
      window.history.pushState({}, '', to);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, p);
    await page.waitForURL((u) => u.pathname + u.search === new URL(WEB + p).pathname + new URL(WEB + p).search, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400); // let the new page start its requests before anyone waits for them to finish
    await settle();
  };
  // Wait until nothing on the page is loading: antd spinners now, aria-busy regions after the migration.
  const settle = () =>
    page.waitForFunction(() => !document.querySelector('.ant-spin-spinning, [aria-busy="true"]') && !/Loading…/.test(document.body.innerText.slice(0, 400)), null, { timeout: 60000 }).catch(() => {});
  const shot = async (n) => {
    await settle();
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    ok(`no sideways scroll @${WIDTH}px: ${n}`, fits);
    // Let open/close animations (dialogs, menus, toasts entering) finish so the picture shows the settled state.
    await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running' || x.effect?.getTiming().iterations === Infinity), null, { timeout: 3000 }).catch(() => {});
    // A screenshot is evidence, not a check: on a slow machine it may time out; note it and carry on.
    await page.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true, timeout: 90000 }).catch((e) => console.log(`WARN  screenshot ${n} skipped: ${String(e.message).slice(0, 120)}`));
  };
  // Form helpers that work for both the old antd forms and the new shadcn forms (antd parts removed in Task 11).
  const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const labelRe = (label) => new RegExp('^\\s*' + escapeRe(label) + '(\\s*\\*)?\\s*(\\(optional\\))?\\s*$');
  const fieldIn = (root, label) =>
    root.locator('.ant-form-item, [data-slot="form-item"], [data-field]').filter({ has: page.locator('label').filter({ hasText: labelRe(label) }) }).first();
  const item = (label) => fieldIn(page.locator('body'), label);
  const modalItem = (label) => fieldIn(page.locator('.ant-modal-content, [role="dialog"]').last(), label);
  const fillIn = async (scope, text) => { const i = scope.locator('input, textarea').first(); await i.click(); await i.fill(String(text)); };
  const pickDate = async (scope, text) => {
    // antd picker: type the date, confirm with OK (date + time) or click the selected day.
    if (await scope.locator('.ant-picker').count()) {
      const i = scope.locator('input').first();
      await i.click(); await i.fill(text);
      const dd = page.locator('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)').last();
      if (/\d{2}:\d{2}$/.test(text)) await dd.locator('.ant-picker-ok button').click();
      else await dd.locator('td.ant-picker-cell-selected').first().click();
      await dd.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      return;
    }
    // shadcn picker: open, move to the month, click the day (cells carry data-day="YYYY-MM-DD"), set the time.
    const [d, m, y, hh, mm] = text.match(/^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}))?$/).slice(1);
    const iso = `${y}-${m}-${d}`;
    await scope.locator('button').first().click();
    const pop = page.locator('[data-slot="popover-content"]').last();
    // Calendars with a year range show month / year dropdowns: jump straight to the month.
    const yearSel = pop.locator('select[aria-label*="year" i]');
    if (await yearSel.count()) {
      await yearSel.selectOption(String(Number(y)));
      await pop.locator('select[aria-label*="month" i]').selectOption(String(Number(m) - 1));
    }
    for (let i = 0; i < 36 && !(await pop.locator(`[data-day="${iso}"]`).count()); i++) {
      const shown = await pop.locator('[data-day]').first().getAttribute('data-day');
      await pop.getByRole('button', { name: shown && shown < iso ? /next month/i : /previous month/i }).click();
    }
    await pop.locator(`[data-day="${iso}"] button`).first().click();
    if (hh) {
      await pop.getByLabel('Time (EAT)').fill(`${hh}:${mm}`);
      await pop.getByRole('button', { name: 'Done' }).click();
    }
    await pop.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  };
  const menuItem = (name) => page.locator('[role="menuitem"], .ant-dropdown-menu-item').filter({ hasText: name }).first();
  const selectOpt = async (scope, optionText, typed) => {
    // New searchable select (shadcn combobox): open, type into its search box, pick the option.
    const combo = scope.locator('button[role="combobox"]');
    if (await combo.count()) {
      await combo.first().click();
      if (typed) await page.getByPlaceholder('Type to search…').last().fill(typed);
      const item = page.locator('[cmdk-item], [role="listbox"] [role="option"]').filter({ hasText: optionText }).first();
      await item.waitFor({ timeout: 15000 });
      await item.click();
      return;
    }
    await scope.locator('.ant-select-selector').click();
    if (typed) await page.keyboard.type(typed, { delay: 30 });
    const opt = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').filter({ hasText: optionText }).first();
    await opt.waitFor({ timeout: 10000 });
    await opt.click();
  };
  const toastHas = async (text) => page.locator('[data-sonner-toast], .ant-message-notice', { hasText: text }).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  const login = async (who) => {
    if (who === 'admin' && !users.admin) users.admin = { email: ADMIN.email };
    await ctx.clearCookies();
    await page.goto(WEB + '/login?tab=staff');
    await page.evaluate(() => localStorage.clear());
    await page.goto(WEB + '/login?tab=staff');
    await page.getByLabel(/email/i).fill(users[who].email);
    await page.getByLabel(/^password$/i).fill(who === 'admin' ? ADMIN.password : who === 'fresh' ? 'Fresh#Pass456' : PW);
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  };
  const day = (n) => { const d = new Date(Date.now() + n * 864e5); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

  // ── Login page
  await page.goto(WEB + '/login?tab=staff');
  await page.getByLabel(/email/i).waitFor();
  await shot('00-login');

  // ── Authentication
  const typeLogin = async (email, password) => {
    await page.getByLabel(/^email/i).fill(email);
    await page.getByLabel(/^password$/i).fill(password);
  };
  await typeLogin(users.agent.email, 'Wrong#Pass999');
  await page.getByRole('button', { name: /sign in/i }).click();
  ok('wrong password shows the server message', await page.getByRole('alert').filter({ hasText: /invalid|incorrect/i }).first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  let loginPosts = 0;
  const countLogin = (r) => { if (r.method() === 'POST' && r.url().endsWith('/auth/login')) loginPosts++; };
  page.on('request', countLogin);
  await typeLogin(users.agent.email, PW);
  await page.getByRole('button', { name: /sign in/i }).dblclick();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });
  page.off('request', countLogin);
  ok('double-click on Sign in sends exactly one login request', loginPosts === 1, `${loginPosts} requests`);
  await go(WEB + '/profile');
  await settle();
  ok('profile shows name, email and role', (await page.locator('main').getByText(users.agent.email).first().waitFor({ timeout: 30000 }).then(() => true, () => false)) && (await page.locator('main').getByText('Sales agent').first().isVisible()));
  await shot('00-profile');

  // forced password change for a user still on the temporary password
  await ctx.clearCookies();
  await page.goto(WEB + '/login?tab=staff');
  await page.evaluate(() => localStorage.clear());
  await page.goto(WEB + '/login?tab=staff');
  await typeLogin(users.fresh.email, 'Temp#Pass123');
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((u) => u.pathname.startsWith('/change-password'), { timeout: 30000 });
  ok('temporary password leads to the change-password page', true);
  await page.getByLabel(/temporary password/i).fill('Temp#Pass123');
  await page.getByLabel(/^new password/i).fill('short1');
  await page.getByLabel(/confirm new password/i).fill('short2');
  await page.getByRole('button', { name: /change password/i }).click();
  ok('weak new password is refused under the field', await page.getByText('Use at least 8 characters with letters and numbers').first().waitFor({ timeout: 10000 }).then(() => true, () => false));
  ok('mismatched confirmation is refused under the field', await page.getByText('Passwords do not match').first().isVisible());
  await shot('00-change-password-errors');
  await page.getByLabel(/^new password/i).fill('Fresh#Pass456');
  await page.getByLabel(/confirm new password/i).fill('Fresh#Pass456');
  await page.getByRole('button', { name: /change password/i }).click();
  ok('valid change lets the user in', await page.waitForURL((u) => u.pathname.startsWith('/customers'), { timeout: 30000 }).then(() => true, () => false));

  // ── Sales agent: inquiry → option → response sent → sale → payment
  await login('agent');
  await go(WEB + '/customers');
  await settle();
  await shot('00-customers-list');
  await go(WEB + '/customers/' + customer.id);
  await settle();
  await shot('00-customer-detail');
  await go(WEB + '/inbox');
  await settle();
  await shot('00-inbox');

  // ── Customers (sales agent): list, create with duplicate phone, edit, tabs, deactivate / reactivate
  await go(WEB + '/customers?q=' + TAG);
  await settle();
  ok('customer list search finds the seeded customer', await page.locator('main').getByText(`${TAG} Hanna Tesfaye`).locator('visible=true').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  if (WIDTH < 768) ok('customer list shows cards on phones', await page.locator('main ul[aria-label] li').first().isVisible());
  await go(WEB + '/customers?q=' + TAG + '&isActive=false');
  await settle();
  ok('a filter with no matches shows the empty state', await page.getByText('No customers match these filters').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  await go(WEB + '/customers');
  await settle();
  if (WIDTH >= 768) {
    await page.locator('main').getByRole('button', { name: /^customer$/i }).click();
    await page.waitForURL(/sort=fullName/, { timeout: 15000 }).catch(() => {});
    ok('clicking a column header sorts the list', /sort=fullName/.test(page.url()), page.url().replace(WEB, ''));
  }
  await page.getByRole('combobox', { name: 'Rows per page' }).click();
  await page.getByRole('option', { name: '50 / page' }).click();
  await page.waitForURL(/pageSize=50/, { timeout: 15000 }).catch(() => {});
  ok('page size is remembered in the address', /pageSize=50/.test(page.url()));

  await page.getByRole('button', { name: 'Add customer' }).first().click();
  await page.getByLabel('Full name').fill(`${TAG} Meron Alemu`);
  await page.getByLabel('Phone').fill(customer.phone);
  await page.getByRole('button', { name: 'Create customer' }).click();
  ok('a phone that already exists shows the duplicate warning with a link', await page.getByRole('link', { name: `${TAG} Hanna Tesfaye` }).first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('00-customer-duplicate');
  const newPhone = '+2519' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  await page.getByLabel('Phone').fill(newPhone);
  await page.getByRole('button', { name: 'Create customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/, { timeout: 30000 });
  const newCustomerUrl = page.url();
  ok('new customer saved and opened', await page.locator('main h1').filter({ hasText: `${TAG} Meron Alemu` }).waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Email').fill(`${TAG}-meron@example.com`);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/, { timeout: 30000 });
  ok('edit saves and returns to the profile', await page.locator('main').getByText(`${TAG}-meron@example.com`).first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  for (const t of ['Overview', 'Inquiries', 'Bookings & sales', 'Payments', 'Flight history', 'Support cases', 'Telegram messages', 'Audit timeline']) {
    const tab = page.getByRole('tab', { name: new RegExp('^' + t.replace('&', '\&')) });
    const visible = await tab.isVisible().catch(() => false);
    if (visible) await tab.click();
    ok(`customer tab opens: ${t}`, visible && (await tab.getAttribute('aria-selected')) === 'true');
  }
  await shot('00-customer-tabs');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Deactivate customer' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Deactivate' }).click();
  ok('deactivate (after confirming) marks the customer deactivated', await page.locator('main').getByText('Deactivated').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Reactivate customer' }).click();
  ok('reactivate restores the customer', await page.locator('main').getByText('Active client').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await go(WEB + '/customers');
  await go(WEB + '/customers');
  // On narrow screens the main menu is a drawer behind the "Open menu" button.
  const openMenu = async () => {
    const menuButton = page.getByRole('button', { name: 'Open menu' });
    if (await menuButton.isVisible().catch(() => false)) await menuButton.click();
  };
  await page.getByRole('heading').first().waitFor();
  await openMenu();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'Inquiries' }).waitFor();
  for (const n of ['Inquiries', 'Sales', 'Support cases']) ok(`nav shows ${n}`, await nav.getByRole('link', { name: n, exact: true }).isVisible());
  await nav.getByRole('link', { name: 'Inquiries' }).click();
  await page.getByRole('button', { name: 'New inquiry' }).click();
  await selectOpt(item('Customer'), `${TAG} Hanna`, TAG);
  await selectOpt(item('From'), 'ADD ·', 'Addis');
  await selectOpt(item('To'), 'DXB ·', 'DXB');
  await pickDate(item('Departure date'), day(30));
  await pickDate(item('Return date'), day(40));
  await fillIn(item('Children'), 1);
  await fillIn(item('Notes'), 'Prefers morning flights');
  await page.getByRole('button', { name: 'Record inquiry' }).click();
  await page.waitForURL(/\/inquiries\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const inquiryUrl = page.url();
  ok('agent records an inquiry and lands on its page', await page.locator('main h1').filter({ hasText: /INQ-/ }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  ok('new inquiry is assigned to the agent (status Assigned)', await page.getByTestId('inquiry-status').filter({ hasText: /^Assigned$/ }).waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('01-inquiry-new');

  await page.getByRole('button', { name: /Change status/ }).click();
  await menuItem('In progress').click();
  await page.waitForTimeout(800);
  ok('status → In progress', await page.getByTestId('inquiry-status').filter({ hasText: /^In progress$/ }).waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.getByRole('button', { name: 'Follow-up' }).click();
  await pickDate(modalItem('Next follow-up'), day(2) + ' 10:00');
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save' }).click();
  ok('follow-up can be scheduled', await toastHas('Follow-up scheduled'));
  await page.getByRole('button', { name: 'Follow-up' }).click();
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Clear', exact: true }).click();
  ok('follow-up can be cleared', await toastHas('Follow-up cleared'));
  await page.getByRole('button', { name: 'Add price option' }).click();
  await fillIn(modalItem('Airline'), 'Ethiopian Airlines');
  await fillIn(modalItem('Flight numbers'), 'ET 600, ET 601');
  await pickDate(modalItem('Departs (EAT)'), day(30) + ' 08:00');
  await pickDate(modalItem('Arrives (EAT)'), day(30) + ' 13:00');
  await fillIn(modalItem('Adult fare (×1)'), 30000);
  await fillIn(modalItem('Child fare (×1)'), 22500);
  await fillIn(modalItem('Baggage'), '2 x 23 kg');
  const est = await page.locator('[role="dialog"]').getByText(/52,500\.00 ETB/).isVisible();
  ok('option form previews the total (30,000 + 22,500)', est);
  await page.getByRole('button', { name: 'Add option' }).click();
  ok('option added', await toastHas('Price option added'));
  await page.waitForTimeout(800);
  ok('status became Price confirmed automatically', await page.getByTestId('inquiry-status').filter({ hasText: /^Price confirmed$/ }).waitFor({ timeout: 15000 }).then(() => true, () => false));
  const convertBtn = page.getByRole('button', { name: 'Convert to sale' }).first();
  ok('Convert is disabled until the options are sent', await convertBtn.isDisabled());
  await shot('02-inquiry-option');

  await page.getByRole('button', { name: 'Send options to customer' }).click();
  await page.locator('[role="dialog"] pre').waitFor({ timeout: 15000 });
  ok('preview shows the message text', ((await page.locator('[role="dialog"] pre').textContent()) ?? '').includes('Ethiopian'));
  ok('no Telegram: warning shown and Telegram send disabled', (await page.locator('[role="dialog"]').getByText(/no linked Telegram/i).first().isVisible()) && (await page.getByRole('button', { name: 'Send on Telegram' }).isDisabled()));
  await shot('03-send-options');
  await page.getByRole('button', { name: 'I sent them another way' }).click();
  ok('marked as sent (Response sent)', await toastHas('Marked as sent'));
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Convert to sale' }).first().click();
  await fillIn(modalItem(`Service fee (ETB)`), 500);
  await pickDate(modalItem('Payment due'), day(5));
  await page.getByRole('button', { name: 'Create sale' }).click();
  await page.waitForURL(/\/sales\/[0-9a-f-]{36}\?pay=1$/, { timeout: 15000 });
  const payText = page.getByRole('dialog', { name: /^Payment details for/ }).locator('pre');
  await payText.waitFor({ timeout: 30000 });
  const asked = (await payText.textContent()) ?? '';
  ok('conversion shows the payment details to send', asked.includes('Amount to pay: 53,000.00 ETB') && asked.includes('Account number: 1000123456789'));
  await shot('03b-payment-details');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).first().click();
  await page.waitForURL(/\/sales\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const saleUrl = page.url();
  ok('conversion opens the new sale', await page.locator('main h1').filter({ hasText: /SAL-/ }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  ok('sale amount due = 52,500 + 500 fee', await page.getByText('53,000.00 ETB').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  await page.getByRole('tab', { name: /Flights/ }).click();
  ok('flights copied from the option', await page.getByText('ET 600').first().isVisible());
  await page.getByRole('tab', { name: /Passengers/ }).click();
  await page.getByRole('button', { name: 'Add passenger' }).click();
  await fillIn(modalItem('First name'), 'Liya');
  await fillIn(modalItem('Last name'), 'Tesfaye');
  await selectOpt(modalItem('Type'), 'Child');
  await pickDate(modalItem('Date of birth'), '12/03/2018');
  await fillIn(modalItem('Passport number'), 'EP8800001');
  await pickDate(modalItem('Passport expiry'), '12/03/2031');
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save', exact: true }).click();
  ok('passenger added', await toastHas('Passenger added'));
  // The same name and birth date again: refused, with the reason. The same name alone: confirmable as a different person.
  await page.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  await page.getByRole('button', { name: 'Add passenger' }).click();
  await fillIn(modalItem('First name'), 'Liya');
  await fillIn(modalItem('Last name'), 'Tesfaye');
  await selectOpt(modalItem('Type'), 'Child');
  await pickDate(modalItem('Date of birth'), '12/03/2018');
  await fillIn(modalItem('Passport number'), 'EP8800002');
  await pickDate(modalItem('Passport expiry'), '12/03/2031');
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save', exact: true }).click();
  ok('same name and birth date is refused with the reason', await page.locator('[role="dialog"] [role="alert"]').filter({ hasText: 'same name and date of birth' }).waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('04a-duplicate-refused');
  await modalItem('Date of birth').getByRole('button', { name: 'Clear date' }).click();
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save', exact: true }).click();
  const dupDialog = page.getByRole('alertdialog').filter({ hasText: 'Possible duplicate passenger' });
  ok('a possible duplicate passenger asks for confirmation', await dupDialog.waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('04b-duplicate-confirm');
  await dupDialog.getByRole('button', { name: 'Yes, a different person' }).click().catch(() => {});
  ok('confirmed duplicate is added', await toastHas('Passenger added'));
  await settle();
  ok('passenger list shows both', await page.locator('main ul[aria-label="Passengers"] > li').filter({ hasText: 'Liya Tesfaye' }).nth(1).waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.getByRole('tab', { name: /Payments/ }).click();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await fillIn(modalItem('Amount (ETB)'), 20000);
  await fillIn(modalItem('Channel'), 'Telebirr');
  await fillIn(modalItem('Transaction reference'), 'TX-' + TAG.toUpperCase());
  await page.locator('#payment-receipt').setInputFiles({ name: 'slip.png', mimeType: 'image/png', buffer: await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } }) });
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Record payment' }).click();
  ok('agent records a payment (awaiting confirmation)', await toastHas('Payment recorded'));
  await page.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  await page.getByRole('button', { name: 'Record payment' }).click();
  await fillIn(modalItem('Amount (ETB)'), 1000);
  await fillIn(modalItem('Transaction reference'), 'TX2-' + TAG.toUpperCase());
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Record payment' }).click();
  ok('agent records a second payment', await toastHas('Payment recorded'));
  await page.waitForTimeout(800);
  await settle();
  ok('agent sees no Confirm button', !(await page.getByRole('button', { name: 'Confirm' }).first().isVisible()));
  ok('balance shows 21,000 awaiting confirmation (20,000 + 1,000)', await page.getByRole('group', { name: 'Awaiting confirmation' }).getByText('21,000.00').waitFor({ timeout: 15000 }).then(() => true, () => false));

  // Edit while someone else saves the sale: the second save is refused with a plain message; the retry keeps their change.
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await fillIn(modalItem('PNR'), 'ABC123');
  {
    const saleId = saleUrl.split('/').pop();
    let tok = adminToken;
    let got = await api('GET', '/sales/' + saleId, tok);
    if (got.status === 401) { tok = (await api('POST', '/auth/login', null, ADMIN)).body.accessToken; got = await api('GET', '/sales/' + saleId, tok); }
    const cur = got.body;
    await api('PATCH', '/sales/' + saleId, tok, { version: cur.version, notes: 'Changed by a colleague' });
  }
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save', exact: true }).click();
  ok('a stale edit is refused with a plain message', await toastHas('Someone else changed this sale'));
  await page.waitForTimeout(1500);
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Save', exact: true }).click();
  ok('the retry saves', await toastHas('Sale updated'));
  ok("the retry keeps the colleague's change and adds the PNR", (await page.getByText('Changed by a colleague').first().waitFor({ timeout: 15000 }).then(() => true, () => false)) && (await page.locator('main').getByText('ABC123').first().waitFor({ timeout: 15000 }).then(() => true, () => false)));
  await shot('04-sale-agent');

  // Agent opens a support case for the sale
  await go(WEB + '/support/new');
  await selectOpt(item('Customer'), `${TAG} Hanna`, TAG);
  await page.waitForTimeout(800);
  await selectOpt(item('Related booking'), 'SAL-');
  await fillIn(item('Subject'), 'Change return date');
  await fillIn(item('What happened'), 'Customer wants to return two days later.');
  await selectOpt(item('Priority'), 'High');
  await page.getByRole('button', { name: 'Open case' }).click();
  await page.waitForURL(/\/support\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const caseUrl = page.url();
  ok('agent opens a support case', await page.locator('main h1').filter({ hasText: /SUP-/ }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  ok('sales agent sees the case read-only', await page.getByText('You can follow this case').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('05-case-agent');

  // ── Finance confirms the payment
  await login('fin');
  await go(saleUrl);
  const payRow = (t) => page.locator('main ul[aria-label="Payments"] > li').filter({ hasText: t });
  ok('finance sees the receipt instead of adding one', await payRow('20,000.00').getByRole('button', { name: 'View receipt' }).waitFor({ timeout: 15000 }).then(async () => !(await page.getByRole('button', { name: 'Add receipt' }).first().isVisible()), () => false));
  await payRow('1,000.00').getByRole('button', { name: 'Confirm' }).click();
  ok('finance is warned about a payment without a receipt', await page.locator('[role="dialog"]').getByText('No receipt was added').waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Cancel', exact: true }).click();
  await payRow('20,000.00').getByRole('button', { name: 'Confirm' }).click();
  ok('the receipt is shown next to the payment', await page.locator('[role="dialog"] img[alt="slip.png"]').waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Confirm payment' }).click();
  ok('finance confirms the payment', await toastHas('confirmed'));
  await page.waitForTimeout(800);
  ok('outstanding now 33,000', await page.getByText('33,000.00').first().isVisible());
  ok('status tag shows Partially paid', await page.getByText('Partially paid').first().isVisible());
  await payRow('1,000.00').getByRole('button', { name: /More actions/ }).click();
  ok('finance can mark a payment failed or cancel it', (await menuItem('Mark as failed').isVisible()) && (await menuItem('Cancel (recorded by mistake)').isVisible()));
  await menuItem('Mark as failed').click();
  ok('rejecting needs a reason (button disabled while empty)', await page.locator('[role="dialog"]').getByRole('button', { name: 'Mark failed' }).isDisabled());
  await fillIn(modalItem('Reason'), 'Transfer bounced');
  await page.locator('[role="dialog"]').getByRole('button', { name: 'Mark failed' }).click();
  ok('finance marks the payment failed', await toastHas('marked failed'));
  ok('the failed payment shows its reason', await payRow('1,000.00').getByText('Transfer bounced').waitFor({ timeout: 15000 }).then(() => true, () => false));
  ok('finance sees Refund on the confirmed payment', await page.getByRole('button', { name: 'Refund' }).isVisible());
  ok('finance has no Edit / Change status on the sale', !(await page.getByRole('button', { name: /Change status/ }).isVisible()));
  await shot('06-sale-finance');

  // ── Support agent works the case
  await login('sup');
  await go(caseUrl);
  // Unassigned: statuses that need an owner are offered but disabled, with the reason.
  await page.getByRole('button', { name: /Change status/ }).click();
  ok('statuses needing an owner are disabled while unassigned', (await menuItem('In progress').getAttribute('aria-disabled')) === 'true' && (await menuItem('In progress').textContent()).includes('assign someone first'));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Take case' }).click();
  ok('support agent takes the case', await toastHas('You now own'));
  await page.waitForTimeout(600);
  await page.locator('textarea').last().fill('Checked fare rules: change fee 1,500 ETB.');
  await page.getByRole('button', { name: 'Add note' }).click();
  ok('internal note added', await toastHas('Internal note added'));
  await page.getByRole('tab', { name: 'Reply to customer' }).click();
  await page.locator('textarea').last().fill('We can move your return by two days for a 1,500 ETB change fee.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Send reply' }).click();
  ok('public reply sent after confirmation', await toastHas('Reply sent'));
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /Change status/ }).click();
  await menuItem('Resolved').click();
  const resolveBtn = page.locator('[role="dialog"]').getByRole('button', { name: 'Resolved', exact: true });
  ok('Resolve requires a resolution (button disabled while empty)', await resolveBtn.isDisabled());
  await page.locator('[role="dialog"] textarea').fill('Return moved by two days; fee explained.');
  await resolveBtn.click();
  ok('case resolved', await toastHas('Resolved'));
  await page.waitForTimeout(600);
  ok('resolution shown on the case', await page.getByText('Return moved by two days').first().isVisible());
  await shot('07-case-resolved');

  // ── Manager: lists, filters, assignment picker
  await login('mgr');
  await go(WEB + '/inquiries?q=' + TAG);
  await settle();
  if (WIDTH < 768) ok('inquiry list shows cards on phones', await page.locator('main ul[aria-label] li').first().isVisible());
  ok('manager sees the inquiry in the list (search by customer name)', await page.locator('main').getByText(`${TAG} Hanna Tesfaye`).locator('visible=true').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  await shot('08-inquiries-list');
  await go(WEB + '/sales');
  await settle();
  await settle();
  ok('sales list shows per-currency totals', await page.getByRole('group', { name: /sales in ETB/ }).first().waitFor({ timeout: 60000 }).then(() => true, () => false));
  await shot('09-sales-list');
  // Open cases are the default view; the resolved case shows under "Resolved & closed" and "All cases".
  await go(WEB + '/support?q=' + TAG);
  await settle();
  ok('open-cases view hides the resolved case', await page.getByText('No cases match these filters').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  await page.getByRole('combobox', { name: 'Open or finished' }).click();
  await page.locator('[role="listbox"] [role="option"]').filter({ hasText: 'Resolved & closed' }).click();
  await settle();
  ok('finished view shows it (and the address remembers the view)', (await page.locator('main').getByText('Change return date').locator('visible=true').first().waitFor({ timeout: 30000 }).then(() => true, () => false)) && page.url().includes('open=false'));
  await go(WEB + '/support?open=all&q=' + TAG);
  await settle();
  ok('support list (all cases) shows the resolved case', await page.locator('main').getByText('Change return date').locator('visible=true').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
  if (WIDTH < 768) ok('support list shows cards on phones', await page.locator('main ul[aria-label] li').first().isVisible());
  await shot('10-support-list');
  await go(inquiryUrl);
  ok('converted inquiry links to its sale', await page.getByText('Converted to sale').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await go(WEB + '/inquiries/new');
  await page.waitForTimeout(800);
  await item('Assign to').locator('button[role="combobox"]').click();
  await page.waitForTimeout(800);
  await page.locator('[cmdk-item]').first().waitFor({ timeout: 15000 }).catch(() => {});
  const opts = await page.locator('[cmdk-item]').allTextContents();
  ok('manager assign picker lists only sales agents and managers', opts.length > 0 && opts.every((t) => /Sales agent|Manager/.test(t)), `${opts.length} options`);
  await shot('11-manager-assign');
  await page.keyboard.press('Escape');

  // New direct sale with two flights
  await go(WEB + '/sales/new');
  await selectOpt(item('Customer'), `${TAG} Hanna`, TAG);
  const flight = (n) => page.locator(`fieldset[aria-label="Flight ${n}"]`);
  const fillFlight = async (n, no, from, to, d, dep, arr) => {
    await fillIn(fieldIn(flight(n), 'Airline'), 'Ethiopian Airlines');
    await fillIn(fieldIn(flight(n), 'Flight no.'), no);
    await fillIn(fieldIn(flight(n), 'From'), from);
    await fillIn(fieldIn(flight(n), 'To'), to);
    await pickDate(fieldIn(flight(n), 'Departs (EAT)'), day(d) + ' ' + dep);
    await pickDate(fieldIn(flight(n), 'Arrives (EAT)'), day(d) + ' ' + arr);
  };
  await fillFlight(1, 'ET 302', 'ADD', 'NBO', 20, '08:00', '10:30');
  await page.getByRole('button', { name: 'Add flight' }).click();
  await fillFlight(2, 'ET 303', 'NBO', 'ADD', 27, '12:00', '14:30');
  await fillIn(item('Fares total'), 24000);
  ok('new sale previews the amount due', await page.getByText('24,000.00 ETB').first().isVisible());
  await shot('13-sale-new');
  await page.getByRole('button', { name: 'Create sale' }).click();
  ok('direct sale is created', await page.waitForURL(/\/sales\/[0-9a-f-]{36}$/, { timeout: 30000 }).then(() => true, () => false));
  await page.getByRole('tab', { name: /Flights/ }).click();
  ok('direct sale has both flights in order', (await page.locator('main ol[aria-label="Flights"] > li').allTextContents()).map((t) => t.match(/ET 30\d/)?.[0]).join(',') === 'ET 302,ET 303');

  // ── A sales agent on an unassigned inquiry: told why they cannot work it yet, offered "Assign to me".
  // (Another agent's inquiry is not visible to them at all: the API answers 403.)
  await login('fresh');
  await go(WEB + '/inquiries/' + unassignedInquiry.id);
  ok('sales agent sees an unassigned inquiry is not theirs to work yet', await page.getByText(/unassigned\. Assign it to yourself/i).first().waitFor({ timeout: 15000 }).then(() => true, () => false), unassignedInquiry.reference ?? JSON.stringify(unassignedInquiry).slice(0, 120));
  ok('…gets no status menu or follow-up, only Assign to me', !(await page.getByRole('button', { name: /Change status/ }).isVisible()) && !(await page.getByRole('button', { name: 'Follow-up' }).isVisible()) && (await page.getByRole('button', { name: 'Assign to me' }).isVisible()));
  await go(WEB + '/inquiries/' + inquiryUrl.split('/').pop());
  ok("another agent's inquiry is not shown to them", await page.getByText('Inquiry not available').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot('12-agent-unassigned');

  // ── Admin: permanent delete of a customer without sales
  await login('admin');
  await go(newCustomerUrl);
  await settle();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete permanently' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
  ok('admin deletes a customer without sales after confirming', await page.waitForURL((u) => u.pathname === '/customers', { timeout: 30000 }).then(() => true, () => false));

  // ── Staff management (admin): create with a temporary password, forced change, deactivate, reset; manager read-only
  {
    await login('admin');
    await go(WEB + '/staff');
    ok('staff list loads for the administrator', await page.locator('main').getByText(users.agent.email).filter({ visible: true }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await shot('25-staff-list');
    await page.getByRole('button', { name: 'Add staff member' }).click();
    const newEmail = `${TAG}-new@test.local`;
    await item('Full name').locator('input').fill(`${TAG} New Hire`);
    await item('Email').locator('input').fill(newEmail);
    await selectOpt(item('Role'), 'Support agent');
    await item('Temporary password').locator('input').fill('Start#2026x');
    await shot('26-staff-new');
    await page.getByRole('button', { name: 'Create staff member' }).click();
    ok('admin creates a staff member', await page.waitForURL(/\/staff\/[0-9a-f-]{36}$/, { timeout: 30000 }).then(() => true, () => false));
    ok('new staff detail shows "must change password"', await page.locator('main').getByText('Must change password').filter({ visible: true }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await shot('27-staff-detail');
    const staffUrl = page.url();

    users.newhire = { email: newEmail };
    await ctx.clearCookies();
    await page.goto(WEB + '/login?tab=staff');
    await page.evaluate(() => localStorage.clear());
    await page.goto(WEB + '/login?tab=staff');
    await page.getByLabel(/email/i).fill(newEmail);
    await page.getByLabel(/^password$/i).fill('Start#2026x');
    await page.getByRole('button', { name: /sign in/i }).click();
    ok('the new user must change the temporary password on first login', await page.waitForURL(/\/change-password/, { timeout: 30000 }).then(() => true, () => false));

    await login('admin');
    await go(staffUrl.replace(WEB, ''));
    await page.getByRole('button', { name: 'Reset password' }).click();
    await modalItem('Temporary password').locator('input').fill('Reset#2026y');
    await page.locator('[role="dialog"]').getByRole('button', { name: 'Reset password' }).click();
    ok('admin resets a password', await toastHas('Password reset'));
    await page.getByRole('button', { name: 'Deactivate' }).click();
    await page.locator('[role="alertdialog"], [role="dialog"]').last().getByRole('button', { name: 'Deactivate' }).click();
    ok('admin deactivates the account', await page.locator('main').getByText('Inactive').filter({ visible: true }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await ctx.clearCookies();
    await page.goto(WEB + '/login?tab=staff');
    await page.getByLabel(/email/i).fill(newEmail);
    await page.getByLabel(/^password$/i).fill('Reset#2026y');
    await page.getByRole('button', { name: /sign in/i }).click();
    ok("a deactivated user's login is refused", await page.getByRole('alert').filter({ hasText: /invalid/i }).first().waitFor({ timeout: 15000 }).then(() => true, () => false));

    await login('mgr');
    await go(WEB + '/staff');
    ok('manager sees the staff list', await page.locator('main').getByText(users.agent.email).filter({ visible: true }).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    ok('manager cannot add staff', (await page.getByRole('button', { name: 'Add staff member' }).count()) === 0);
    await page.locator('main').getByRole('link', { name: `${TAG} agent` }).filter({ visible: true }).first().click();
    await settle();
    ok('manager sees staff details read-only', (await page.getByRole('button', { name: /^(Edit|Reset password|Deactivate)$/ }).count()) === 0 && (await page.locator('main').getByText(users.agent.email).filter({ visible: true }).first().isVisible()));

    await login('agent');
    ok('sales agent has no Staff menu item', (await page.getByRole('link', { name: 'Staff', exact: true }).count()) === 0);
    await go(WEB + '/staff');
    ok('sales agent opening /staff is told it is not allowed', await page.getByText(/not allowed|do not have access|restricted/i).filter({ visible: true }).first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  }

  // ── Destinations (admin): add with a lower-case IATA code, duplicate code error under the field, deactivate / reactivate
  {
    let iata = '';
    for (let i = 0; i < 40 && !iata; i++) {
      const c = 'Q' + String.fromCharCode(65 + Math.floor(Math.random() * 26)) + String.fromCharCode(65 + Math.floor(Math.random() * 26));
      const r = await api('GET', `/airports/search?iata=${c}&includeInactive=true`, adminToken);
      if (r.status === 200 && Array.isArray(r.body) ? r.body.length === 0 : (r.body?.data ?? []).length === 0) iata = c;
    }
    await login('admin');
    await go(WEB + '/destinations');
    await settle();
    await shot('28-destinations');
    const addDestination = async () => {
      await page.getByRole('button', { name: 'Add destination' }).click();
      await modalItem('Airport name').locator('input').fill(`${TAG} Test Airport`);
      await modalItem('IATA code').locator('input').fill(iata.toLowerCase());
      await modalItem('City').locator('input').fill('Testville');
      await modalItem('Country').locator('input').fill('Ethiopia');
      await page.locator('[role="dialog"]').getByRole('button', { name: 'Save destination' }).click();
    };
    await addDestination();
    ok('admin adds a destination', await toastHas('Destination added'));
    await page.getByLabel('Search destinations').fill(TAG);
    const row = page.locator('main').getByText(`${TAG} Test Airport`).filter({ visible: true }).first();
    ok('the lower-case IATA code was saved in capitals', await row.waitFor({ timeout: 30000 }).then(() => true, () => false) && (await page.locator('main').getByText(iata, { exact: true }).filter({ visible: true }).first().isVisible()));
    await addDestination();
    ok('a duplicate IATA code shows the API error under the field', await modalItem('IATA code').getByText(/already exists/i).waitFor({ timeout: 15000 }).then(() => true, () => false));
    await shot('29-destination-duplicate');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: `Deactivate ${TAG} Test Airport` }).click();
    await page.locator('[role="alertdialog"], [role="dialog"]').last().getByRole('button', { name: 'Deactivate' }).click();
    ok('admin deactivates the destination', await toastHas('Destination deactivated'));
    await page.getByRole('button', { name: `Activate ${TAG} Test Airport` }).click();
    ok('admin reactivates the destination', await toastHas('Destination activated'));

    await login('agent');
    await go(WEB + '/destinations');
    ok('a sales agent sees destinations read-only', (await page.locator('main').getByText('ADD', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 30000 }).then(() => true, () => false)) && (await page.getByRole('button', { name: 'Add destination' }).count()) === 0);
  }

  // ── Customer portal (own browser context) + staff inbox receiving it live
  {
    const cust = await (await browser.newContext({ viewport: { width: WIDTH, height: WIDTH < 800 ? 812 : 900 } })).newPage();
    cust.setDefaultTimeout(30000);
    cust.setDefaultNavigationTimeout(180000);
    const fitsCust = async (n) => {
      ok(`no sideways scroll @${WIDTH}px: ${n}`, await cust.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await cust.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'), null, { timeout: 3000 }).catch(() => {});
      await cust.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true, timeout: 90000 }).catch(() => {});
    };
    const custLabel = (l) => cust.getByLabel(new RegExp('^' + escapeRe(l) + '$'));

    await cust.goto(WEB + '/register/telegram/not-a-real-token-1234567');
    ok('registration link that is not valid says so, with the API message', await cust.getByText('This link is not valid').waitFor({ timeout: 30000 }).then(() => true, () => false));
    await fitsCust('20-register-invalid');

    const regToken = execFileSync('node', [path.join(HERE, 'seed-portal-token.cjs'), TAG], { cwd: path.resolve(HERE, '../../api'), encoding: 'utf8' }).trim();
    const custEmail = `${TAG}-portal@test.local`;
    await cust.goto(WEB + '/register/telegram/' + regToken);
    await custLabel('Full name').waitFor({ timeout: 30000 });
    ok('registration shows the Telegram account that will be linked', await cust.getByText(`@${TAG}_tg`).isVisible());
    await custLabel('Full name').fill(`${TAG} Portal Customer`);
    await custLabel('Email address').fill(custEmail);
    await custLabel('Phone number').fill('+2519' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'));
    await custLabel('Password').fill(PW);
    await custLabel('Confirm password').fill('Different#1');
    await cust.getByRole('button', { name: 'Create my account' }).click();
    ok('registration checks the two passwords match', await cust.getByText('Passwords do not match').isVisible());
    await custLabel('Confirm password').fill(PW);
    await fitsCust('21-register-form');
    await cust.getByRole('button', { name: 'Create my account' }).click();
    ok('registration succeeds', await cust.getByText('Registration successful').waitFor({ timeout: 30000 }).then(() => true, () => false));

    await cust.getByRole('link', { name: 'Go to my customer portal' }).click();
    await custLabel('Email address').fill(custEmail);
    await custLabel('Password').fill(PW);
    await cust.getByRole('button', { name: 'Sign in' }).click();
    ok('customer signs in to the portal', await cust.waitForURL(/\/portal\/dashboard/, { timeout: 30000 }).then(() => true, () => false));
    for (const p of ['inquiries', 'passengers', 'payments', 'support', 'notifications']) {
      await cust.goto(`${WEB}/portal/${p}`);
      ok(`portal page opens: ${p}`, await cust.locator('main h1').first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    }
    await cust.goto(WEB + '/portal/profile');
    ok('portal profile shows their details', await cust.getByText(custEmail).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await fitsCust('22-portal-profile');
    await cust.goto(WEB + '/portal/bookings');
    ok('portal trips: a new customer has none yet', await cust.getByText('You do not have any bookings in this section yet').waitFor({ timeout: 30000 }).then(() => true, () => false));
    await cust.goto(WEB + '/portal/messages');
    await cust.getByRole('button', { name: 'New conversation' }).first().click();
    await cust.locator('[role="dialog"] textarea').fill(`Hello from ${TAG}, can I change my seat?`);
    await cust.getByRole('button', { name: 'Start conversation' }).click();
    ok('customer starts a conversation', await cust.waitForURL(/\/portal\/messages\/[0-9a-f-]{36}$/, { timeout: 30000 }).then(() => true, () => false));
    ok('their message shows in the thread', await cust.getByText(`Hello from ${TAG}`).last().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await fitsCust('23-portal-messages');

    // Staff: the conversation is in the inbox; a new customer message arrives live (no reload).
    await login('agent');
    await go(WEB + '/inbox');
    await settle();
    await page.getByLabel('Search conversations').fill(TAG);
    const item = page.locator('main ul[aria-label="Conversation list"] li').filter({ hasText: `${TAG} Portal Customer` }).first();
    ok('staff inbox lists the conversation the portal customer started', await item.waitFor({ timeout: 30000 }).then(() => true, () => false));
    await item.locator('button').click();
    await page.getByText(`Hello from ${TAG}`).last().waitFor({ timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1500); // let the live stream connect
    await cust.getByLabel('Your message').fill(`Second message ${TAG}`);
    await cust.getByRole('button', { name: 'Send', exact: true }).click();
    ok('staff inbox receives the new message live, without reloading', await page.getByText(`Second message ${TAG}`).last().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await page.getByLabel('Reply to the customer').fill(`Yes, done. ${TAG}`);
    await page.getByRole('button', { name: 'Send reply' }).click();
    ok("the customer sees the agent's reply live", await cust.getByText(`Yes, done. ${TAG}`).last().waitFor({ timeout: 30000 }).then(() => true, () => false));
    await shot('24-inbox-live');
    await cust.context().close();
  }

  await browser.close();
  console.log(`\nSUMMARY ${results.filter((r) => r.ok).length}/${results.length} passed`);
  console.log(`Problems seen (${problems.length}):\n` + [...new Set(problems)].join('\n'));
}
main().then(() => { if (results.some((r) => !r.ok)) process.exitCode = 1; }).catch(async (e) => {
  if (PAGE) await PAGE.screenshot({ path: path.join(OUT, 'zz-failure.png'), fullPage: true }).catch(() => {}); console.error('ERROR', e.message.split('\n').slice(0, 6).join('\n')); console.log([...new Set(problems)].join('\n')); process.exit(1); });
