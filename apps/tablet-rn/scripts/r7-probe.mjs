// 几何探针：把设计稿场景与 app 同场景的关键元素 rect 都换算到 1180x820 像素坐标后并排打印，
// 用于定位「差 4px / 6px」这类逐元素几何差。只读，不改设计稿不改母本。
//
// 用法：node scripts/r7-probe.mjs <scene> <night|day> [design|app|both]
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');
const { PNG } = require('pngjs');

const DESIGN_HTML = 'D:/2/dev/dm/docs/ui-redesign/LocalDM-界面改造-PC与平板.html';
const BASELINE = 'D:/2/dev/dm/docs/ui-redesign/parity/baseline';

const scene = process.argv[2];
const theme = process.argv[3] === 'day' ? 'day' : 'night';
const which = process.argv[4] ?? 'both';
if (!scene) throw new Error('用法: node scripts/r7-probe.mjs <scene> <night|day> [design|app|both]');

const size = (() => {
  try {
    const png = PNG.sync.read(readFileSync(`${BASELINE}/${scene}-night.png`));
    return { width: png.width, height: png.height };
  } catch {
    return { width: 1180, height: 820 };
  }
})();

const COLLECT = `(rootSel, ox, oy, sx, sy, maxW, maxH) => {
  const root = rootSel ? document.querySelector(rootSel) : (document.querySelector('#root') || document.body);
  if (!root) return [];
  const out = [];
  const push = (label, r) => {
    if (!r || (r.width <= 0 && r.height <= 0)) return;
    const x = +((r.left - ox) * sx).toFixed(1);
    const y = +((r.top - oy) * sy).toFixed(1);
    const w = +(r.width * sx).toFixed(1);
    const h = +(r.height * sy).toFixed(1);
    if (x > maxW || y > maxH || x + w < 0 || y + h < 0) return;
    out.push({ label, x, y, w, h });
  };
  for (const el of root.querySelectorAll('*')) {
    const tid = el.getAttribute && el.getAttribute('data-testid');
    const cls = (el.className && typeof el.className === 'string') ? el.className.trim() : '';
    const txt = (el.children.length === 0 && el.textContent) ? el.textContent.trim().slice(0, 18) : '';
    const interesting = tid || (cls && /sheet|sh-top|sh-bar|tseg|tabsSeg|vstat|cand|vfoot|abstain|cast|pop|phead|dev|av|nm|sub|act|ic|lbl|meta|title|rail|tl-|roadmapRow/i.test(cls)) || (txt !== '' && el.tagName.match(/^(SPAN|BUTTON|P|H3|H4|SMALL|EM|B|I)$/));
    if (!interesting) continue;
    const label = (tid ? 'testid:' + tid : '') + (cls ? ' .' + cls.split(/\\s+/).slice(0, 3).join('.') : '') + (txt ? ' "' + txt + '"' : '');
    push(label, el.getBoundingClientRect());
  }
  return out;
}`;

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});

const dump = (rows) => {
  rows.sort((a, b) => a.y - b.y || a.x - b.x);
  console.log('y      h      x      w    | label');
  for (const r of rows) {
    console.log(`${String(r.y).padEnd(6)} ${String(r.h).padEnd(6)} ${String(r.x).padEnd(6)} ${String(r.w).padEnd(4)} | ${r.label}`);
  }
};

if (which === 'design' || which === 'both') {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('file:///' + DESIGN_HTML.replace(/\\/g, '/'), { waitUntil: 'load', timeout: 180000 });
  await page.addStyleTag({ content: '.cols>.col:first-child,.lab,.notes{display:none!important}.cols{display:block!important}' });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate((t) => {
    document.documentElement.dataset.scene = t;
    for (const img of document.querySelectorAll('img[data-night]')) img.src = img.dataset[t === 'day' ? 'day' : 'night'];
  }, theme);
  await page.evaluate((sid) => {
    const root = document.getElementById(sid);
    root.scrollIntoView({ block: 'center', behavior: 'instant' });
    root.closest('section').querySelector('.replay')?.click();
  }, scene);
  await page.waitForTimeout(2400);
  const rows = await page.evaluate(
    ({ sel, W, H, fnSrc }) => {
      const root = document.querySelector(sel);
      const frame = root.closest('.frame');
      const fr = frame.getBoundingClientRect();
      const s = W / fr.width;
      const fn = new Function('return (' + fnSrc + ')')();
      return fn(sel, fr.left, fr.top, s, s, W, H);
    },
    { sel: `#${scene}`, W: size.width, H: size.height, fnSrc: COLLECT },
  );
  console.log(`\n===== DESIGN ${scene} ${theme} (scale ${(size.width / 1).toFixed(0)}) =====`);
  dump(rows);
  await page.close();
}

if (which === 'app' || which === 'both') {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
  await page.goto(`http://localhost:8095/?parity=${scene}&settled=1&theme=${theme === 'day' ? 'light' : 'dark'}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
  await page.waitForTimeout(2200);
  const rows = await page.evaluate(
    ({ W, H, fnSrc }) => {
      const fn = new Function('return (' + fnSrc + ')')();
      return fn(null, 0, 0, 1, 1, W, H);
    },
    { W: size.width, H: size.height, fnSrc: COLLECT },
  );
  console.log(`\n===== APP ${scene} ${theme} =====`);
  dump(rows);
  await page.close();
}

await browser.close();
