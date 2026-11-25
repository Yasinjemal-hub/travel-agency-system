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
  const cust = await api('POST', '/customers', admin, { fullName: `${TAG} Hanna Tesfaye`, phone: '+2519' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), nationality: 'ET' });
  return { users, customer: cust.body };
}

let PAGE;
async function main() {
  const { users, customer } = await seed();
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
  // Wait until nothing on the page is loading: antd spinners now, aria-busy regions after the migration.
  const settle = () =>
    page.waitForFunction(() => !document.querySelector('.ant-spin-spinning, [aria-busy="true"]') && !/Loading…/.test(document.body.innerText.slice(0, 400)), null, { timeout: 60000 }).catch(() => {});
  const shot = async (n) => {
    await settle();
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    ok(`no sideways scroll @${WIDTH}px: ${n}`, fits);
    await page.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true });
  };
  const item = (label) => page.locator('.ant-form-item').filter({ has: page.locator(`label:text-is("${label}")`) }).first();
  const modalItem = (label) => page.locator('.ant-modal-content .ant-form-item').filter({ has: page.locator(`label:text-is("${label}")`) }).first();
  const fillIn = async (scope, text) => { const i = scope.locator('input, textarea').first(); await i.click(); await i.fill(String(text)); };
  const pickDate = async (scope, text) => {
    const i = scope.locator('input').first();
    await i.click(); await i.fill(text);
    const dd = page.locator('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)').last();
    const okBtn = dd.locator('.ant-picker-ok button');
    // Date + time: confirm with OK like a user. Date only: click the (typed) selected day. Never Enter (submits the form)
    // and never Escape (closes a surrounding dialog).
    if (/\d{2}:\d{2}$/.test(text)) await okBtn.click();
    else await dd.locator('td.ant-picker-cell-selected').first().click();
    await dd.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  };
  const selectOpt = async (scope, optionText, typed) => {
    await scope.locator('.ant-select-selector').click();
    if (typed) await page.keyboard.type(typed, { delay: 30 });
    const opt = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').filter({ hasText: optionText }).first();
    await opt.waitFor({ timeout: 10000 });
    await opt.click();
  };
  const toastHas = async (text) => page.locator('.ant-message-notice', { hasText: text }).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
  const login = async (who) => {
    await ctx.clearCookies();
    await page.goto(WEB + '/login');
    await page.evaluate(() => localStorage.clear());
    await page.goto(WEB + '/login');
    await page.getByLabel(/email/i).fill(users[who].email);
    await page.getByLabel(/^password$/i).fill(PW);
    await page.getByRole('button', { name: /sign in|log in/i }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
  };
  const day = (n) => { const d = new Date(Date.now() + n * 864e5); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

  // ── Login page
  await page.goto(WEB + '/login');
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
  await page.goto(WEB + '/profile');
  await settle();
  ok('profile shows name, email and role', (await page.getByText(users.agent.email).first().waitFor({ timeout: 30000 }).then(() => true, () => false)) && (await page.getByText('Sales agent').first().isVisible()));
  await shot('00-profile');

  // forced password change for a user still on the temporary password
  await ctx.clearCookies();
  await page.goto(WEB + '/login');
  await page.evaluate(() => localStorage.clear());
  await page.goto(WEB + '/login');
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
  await page.goto(WEB + '/customers');
  await settle();
  await shot('00-customers-list');
  await page.goto(WEB + '/customers/' + customer.id);
  await settle();
  await shot('00-customer-detail');
  await page.goto(WEB + '/inbox');
  await settle();
  await shot('00-inbox');
  await page.goto(WEB + '/customers');
  // On narrow screens the main menu is a drawer behind the "Open menu" button.
  const openMenu = async () => {
    const menuButton = page.getByRole('button', { name: 'Open menu' });
    if (await menuButton.isVisible().catch(() => false)) await menuButton.click();
  };
  await page.getByRole('heading').first().waitFor();
  await openMenu();
  const nav = page.getByRole('navigation', { name: 'Main' }).last();
  await nav.getByRole('link', { name: 'Inquiries' }).waitFor();
  for (const n of ['Inquiries', 'Sales', 'Support cases']) ok(`nav shows ${n}`, await nav.getByRole('link', { name: n }).isVisible());
  await nav.getByRole('link', { name: 'Inquiries' }).click();
  await page.getByRole('button', { name: 'New inquiry' }).click();
  await selectOpt(item('Customer'), TAG, TAG);
  await fillIn(item('From'), 'ADD');
  await fillIn(item('To'), 'DXB');
  await pickDate(item('Departure date'), day(30));
  await pickDate(item('Return date'), day(40));
  await fillIn(item('Children'), 1);
  await fillIn(item('Notes'), 'Prefers morning flights');
  await page.getByRole('button', { name: 'Record inquiry' }).click();
  await page.waitForURL(/\/inquiries\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const inquiryUrl = page.url();
  ok('agent records an inquiry and lands on its page', /INQ-/.test(await page.locator('.page-title').textContent()), await page.locator('.page-title').textContent());
  ok('new inquiry is assigned to the agent (status Assigned)', await page.locator('.ant-descriptions').getByText('Assigned', { exact: true }).isVisible());
  await shot('01-inquiry-new');

  await page.getByRole('button', { name: /Change status/ }).click();
  await page.locator('.ant-dropdown-menu-item').filter({ hasText: 'In progress' }).click();
  await page.waitForTimeout(800);
  ok('status → In progress', await page.locator('.ant-descriptions').getByText('In progress', { exact: true }).isVisible());
  await page.getByRole('button', { name: 'Add price option' }).click();
  await fillIn(modalItem('Airline'), 'Ethiopian Airlines');
  await fillIn(modalItem('Flight numbers'), 'ET 600, ET 601');
  await pickDate(modalItem('Departs (EAT)'), day(30) + ' 08:00');
  await pickDate(modalItem('Arrives (EAT)'), day(30) + ' 13:00');
  await fillIn(modalItem('Adult fare (×1)'), 30000);
  await fillIn(modalItem('Child fare (×1)'), 22500);
  await fillIn(modalItem('Baggage'), '2 x 23 kg');
  const est = await page.locator('.ant-modal-content').getByText(/52,500\.00 ETB/).isVisible();
  ok('option form previews the total (30,000 + 22,500)', est);
  await page.getByRole('button', { name: 'Add option' }).click();
  ok('option added', await toastHas('Price option added'));
  await page.waitForTimeout(800);
  ok('status became Price confirmed automatically', await page.locator('.ant-descriptions').getByText('Price confirmed').isVisible());
  const convertBtn = page.getByRole('button', { name: 'Convert to sale' }).first();
  ok('Convert is disabled until the options are sent', await convertBtn.isDisabled());
  await shot('02-inquiry-option');

  await page.getByRole('button', { name: 'Send options to customer' }).click();
  await page.locator('.ant-modal-content pre').waitFor({ timeout: 10000 });
  ok('preview shows the message text', ((await page.locator('.ant-modal-content pre').textContent()) ?? '').includes('Ethiopian'));
  ok('no Telegram: warning shown and Telegram send disabled', (await page.locator('.ant-modal-content .ant-alert-warning').isVisible()) && (await page.getByRole('button', { name: 'Send on Telegram' }).isDisabled()));
  await shot('03-send-options');
  await page.getByRole('button', { name: 'I sent them another way' }).click();
  ok('marked as sent (Response sent)', await toastHas('Marked as sent'));
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Convert to sale' }).first().click();
  await fillIn(modalItem(`Service fee (ETB)`), 500);
  await pickDate(modalItem('Payment due'), day(5));
  await page.getByRole('button', { name: 'Create sale' }).click();
  await page.waitForURL(/\/sales\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const saleUrl = page.url();
  ok('conversion opens the new sale', /SAL-/.test(await page.locator('.page-title').textContent()));
  ok('sale amount due = 52,500 + 500 fee', await page.getByText('53,000.00 ETB').first().isVisible());
  await page.getByRole('tab', { name: /Flights/ }).click();
  ok('flights copied from the option', await page.getByText('ET 600').first().isVisible());
  await page.getByRole('tab', { name: /Passengers/ }).click();
  await page.getByRole('button', { name: 'Add passenger' }).click();
  await fillIn(modalItem('First name'), 'Liya');
  await fillIn(modalItem('Last name'), 'Tesfaye');
  await selectOpt(modalItem('Type'), 'Child');
  await pickDate(modalItem('Date of birth'), '12/03/2018');
  await page.locator('.ant-modal-footer').getByRole('button', { name: 'Save' }).click();
  ok('passenger added', await toastHas('Passenger added'));
  await page.getByRole('tab', { name: /Payments/ }).click();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await fillIn(modalItem('Amount (ETB)'), 20000);
  await fillIn(modalItem('Channel'), 'Telebirr');
  await fillIn(modalItem('Transaction reference'), 'TX-' + TAG.toUpperCase());
  await page.locator('.ant-modal-footer').getByRole('button', { name: 'Record payment' }).click();
  ok('agent records a payment (awaiting confirmation)', await toastHas('Payment recorded'));
  await page.waitForTimeout(800);
  ok('agent sees no Confirm button', !(await page.getByRole('button', { name: 'Confirm' }).isVisible()));
  ok('balance shows 20,000 awaiting confirmation', await page.getByText('20,000.00').first().isVisible());
  await shot('04-sale-agent');

  // Agent opens a support case for the sale
  await page.goto(WEB + '/support/new');
  await selectOpt(item('Customer'), TAG, TAG);
  await page.waitForTimeout(800);
  await selectOpt(item('Related booking'), 'SAL-');
  await fillIn(item('Subject'), 'Change return date');
  await fillIn(item('What happened'), 'Customer wants to return two days later.');
  await selectOpt(item('Priority'), 'High');
  await page.getByRole('button', { name: 'Open case' }).click();
  await page.waitForURL(/\/support\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const caseUrl = page.url();
  ok('agent opens a support case', /SUP-/.test(await page.locator('.page-title').textContent()));
  ok('sales agent sees the case read-only', await page.getByText('You can follow this case').isVisible());
  await shot('05-case-agent');

  // ── Finance confirms the payment
  await login('fin');
  await page.goto(saleUrl);
  await page.getByRole('button', { name: 'Confirm' }).click();
  ok('finance confirms the payment', await toastHas('confirmed'));
  await page.waitForTimeout(800);
  ok('outstanding now 33,000', await page.getByText('33,000.00').first().isVisible());
  ok('status tag shows Partially paid', await page.getByText('Partially paid').isVisible());
  ok('finance sees Refund on the confirmed payment', await page.getByRole('button', { name: 'Refund' }).isVisible());
  ok('finance has no Edit / Change status on the sale', !(await page.getByRole('button', { name: /Change status/ }).isVisible()));
  await shot('06-sale-finance');

  // ── Support agent works the case
  await login('sup');
  await page.goto(caseUrl);
  await page.getByRole('button', { name: 'Take case' }).click();
  ok('support agent takes the case', await toastHas('You now own'));
  await page.waitForTimeout(600);
  await page.locator('textarea').last().fill('Checked fare rules: change fee 1,500 ETB.');
  await page.getByRole('button', { name: 'Add note' }).click();
  ok('internal note added', await toastHas('Internal note added'));
  await page.getByText('Reply to customer').first().click();
  await page.locator('textarea').last().fill('We can move your return by two days for a 1,500 ETB change fee.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Send reply' }).click();
  ok('public reply sent after confirmation', await toastHas('Reply sent'));
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: /Change status/ }).click();
  await page.locator('.ant-dropdown-menu-item').filter({ hasText: 'Resolved' }).click();
  ok('Resolve requires a resolution (button disabled while empty)', await page.locator('.ant-modal-footer button.ant-btn-primary').isDisabled());
  await page.locator('.ant-modal-content textarea').fill('Return moved by two days; fee explained.');
  await page.locator('.ant-modal-footer button.ant-btn-primary').click();
  ok('case resolved', await toastHas('Resolved'));
  await page.waitForTimeout(600);
  ok('resolution shown on the case', await page.getByText('Return moved by two days').first().isVisible());
  await shot('07-case-resolved');

  // ── Manager: lists, filters, assignment picker
  await login('mgr');
  await page.goto(WEB + '/inquiries?q=' + TAG);
  await settle();
  ok('manager sees the inquiry in the list (search by customer name)', await page.getByText(`${TAG} Hanna Tesfaye`).first().isVisible());
  await shot('08-inquiries-list');
  await page.goto(WEB + '/sales');
  await settle();
  await settle();
  ok('sales list shows per-currency totals', await page.locator('.stat-card').first().waitFor({ timeout: 60000 }).then(() => true, () => false));
  await shot('09-sales-list');
  await page.goto(WEB + '/support?open=all&q=' + TAG);
  await settle();
  ok('support list (all cases) shows the resolved case', await page.getByText('Change return date').isVisible());
  await shot('10-support-list');
  await page.goto(inquiryUrl);
  ok('converted inquiry links to its sale', await page.getByText('Converted to sale').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.goto(WEB + '/inquiries/new');
  await page.waitForTimeout(800);
  await item('Assign to').locator('.ant-select-selector').click();
  await page.waitForTimeout(800);
  const opts = await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').allTextContents();
  ok('manager assign picker lists only sales agents and managers', opts.length > 0 && opts.every((t) => /Sales agent|Manager/.test(t)), `${opts.length} options`);
  await shot('11-manager-assign');

  await browser.close();
  console.log(`\nSUMMARY ${results.filter((r) => r.ok).length}/${results.length} passed`);
  console.log(`Problems seen (${problems.length}):\n` + [...new Set(problems)].join('\n'));
}
main().then(() => { if (results.some((r) => !r.ok)) process.exitCode = 1; }).catch(async (e) => {
  if (PAGE) await PAGE.screenshot({ path: path.join(OUT, 'zz-failure.png'), fullPage: true }).catch(() => {}); console.error('ERROR', e.message.split('\n').slice(0, 6).join('\n')); console.log([...new Set(problems)].join('\n')); process.exit(1); });
