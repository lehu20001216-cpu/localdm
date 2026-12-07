// 从一段文字向上/向下打印设备弹层各层 rect 与样式。
// 用法：node scripts/r7-devprobe.mjs <scene> [night|day] [文字片段]
import { createRequire } from 'node:module';
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');

const scene = process.argv[2] ?? 't7s3';
const theme = process.argv[3] === 'day' ? 'light' : 'dark';
const needle = process.argv[4] ?? '已连';

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
await page.goto(`http://localhost:8095/?parity=${scene}&settled=1&theme=${theme}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
await page.waitForTimeout(2200);
// parity 场景里弹层需要先点开（与 r7-shots 的 ACTIONS 一致）
const opener = page.locator('[data-testid="admin-devices-pill-btn"]');
if (await opener.count()) {
  await opener.first().click();
  await page.waitForTimeout(1400);
}

const out = await page.evaluate((nd) => {
  const texts = [...document.querySelectorAll('div,span')]
    .filter((el) => (el.textContent || '').includes(nd))
    .sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height);
  const leaf = texts[0];
  if (!leaf) return { error: 'text not found' };
  // 向上找到最外层「卡片」：宽度在 440..500 之间
  let card = leaf;
  for (let i = 0; i < 10 && card.parentElement; i++) {
    const r = card.getBoundingClientRect();
    if (r.width >= 440 && r.width <= 500 && r.height > 200) break;
    card = card.parentElement;
  }
  const rows = [];
  const walk = (el, depth) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    const cs = getComputedStyle(el);
    const t = el.children.length === 0 ? (el.textContent || '').trim().slice(0, 14) : '';
    rows.push(
      `${'  '.repeat(depth)}[${[r.x, r.y, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(',')}] lh=${cs.lineHeight} fs=${cs.fontSize} pad=${cs.paddingTop}/${cs.paddingBottom}/${cs.paddingLeft}/${cs.paddingRight} mar=${cs.marginTop}/${cs.marginBottom} gap=${cs.gap} radius=${cs.borderRadius} ${cs.boxShadow !== 'none' ? 'sh=' + cs.boxShadow.slice(0, 62) : ''} ${t ? '"' + t + '"' : ''}`,
    );
    for (const c of el.children) walk(c, depth + 1);
  };
  walk(card, 0);
  const cr = card.getBoundingClientRect();
  return { card: [cr.x, cr.y, cr.width, cr.height], rows };
}, needle);

if (out.error) console.log(out);
else {
  console.log('card=' + JSON.stringify(out.card));
  for (const r of out.rows) console.log(r);
}
await browser.close();
