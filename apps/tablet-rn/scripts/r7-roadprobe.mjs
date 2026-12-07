import { createRequire } from 'node:module';
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const theme = process.argv[2] === 'day' ? 'light' : 'dark';
const browser = await chromium.launch({ executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
await page.goto(`http://localhost:8095/?parity=t7s4&settled=1&theme=${theme}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
await page.waitForTimeout(4000);
const out = await page.evaluate(() => {
  const texts = [...document.querySelectorAll('div,span')].filter((el) => el.children.length === 0 && /^(开场说明|读第一幕|第一轮搜证|集中讨论|第二轮搜证)$/.test((el.textContent || '').trim()));
  return texts.map((el) => {
    let row = el;
    for (let i = 0; i < 6; i++) {
      const r = row.getBoundingClientRect();
      if (r.height >= 40) break;
      row = row.parentElement;
    }
    const r = row.getBoundingClientRect();
    const cs = getComputedStyle(row);
    return { t: (el.textContent || '').trim(), row: [Math.round(r.x), Math.round(r.y * 10) / 10, Math.round(r.width), Math.round(r.height * 10) / 10], pad: [cs.paddingTop, cs.paddingBottom, cs.paddingLeft, cs.paddingRight].join('/'), radius: cs.borderRadius, border: cs.borderTopWidth };
  });
});
for (const r of out) console.log(r.t, JSON.stringify(r.row), 'pad=' + r.pad, 'radius=' + r.radius, 'bw=' + r.border);
// 滚动容器与 cap
const extra = await page.evaluate(() => {
  const cap = [...document.querySelectorAll('div,span')].find((el) => el.children.length === 0 && (el.textContent || '').includes('环') && (el.textContent || '').trim().startsWith('全剧'));
  const c = cap?.getBoundingClientRect();
  const scroller = cap?.closest('div[style*="overflow"]');
  const s = scroller?.getBoundingClientRect();
  return { cap: c ? [c.x, c.y, c.width, c.height] : null, scroll: s ? [s.x, s.y, s.width, s.height] : null, scrollTop: scroller?.scrollTop ?? null };
});
console.log('cap', JSON.stringify(extra.cap), 'view', JSON.stringify(extra.scroll), 'scrollTop', extra.scrollTop);
await browser.close();
