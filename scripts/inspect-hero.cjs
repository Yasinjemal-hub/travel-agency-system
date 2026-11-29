const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');

const CHROME_PATH = fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

async function main() {
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const page = await browser.newPage();
  const imgPath = path.resolve(__dirname, '../apps/web/src/assets/images/yasin-travel-login-exact.jpg');
  const imgBase64 = fs.readFileSync(imgPath).toString('base64');

  await page.setContent(`
    <!DOCTYPE html>
    <html>
      <body style="margin:0;padding:0;">
        <img id="img" src="data:image/jpeg;base64,${imgBase64}">
        <canvas id="c"></canvas>
      </body>
    </html>
  `);

  const info = await page.evaluate(() => {
    const img = document.getElementById('img');
    const canvas = document.getElementById('c');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);

    // Let's find card bounds (x coordinate of card's left border)
    // The card is white (#FFFFFF), card border is light grey (#E2E8F0)
    // Let's sample horizontal scanline at y = 100, 200, 300
    const lines = [80, 150, 220, 300, 380].map(y => {
      const row = ctx.getImageData(0, y, img.naturalWidth, 1).data;
      let cardLeft = -1;
      let cardRight = -1;
      for (let x = 350; x < img.naturalWidth; x++) {
        const r = row[x * 4];
        const g = row[x * 4 + 1];
        const b = row[x * 4 + 2];
        if (r > 245 && g > 245 && b > 245) {
          if (cardLeft === -1) cardLeft = x;
          cardRight = x;
        }
      }
      return { y, cardLeft, cardRight };
    });

    return { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, lines };
  });

  console.log('Inspection:', JSON.stringify(info, null, 2));
  await browser.close();
}

main().catch(console.error);

