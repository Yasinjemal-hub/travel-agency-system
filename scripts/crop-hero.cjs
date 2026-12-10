const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const CHROME_PATH = fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const page = await browser.newPage();
  
  // Use the exact uploaded image media_1795814645897_4d071ccb.jpg
  const imgPath = path.resolve(__dirname, '../apps/web/src/assets/images/yasin-travel-login-exact.jpg');
  const imgBase64 = fs.readFileSync(imgPath).toString('base64');

  // Crop the left hero section including the curved wave boundary (0 to 480 px of 785 total)
  await page.setContent(`
    <!DOCTYPE html>
    <html>
      <body style="margin:0;padding:0;background:transparent;">
        <canvas id="c" width="480" height="444"></canvas>
        <script>
          const img = new Image();
          img.onload = () => {
            const ctx = document.getElementById('c').getContext('2d');
            ctx.drawImage(img, 0, 0, 480, 444, 0, 0, 480, 444);
            window.__done = true;
          };
          img.src = 'data:image/jpeg;base64,${imgBase64}';
        </script>
      </body>
    </html>
  `);

  await page.waitForFunction(() => window.__done === true);
  const canvas = await page.$('#c');
  const outPath = path.resolve(__dirname, '../apps/web/src/assets/images/yasin-hero-cropped.png');
  await canvas.screenshot({ path: outPath });
  console.log('✅ Cropped high-fidelity hero saved to:', outPath);
  await browser.close();
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
