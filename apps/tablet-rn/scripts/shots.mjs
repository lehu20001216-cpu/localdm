// 用网页版演示入口（App.tsx 的 applyWebQueryShowcase）给每个界面截日/夜两张图，存 docs/shots/。
// 用法：先在 apps/tablet-rn 下跑 `npx expo start --web --port 8090`，再
//   PLAYWRIGHT_BROWSERS_PATH=<仓库>/.tools/playwright-browsers node scripts/shots.mjs [基址]
// 网页没有原生玻璃、原生看图器和 PencilKit，图只用来对版式。
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '../../pc-ui/package.json'));
const { chromium } = require('@playwright/test');

const base = process.argv[2] ?? 'http://localhost:8090';
const out = join(here, '../docs/shots');
mkdirSync(out, { recursive: true });

const g = 'stage=inGame';
const screens = [
  ['01-connect', 'stage=connect'],
  ['02-connect-camoff', 'stage=connect&camoff=1'],
  ['03-waiting', 'stage=waitingStory'],
  ['04-role-pick', 'stage=pickRole'],
  ['05-reader-book', `${g}&section=book`],
  ['06-reader-manual', `${g}&section=manual`],
  ['07-cards', `${g}&section=cards&speaking=1&newcard=1`],
  ['08-cards-empty', `${g}&section=cards&empty=1`],
  ['09-talk-player', `${g}&section=talk`],
  ['10-talk-admin', `${g}&section=talk&admin=1`],
  ['11-sheet-reading', `${g}&section=book&sheet=reading`],
  ['12-sheet-phase', `${g}&section=book&sheet=phase`],
  ['13-sheet-role', `${g}&section=book&sheet=role`],
  ['14-scratchpad', `${g}&section=book&scratch=1`],
  ['15-notebook', `${g}&section=book&notebook=1`],
  ['16-offline', `${g}&section=book&offline=1`],
  ['17-immersive', `${g}&section=book&immersive=1`],
];

// 项目 .tools 里装的 Chromium 版本可能和 Playwright 期望的不同，直接指定可执行文件。
const browser = await chromium.launch({
  executablePath: join(here, '../../../.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe'),
});
const page = await browser.newPage({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });
for (const [name, query] of screens) {
  for (const [suffix, theme] of [['day', 'light'], ['night', 'dark']]) {
    await page.goto(`${base}/?${query}&theme=${theme}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500); // 等入场动效和图片解码
    await page.screenshot({ path: join(out, `${name}-${suffix}.png`) });
    console.log(`${name}-${suffix}`);
  }
}
await browser.close();
