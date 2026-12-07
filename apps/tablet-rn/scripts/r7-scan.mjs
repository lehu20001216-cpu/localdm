// 打印某行/某列像素的 RGB，用于判断描边宽度、颜色、inset 与位置差。
// 用法：node scripts/r7-scan.mjs <scene> <theme> <h|v> <fixed> <from> <to>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { PNG } = require('pngjs');
const [scene, theme, dir, fixedS, fromS, toS] = process.argv.slice(2);
const BASELINE = 'D:/2/dev/dm/docs/ui-redesign/parity/baseline';
const d = PNG.sync.read(readFileSync(`${BASELINE}/${scene}-${theme}.png`));
const a = PNG.sync.read(readFileSync(`docs/shots/r7/${scene}-${theme}.png`));
const fixed = Number(fixedS), from = Number(fromS), to = Number(toS);
const px = (img, x, y) => { const i = (y * img.width + x) * 4; return `${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`; };
console.log('pos | design            | app');
for (let p = from; p <= to; p++) {
  const [x, y] = dir === 'h' ? [p, fixed] : [fixed, p];
  console.log(`${String(p).padEnd(4)}| ${px(d, x, y).padEnd(18)}| ${px(a, x, y)}`);
}
