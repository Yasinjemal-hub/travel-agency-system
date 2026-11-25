/*
 * Compares two folders of screenshots page by page and reports the share of differing pixels.
 *   node e2e/compare.mjs <baselineDir> <currentDir> [--max 1]   (fails when any page differs by more than --max %)
 * Pixels are decoded in Chrome (canvas), so no image library is needed.
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseDir, curDir] = process.argv.slice(2);
const maxIdx = process.argv.indexOf('--max');
const MAX = maxIdx > -1 ? Number(process.argv[maxIdx + 1]) : 1;
if (!baseDir || !curDir) {
  console.error('usage: node e2e/compare.mjs <baselineDir> <currentDir> [--max 1]');
  process.exit(2);
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage();
let failed = 0;
for (const file of fs.readdirSync(baseDir).filter((f) => f.endsWith('.png')).sort()) {
  const cur = path.join(curDir, file);
  if (!fs.existsSync(cur)) { console.log(`MISSING  ${file}`); failed++; continue; }
  const a = 'data:image/png;base64,' + fs.readFileSync(path.join(baseDir, file)).toString('base64');
  const b = 'data:image/png;base64,' + fs.readFileSync(cur).toString('base64');
  const pct = await page.evaluate(async ([a, b]) => {
    const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
    const [ia, ib] = await Promise.all([load(a), load(b)]);
    const w = Math.max(ia.width, ib.width), h = Math.max(ia.height, ib.height);
    const px = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; };
    const da = px(ia), db = px(ib);
    let diff = 0;
    for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 30) diff++;
    return (diff / (w * h)) * 100;
  }, [a, b]);
  const bad = pct > MAX;
  if (bad) failed++;
  console.log(`${bad ? 'DIFF ' : 'SAME '} ${pct.toFixed(2).padStart(6)}%  ${file}`);
}
await browser.close();
process.exitCode = failed ? 1 : 0;
