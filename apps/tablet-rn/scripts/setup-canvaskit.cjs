#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const src = require.resolve('canvaskit-wasm/bin/full/canvaskit.wasm', {
  paths: [path.resolve(__dirname, '..'), path.resolve(__dirname, '..', '..', '..')],
});
const dst = path.resolve(__dirname, '..', 'public', 'canvaskit.wasm');
const srcStat = fs.statSync(src);

if (fs.existsSync(dst) && fs.statSync(dst).size === srcStat.size) {
  console.log(`[setup-canvaskit] 已就绪: ${dst} (${srcStat.size} bytes)`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.copyFileSync(src, dst);
console.log(`[setup-canvaskit] 已复制: ${src} -> ${dst} (${srcStat.size} bytes)`);
