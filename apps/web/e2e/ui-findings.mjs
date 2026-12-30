/*
 * Browser checks for the UI findings of 30 Dec 2026: Financial Analytics (currencies, payment methods, 320 px), the header
 * search and account menu, the airport picker offline, the sign-in labels, and focus after closing the mobile menu.
 * Same isolated stack and variables as walkthrough.mjs (see README.md); it creates data, so never run it on a live site.
 */
import { chromium } from 'playwright-core';

const WEB = process.env.E2E_WEB ?? 'http://localhost:5174';
const API = process.env.E2E_API ?? 'http://localhost:3100/api/v1';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@travelagency.et';
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;
const { hostname, port } = new URL(API);
if (!['localhost', '127.0.0.1'].includes(hostname) || port === '3000') {
  console.error('Refusing to run: E2E_API must be an isolated local API, not port 3000.');
  process.exit(2);
}

let failed = 0;
const ok = (name, cond, detail = '') => {
  if (!cond) failed++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` (${detail})`}`);
};
/** One finding: a crash or timeout inside it is a failure of that finding only. */
const group = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    ok(name, false, String(e.message).split('\n')[0]);
  }
};
const seen = (loc, timeout = 8000) => loc.first().waitFor({ timeout }).then(() => true, () => false);

async function call(method, path, token, body) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}

// ── data: one ETB and one USD sale with confirmed payments, one inquiry ──
const TAG = 'ui' + Date.now().toString(36);
const iso = (days) => new Date(Date.now() + days * 864e5).toISOString();
const token = (await call('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD })).accessToken;
const customer = await call('POST', '/customers', token, { fullName: `${TAG} Hanna Tesfaye`, phone: '+2519' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') });
const agent = await call('POST', '/users', token, { name: `${TAG} Agent`, email: `${TAG}@test.local`, temporaryPassword: 'Temp#Pass123', role: 'SALES_AGENT' });
const pay = async (currency, subtotal, method) => {
  const sale = await call('POST', '/sales', token, { customerId: customer.id, salesAgentId: agent.id, currency, subtotal, segments: [{ airline: 'Ethiopian Airlines', flightNo: 'ET600', origin: 'ADD', destination: 'DXB', departAt: iso(30), arriveAt: iso(30.2), travelClass: 'Economy' }] });
  const res = await call('POST', `/sales/${sale.id}/payments`, token, { amount: subtotal, method, transactionReference: `${TAG}${currency}${method}` });
  const p = res.payment ?? res;
  if (p.status === 'PENDING') await call('PATCH', `/payments/${p.id}/status`, token, { status: 'CONFIRMED' });
  return sale;
};
await pay('ETB', 30000, 'BANK_TRANSFER');
await pay('ETB', 12000, 'MOBILE_MONEY');
await pay('USD', 700, 'CARD');
const inquiry = await call('POST', '/inquiries', token, { customerId: customer.id, tripType: 'ONE_WAY', origin: 'ADD', destination: 'DXB', travelDate: iso(30).slice(0, 10), adults: 1, channel: 'phone' });
const gross = (await call('GET', '/analytics/financials', token)).ETB.grossCollectedAmount;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = async (options) => {
  const ctx = await browser.newContext(options);
  ctx.setDefaultTimeout(10_000);
  ctx.setDefaultNavigationTimeout(60_000);
  return ctx;
};
const signIn = async (options) => {
  const page = await (await context(options)).newPage();
  page.on('pageerror', (e) => ok('no page error', false, e.message));
  await page.goto(`${WEB}/login?tab=staff`);
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
  return page;
};
/** WCAG contrast of the placeholder against the field. The canvas turns any CSS colour (oklch too) into RGB. */
const placeholderContrast = (loc) =>
  loc.evaluate((el) => {
    const c = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const lum = (css) => {
      c.fillStyle = '#fff';
      c.fillRect(0, 0, 1, 1);
      c.fillStyle = css;
      c.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [lum(getComputedStyle(el, '::placeholder').color), lum(getComputedStyle(el).backgroundColor)].sort((x, y) => y - x);
    return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
  });

async function signInForm() {
  for (const width of [1366, 390]) {
    await group(`sign-in ${width}px`, async () => {
      const page = await (await context({ viewport: { width, height: 844 } })).newPage();
      await page.goto(`${WEB}/login?tab=staff`);
      for (const [type, label] of [['email', 'Email address'], ['password', 'Password']]) {
        const input = page.locator(`input[type="${type}"]`);
        await input.waitFor();
        const ratio = await placeholderContrast(input);
        ok(`sign-in ${width}px: ${type} placeholder contrast is at least 4.5`, ratio >= 4.5, ratio);
        await input.fill('someone@example.com');
        ok(`sign-in ${width}px: ${type} label stays visible with text in the field`, await page.locator('form label').filter({ hasText: label }).isVisible());
        ok(`sign-in ${width}px: ${type} field is found by its label`, (await page.getByRole('textbox', { name: label }).or(page.getByLabel(label, { exact: true })).count()) > 0);
      }
      await page.context().close();
    });
  }
}

async function desktop() {
  const page = await signIn({ viewport: { width: 1440, height: 900 } });

  await group('financial analytics', async () => {
    await page.goto(`${WEB}/analytics/financial`);
    const usd = page.getByRole('tab', { name: /^USD\s*[1-9]/ }); // with its sales count: the list shown while loading has zeros
    ok('financial: USD is offered next to ETB', (await seen(usd)) && (await page.getByRole('tab', { name: /^ETB/ }).isVisible()));
    const methods = page.locator('[data-slot="card"]').filter({ hasText: 'Payment Method Distribution' });
    ok('financial: ETB payment methods are drawn', (await seen(methods.getByText('Bank transfer'))) && (await methods.getByText('Mobile money').isVisible()));
    const total = await methods.innerText().then((t) => [...t.replace(/Net:.*/g, '').matchAll(/ETB\s?([\d,]+\.\d\d)|([\d,]+\.\d\d)\s?ETB/g)].map((m) => Number((m[1] ?? m[2]).replace(/,/g, ''))));
    ok('financial: the methods add up to the collected total', Math.abs(total.reduce((a, b) => a + b, 0) - Number(gross)) < 0.01, `${total.join(' + ')} = ${gross}`);
    await usd.click();
    ok('financial: USD shows its own figures', await seen(page.getByText('Total Sales Value (USD)')));
    ok('financial: USD payment method is drawn', await seen(methods.getByText('Card', { exact: true })));
    ok('financial: ETB is still offered after choosing USD', await page.getByRole('tab', { name: /^ETB/ }).isVisible());
  });

  await group('account menu', async () => {
    await page.goto(`${WEB}/customers`);
    const trigger = page.getByRole('button', { name: /account menu/i });
    const bell = page.getByRole('button', { name: /notifications/i }).first();
    await bell.focus();
    await page.keyboard.press('Tab');
    ok('account menu: Tab reaches it', await trigger.evaluate((e) => e === document.activeElement));
    for (const key of ['Enter', 'Space', 'ArrowDown']) {
      await trigger.focus();
      await page.keyboard.press(key);
      ok(`account menu: ${key} opens it`, await seen(page.getByRole('menuitem', { name: 'My profile' }), 3000));
      await page.keyboard.press('Escape');
      await page.getByRole('menuitem', { name: 'My profile' }).waitFor({ state: 'hidden' });
      ok(`account menu: Escape after ${key} returns to it`, await trigger.evaluate((e) => e === document.activeElement));
    }
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'My profile' }).waitFor();
    await page.keyboard.press('Enter');
    ok('account menu: a choice opens its page', await page.waitForURL('**/profile').then(() => true, () => false));
    // the closing menu gives the focus back to its button; typing elsewhere before that would lose it
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Account menu'));
  });

  await group('header search', async () => {
    const box = page.locator('header').getByPlaceholder(/^Search/);
    await box.fill(inquiry.reference);
    ok('search: finds the inquiry by its reference', await seen(page.getByRole('option').filter({ hasText: inquiry.reference }).filter({ hasText: customer.fullName })));
    await page.keyboard.press('Enter');
    ok('search: Enter opens it', await page.waitForURL(`**/inquiries/${inquiry.id}`, { timeout: 5000 }).then(() => true, () => false), page.url());
    await box.fill(TAG);
    ok('search: finds the customer by name', await seen(page.getByRole('option').filter({ hasText: customer.phone })));
    await page.keyboard.press('Escape');
    ok('search: Escape closes the results', (await page.getByRole('option').count()) === 0);
    // no waiting for results: Enter must still do something
    await box.fill('INQ-');
    await page.keyboard.press('Enter');
    ok('search: Enter straight after typing opens the filtered list', await page.waitForURL((u) => u.pathname === '/inquiries' && u.searchParams.get('q') === 'INQ-', { timeout: 5000 }).then(() => true, () => false), page.url());
    await box.fill('zzqq-nothing');
    ok('search: says when nothing matches', await seen(page.getByText(/No matches/)));
    await page.context().setOffline(true);
    await box.fill('offline-term');
    ok('search: says when offline', await seen(page.locator('header').getByText(/offline/i)));
    await page.context().setOffline(false);
  });
  await page.context().close();
}

async function airport() {
  const page = await signIn({ viewport: { width: 1440, height: 900 } });
  const pages = [['inquiry form', '/inquiries/new'], ['website form', '/request']];
  for (const [name, path] of pages) {
    await group(`airport ${name}`, async () => {
      await page.goto(WEB + path);
      await page.getByRole('combobox').filter({ hasText: /airport|ADD|city/i }).first().click();
      const input = page.getByPlaceholder('Type to search…');
      await input.waitFor();
      await page.waitForTimeout(800);
      await page.context().setOffline(true);
      await input.fill('NBO');
      ok(`airport, ${name}: says offline`, await seen(page.locator('[cmdk-empty]').filter({ hasText: /offline/i }), 4000));
      ok(`airport, ${name}: does not claim the airport is missing`, (await page.getByText('No airport found').count()) === 0);
      await page.context().setOffline(false);
      ok(`airport, ${name}: finds it when back online`, await seen(page.getByRole('option').filter({ hasText: 'Nairobi' })));
      // online, but the server does not answer
      await page.route('**/airports**', (r) => r.abort());
      await input.fill('DXB');
      ok(`airport, ${name}: a failed lookup is reported as one`, await seen(page.locator('[cmdk-empty]').filter({ hasText: /could not/i }), 12_000));
      await page.unroute('**/airports**');
      await input.fill('Atlantis');
      ok(`airport, ${name}: still says when an airport does not exist`, await seen(page.getByText('No airport found')));
    });
  }
  await page.context().close();
}

async function mobile() {
  const page = await signIn({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  for (const path of ['/support/new', '/sales/new', '/support']) {
    await group(`mobile menu ${path}`, async () => {
      await page.goto(WEB + path);
      const open = page.getByRole('button', { name: 'Open menu' });
      await open.focus();
      await page.keyboard.press('Enter');
      await page.getByRole('dialog').waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      ok(`mobile menu, ${path}: Escape returns focus to Open menu`, await open.evaluate((e) => e === document.activeElement), await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName));
    });
  }
  await page.context().close();
}

async function narrow() {
  const page = await signIn({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  const widest = () =>
    page.evaluate(() => Math.max(document.documentElement.scrollWidth, window.innerWidth, ...[...document.querySelectorAll('main button, main [role=tab], main [role=combobox]')].filter((e) => !e.closest('.overflow-x-auto')).map((e) => Math.ceil(e.getBoundingClientRect().right))));
  await group('320px', async () => {
    await page.goto(`${WEB}/analytics/financial`);
    await page.getByText('Total Sales Value').waitFor();
    await page.getByRole('tab').first().waitFor();
    ok('320px financial: All Time fits', (await widest()) <= 320, await widest());
    await page.getByRole('combobox').filter({ hasText: 'All Time' }).click();
    await page.getByRole('option', { name: 'Last 30 Days' }).click();
    await page.waitForTimeout(500);
    ok('320px financial: Last 30 Days fits', (await widest()) <= 320, await widest());
    await page.locator('header').getByPlaceholder(/^Search/).fill(inquiry.reference);
    const result = page.getByRole('option').filter({ hasText: inquiry.reference }).first();
    await seen(result);
    const b = await result.boundingBox();
    ok('320px search results fit', !!b && b.x >= 0 && b.x + b.width <= 320, b ? `${Math.round(b.x)}-${Math.round(b.x + b.width)}` : 'no results');
  });
  await page.context().close();
}

try {
  await Promise.all([signInForm(), desktop(), airport(), mobile(), narrow()]);
} finally {
  await browser.close();
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll UI finding checks passed');
process.exit(failed ? 1 : 0);
