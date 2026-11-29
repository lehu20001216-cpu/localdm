// 把设计稿 HTML 里每个 .pair（左夜场右日场）截成 01.png、02.png…
// 用法：node shoot.mjs <html 文件> <输出目录> [第几屏，从 1 起；省略=全部]
// playwright 借用 apps/pc-ui 的依赖，不在这里装。
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [html, out, only] = process.argv.slice(2);
if (!html || !out) { console.error('用法：node shoot.mjs <html> <输出目录> [第几屏]'); process.exit(1); }
const require = createRequire(resolve(import.meta.dirname, '../../../../apps/pc-ui/package.json'));
const { chromium } = require('playwright');

mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 2400, height: 900 }, deviceScaleFactor: 1 });
await p.goto(pathToFileURL(resolve(html)).href);
await p.waitForLoadState('networkidle');
await p.evaluate(() => document.fonts.ready);
const pairs = await p.$$('.pair');
const picks = only ? [Number(only) - 1] : pairs.map((_, i) => i);
for (const i of picks) await pairs[i].screenshot({ path: resolve(out, `${String(i + 1).padStart(2, '0')}.png`) });
await b.close();
console.log(`${picks.length} 屏 → ${out}`);
