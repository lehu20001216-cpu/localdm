import { createRequire } from 'node:module';
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const browser = await chromium.launch({ executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
await page.goto('http://localhost:8095/?parity=t7s4&settled=1&theme=dark', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
await page.waitForTimeout(4000);
const out = await page.evaluate(() => {
  const cap = [...document.querySelectorAll('div,span')].find((el) => el.children.length === 0 && (el.textContent || '').trim().startsWith('全剧 ·'));
  const rows = [];
  let cur = cap;
  for (let i = 0; i < 8 && cur; i++) {
    const r = cur.getBoundingClientRect();
    const cs = getComputedStyle(cur);
    rows.push(`${cur.tagName} [${[r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',')}] pad=${cs.paddingTop}/${cs.paddingBottom} mar=${cs.marginTop}/${cs.marginBottom} gap=${cs.gap} overflow=${cs.overflowY} transform=${cs.transform} mask=${cs.maskImage?.slice(0, 40)}`);
    cur = cur.parentElement;
  }
  return rows;
});
for (const r of out) console.log(r);
await browser.close();
