const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const CHROME_PATH = fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const OUT_DIR = path.resolve(__dirname, '../screenshots');
if (!fs.existsSync(OUT_DIR)) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
}

async function run() {
  console.log('🚀 Launching browser via:', CHROME_PATH);
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  });

  const viewports = [
    { width: 1366, height: 768, label: '1366x768' },
    { width: 1440, height: 900, label: '1440x900' },
  ];

  // 1. Capture Login Page at both resolutions
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();
    console.log(`📸 Capturing Login Page (${vp.label})...`);
    await page.goto('http://localhost:5173/login', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    const file = path.join(OUT_DIR, `login-${vp.label}.png`);
    await page.screenshot({ path: file });
    console.log(`   Saved: ${file}`);
    await context.close();
  }

  // 2. Capture Customer Portal at both resolutions
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();
    console.log(`📸 Logging into Customer Portal (${vp.label})...`);
    await page.goto('http://localhost:5173/login?tab=customer', { waitUntil: 'networkidle' });

    // Fill customer credentials
    await page.fill('input[type="email"]', 'john.doe@example.com');
    await page.fill('input[type="password"]', 'Password123!');
    await page.click('button[type="submit"]');

    // Wait for redirect to /portal/dashboard
    await page.waitForURL('**/portal/dashboard', { timeout: 15000 });
    await page.waitForTimeout(2000);

    const file = path.join(OUT_DIR, `customer-portal-${vp.label}.png`);
    await page.screenshot({ path: file });
    console.log(`   Saved: ${file}`);
    await context.close();
  }

  // 3. Capture Admin Dashboard at both resolutions
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();
    console.log(`📸 Logging into Admin Dashboard (${vp.label})...`);
    await page.goto('http://localhost:5173/login?tab=staff', { waitUntil: 'networkidle' });

    // Fill staff credentials
    await page.fill('input[type="email"]', 'admin@travelagency.et');
    await page.fill('input[type="password"]', 'Admin1234!');
    await page.click('button[type="submit"]');

    // Wait for navigation and ensure on /analytics
    await page.waitForTimeout(2000);
    if (!page.url().includes('/analytics')) {
      await page.goto('http://localhost:5173/analytics', { waitUntil: 'networkidle' });
    }
    await page.waitForTimeout(2000);

    const file = path.join(OUT_DIR, `admin-dashboard-${vp.label}.png`);
    await page.screenshot({ path: file });
    console.log(`   Saved: ${file}`);
    await context.close();
  }

  await browser.close();
  console.log('✅ All viewport screenshots captured successfully!');
}

run().catch((err) => {
  console.error('❌ Error capturing screenshots:', err);
  process.exit(1);
});
