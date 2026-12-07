// 第七轮取证小工具：从热力图里找差异最大的区块（4x4 网格聚类），把设计稿 / app / 热力图同区放大并排另存。
// 用法: node scripts/r7-crop.mjs <scene> <theme> [topN=1] [scale=3]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire('D:/2/dev/dm/apps/pc-ui/package.json');
const { PNG } = require('pngjs');

const [, , scene, theme = 'night', topNArg = '1', scaleArg = '3'] = process.argv;
if (!scene) throw new Error('用法: node scripts/r7-crop.mjs <scene> <theme> [topN] [scale]');
const topN = Number(topNArg);
const scale = Number(scaleArg);

const appShot = join(here, `../docs/shots/r7/${scene}-${theme}.png`);
const designShot = `D:/2/dev/dm/docs/ui-redesign/parity/baseline/${scene}-${theme}.png`;
const heatShot = join(here, `../docs/shots/r7/diff/${scene}-${theme}-heat.png`);
const outDir = join(here, `../docs/shots/r7/crops`);
mkdirSync(outDir, { recursive: true });

const app = PNG.sync.read(readFileSync(appShot));
const design = PNG.sync.read(readFileSync(designShot));
const heat = PNG.sync.read(readFileSync(heatShot));
const { width, height } = heat;

// 洋红差异像素坐标
const pts = [];
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    if (heat.data[i] === 214 && heat.data[i + 1] === 40 && heat.data[i + 2] === 96) pts.push([x, y]);
  }
}
if (!pts.length) {
  console.log('热力图无差异像素');
  process.exit(0);
}

// 以 40px 格子统计密度，取最密的若干不重叠格子
const cell = 40;
const buckets = new Map();
for (const [x, y] of pts) {
  const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  const b = buckets.get(k) ?? { x: 0, y: 0, n: 0 };
  b.x += x; b.y += y; b.n += 1;
  buckets.set(k, b);
}
const picks = [...buckets.values()].sort((a, b) => b.n - a.n);

function cropInto(dst, src, cx, cy, w, h, s) {
  for (let y = 0; y < h * s; y++) {
    for (let x = 0; x < w * s; x++) {
      const sx = Math.min(src.width - 1, Math.max(0, cx + Math.floor(x / s)));
      const sy = Math.min(src.height - 1, Math.max(0, cy + Math.floor(y / s)));
      const si = (sy * src.width + sx) * 4;
      const di = ((cy * 0 + y) * (w * s) + x) * 4;
      dst.data[di] = src.data[si];
      dst.data[di + 1] = src.data[si + 1];
      dst.data[di + 2] = src.data[si + 2];
      dst.data[di + 3] = 255;
    }
  }
}

const margin = 60;
for (let i = 0; i < Math.min(topN, picks.length); i++) {
  const b = picks[i];
  const cx0 = Math.round(b.x / b.n);
  const cy0 = Math.round(b.y / b.n);
  const x0 = Math.max(0, cx0 - margin);
  const y0 = Math.max(0, cy0 - margin);
  const w = Math.min(240, width - x0);
  const h = Math.min(180, height - y0);
  for (const [name, src] of [['design', design], ['app', app], ['heat', heat]]) {
    const dst = new PNG({ width: w * scale, height: h * scale });
    cropInto(dst, src, x0, y0, w, h, scale);
    const p = join(outDir, `${scene}-${theme}-${i + 1}-${name}.png`);
    writeFileSync(p, PNG.sync.write(dst));
    console.log(`${name}: ${p}`);
  }
  console.log(`block#${i + 1}: center=(${cx0},${cy0}) box=(${x0},${y0}) ${w}x${h} diffPx=${b.n}`);
}
