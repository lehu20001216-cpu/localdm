// 把设计稿和 React Native 网页预览按同尺寸截图，供拼并排图。截图含剧本内容，只写到传入的本机目录。
// 用法：node scripts/v2-shots.mjs <第二版-平板全部.html> <输出目录> [名字过滤]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, '../../pc-ui/package.json'));
const { chromium } = require('@playwright/test');
const [design, outDir, filter = ''] = process.argv.slice(2);
const out = resolve(outDir);
mkdirSync(out, { recursive: true });

// [名字, RN 地址参数, 在设计稿里摆出同一状态的语句, RN 里要点的第几个组名]
const flat = "S.seen=S.seen;S.net='ok';S.bn='';S.hp='';S.cz=null;S.cmp=null;S.f=0;S.q='';S.gi=0;S.cv='row';S.rs='选角';S.me=0;";
const pages = [
  ['选角', 'page=pick', 'S.c=0'],
  ['选角-第三人', 'page=pick&me=2', 'S.c=0;S.me=2'],
  ['选角-接管', 'page=pick&me=1&state=takeover', "S.c=0;S.rs='接管';S.me=1"],
  ['选角-等人', 'page=pick&state=joined', "S.c=0;S.rs='等人'"],
  ['选角-没选上', 'page=pick&state=error', "S.c=0;S.rs='没选上'"],
  ['线索-六张', 'page=clues', 'S.c=2'],
  ['线索-十张', 'page=clues', 'S.c=2;S.gi=8', 8],
  ['线索-铺开', 'page=clues&layout=grid', "S.c=2;S.cv='grid'"],
  ['线索-放大', 'page=clues&open=c5-0', "S.c=2;S.cz='c5-0'"],
  ['线索-没翻', 'page=clues&open=c8-1', "S.c=2;S.cz='c8-1'"],
];
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? resolve(here, '../../../../dm/.tools/playwright-browsers/chromium-1248/chrome-win64/chrome.exe'),
});
const problems = [];
for (const [shape, width, height] of [['横', 1194, 834], ['竖', 834, 1194]]) {
  for (const [look, theme] of [['夜', 'dark'], ['日', 'light']]) {
    for (const [name, query, state, group] of pages) {
      const id = `${name}-${shape}${look}`;
      if (filter && !id.includes(filter)) continue;
      const rn = await browser.newPage({ viewport: { width, height } });
      rn.on('pageerror', e => problems.push(`${id}: ${e.message}`));
      rn.on('console', m => { if (m.type() === 'error') problems.push(`${id}: ${m.text().slice(0, 300)}`); });
      await rn.goto(`http://localhost:8091/?${query}&theme=${theme}`, { waitUntil: 'networkidle' });
      await rn.waitForTimeout(1800);
      if (group) { await rn.locator('[data-testid^="cards-toc-"]').nth(group).click(); await rn.waitForTimeout(1200); }
      await rn.screenshot({ path: join(out, `${id}-RN.png`) });
      await rn.close();

      const page = await browser.newPage({ viewport: { width: width + 60, height: height + 260 } });
      await page.goto(pathToFileURL(resolve(design)).href);
      await page.evaluate(`S.v=${shape === '竖'};S.day=${look === '日'};${flat}${state};fit();draw()`);
      await page.waitForTimeout(1600);
      // 稿子会按窗口缩放，截图前还原成 1:1
      await page.evaluate(() => { const p = document.querySelector('#p'); p.style.transform = 'none'; p.style.borderRadius = '0'; document.querySelector('#fit').style.width = p.offsetWidth + 'px'; });
      await page.locator('#p').screenshot({ path: join(out, `${id}-稿.png`) });
      await page.close();
      console.log(id);
    }
  }
}
await browser.close();
if (problems.length) { console.log('页面报错：\n' + [...new Set(problems)].join('\n')); process.exitCode = 1; }
