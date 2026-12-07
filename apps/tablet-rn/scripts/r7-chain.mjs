// 定位 sheet 外框与祖先链：从已知 testid 向上打印每层 rect 与样式（padding/margin/height/lineHeight）。
// 用法：node scripts/r7-chain.mjs <scene> <testid> [night|day]
import { createRequire } from 'node:module';
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');

const scene = process.argv[2];
const testid = process.argv[3] ?? 'phase-rail';
const theme = process.argv[4] === 'day' ? 'light' : 'dark';
if (!scene) throw new Error('用法: node scripts/r7-chain.mjs <scene> <testid> [night|day]');

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
await page.goto(`http://localhost:8095/?parity=${scene}&settled=1&theme=${theme}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
await page.waitForTimeout(2200);

const out = await page.evaluate((tid) => {
  const el = document.querySelector(`[data-testid="${tid}"]`);
  if (!el) return { error: 'notfound' };
  const rows = [];
  let cur = el;
  for (let i = 0; i < 14 && cur; i++) {
    const r = cur.getBoundingClientRect();
    const cs = getComputedStyle(cur);
    rows.push({
      tag: cur.tagName,
      tid: cur.getAttribute('data-testid'),
      rect: [Math.round(r.x * 10) / 10, Math.round(r.y * 10) / 10, Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10],
      pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
      mar: [cs.marginTop, cs.marginRight, cs.marginBottom, cs.marginLeft].join(' '),
      h: cs.height,
      lh: cs.lineHeight,
      fs: cs.fontSize,
      display: cs.display,
      flexDir: cs.flexDirection,
      alignSelf: cs.alignSelf,
      gap: cs.gap,
      radius: cs.borderRadius,
      border: cs.borderTopWidth + '/' + cs.borderTopColor,
      bg: cs.backgroundColor,
    });
    cur = cur.parentElement;
  }
  return rows;
}, testid);

for (const r of out.error ? [] : out) {
  console.log(`${r.tag}${r.tid ? ' [' + r.tid + ']' : ''} rect=${JSON.stringify(r.rect)} fs=${r.fs} lh=${r.lh} pad=${r.pad} mar=${r.mar} gap=${r.gap} disp=${r.display} dir=${r.flexDir} self=${r.alignSelf} radius=${r.radius} border=${r.border} bg=${r.bg}`);
}
if (out.error) console.log(out);
await browser.close();
