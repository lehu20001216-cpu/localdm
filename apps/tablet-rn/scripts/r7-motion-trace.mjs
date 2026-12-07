// 动效追踪（只读）：打开某个 parity 场景，按固定间隔把 `document.getAnimations()`
// 连同「谁在动」（元素 tag/class/文字）一起打出来，用于判断某条关键帧到底还出不出得来、
// 以及在哪个时刻出现。
//
// 用法：
//   node scripts/r7-motion-trace.mjs <scene> [night|day] [总时长ms] [间隔ms]
//   node scripts/r7-motion-trace.mjs <scene> --trigger=<driver action>@<ms>
//   node scripts/r7-motion-trace.mjs <scene> --click=<文字>@<ms>
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { chromium } = require('@playwright/test');

const args = process.argv.slice(2);
const scene = args[0];
if (!scene) throw new Error('用法: node scripts/r7-motion-trace.mjs <scene> [night|day] [总时长] [间隔]');
const theme = args[1] === 'day' ? 'light' : 'dark';
const totalMs = Number(args[2] ?? 6000);
const stepMs = Number(args[3] ?? 250);
const actions = args
  .filter((a) => a.startsWith('--trigger=') || a.startsWith('--click=') || a.startsWith('--testid=') || a.startsWith('--eval='))
  .map((a) => {
    const [kind, rest] = a.replace(/^--/, '').split('=');
    const [value, at] = rest.split('@');
    return { kind, value, at: Number(at ?? 0) };
  });

const browser = await chromium.launch({
  executablePath: 'D:/2/dev/dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe',
});
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });

const read = () =>
  page.evaluate(() =>
    document.getAnimations().map((a) => {
      const t = a.effect?.getComputedTiming?.() ?? {};
      const target = a.effect?.target;
      const cls = target?.className && typeof target.className === 'string' ? target.className : '';
      const txt = (target?.textContent ?? '').slice(0, 14).replace(/\s+/g, ' ');
      return {
        name: a.animationName ?? (a.transitionProperty ? `tr:${a.transitionProperty}` : '?'),
        dur: t.duration,
        del: t.delay,
        iter: t.iterations,
        dir: t.direction,
        el: target ? `${target.tagName?.toLowerCase()}${cls ? '.' + cls.split(/\s+/).join('.') : ''}` : '(none)',
        txt,
        kf: (a.effect?.getKeyframes?.() ?? []).map((f) => Object.keys(f).filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)).join('+')),
      };
    }),
  );

const fmt = (list) =>
  list
    .filter((a) => a.name !== '?' || a.dur !== null)
    .map((a) => `${a.name}|${a.dur}|${a.del}|${a.el}${a.txt ? `「${a.txt}」` : ''}`)
    .join('\n    ');

await page.goto(`http://localhost:8095/?parity=${scene}&theme=${theme}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__tabletFontsReady === true, null, { timeout: 30000 });
const t0 = Date.now();

let fired = new Set();
for (let ms = 0; ms <= totalMs; ms += stepMs) {
  const wait = ms - (Date.now() - t0);
  if (wait > 0) await page.waitForTimeout(wait);
  for (const act of actions.filter((a) => a.at === ms)) {
    if (act.kind === 'trigger') {
      await page.evaluate((name) => window.__tabletParity?.trigger?.(name), act.value);
    } else if (act.kind === 'testid') {
      await page.getByTestId(act.value).first().click({ timeout: 3000 }).catch((e) => console.log('testid click fail', e.message.split('\n')[0]));
    } else if (act.kind === 'eval') {
      const out = await page.evaluate(new Function(act.value)).catch((e) => 'eval fail: ' + e.message);
      console.log('eval →', JSON.stringify(out));
    } else {
      await page.getByText(act.value, { exact: false }).first().click({ timeout: 3000 }).catch((e) => console.log('click fail', e.message.split('\n')[0]));
    }
    console.log(`--- t=${ms}ms 执行 ${act.kind}:${act.value}`);
  }
  const list = await read();
  const sig = list.map((a) => `${a.name}@${a.dur}`).sort().join(',');
  const fresh = sig !== [...fired].pop();
  console.log(`[t=${ms}ms] ${list.length} 条${fresh ? '' : ' (同上)'}:`);
  if (fresh) console.log('    ' + fmt(list));
  fired.add(sig);
}
await browser.close();
