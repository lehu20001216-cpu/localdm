// 离线合成拆封音效，配方来自 docs/preview/tablet-ui-20261128/design-demos/unseal-fx.html 的 SFX：
// 噪声 + 双二阶滤波扫频、正弦/三角波扫频、起音线性 + 指数衰减包络。
// 用法：node scripts/gen-unseal-sfx.mjs   （固定随机种子，重复运行输出逐字节相同）
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 44100;
const MAX_LEN = 0.7; // 秒
const MASTER = 0.7;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sfx');

let seed = 20261128;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const R = (a, b) => a + rnd() * (b - a);

// 幅度包络：t0 起 a 秒线性升到 pk，再 d 秒指数降到 0.0001
const env = (x, a, d, pk) =>
  x < 0 ? 0 : x < a ? (pk * x) / a : x < a + d ? pk * Math.pow(0.0001 / pk, (x - a) / d) : 0.0001;
// 频率从 f0 到 f1 指数扫（f1 为 0 表示不扫）
const sweep = (x, d, f0, f1) => (f1 ? f0 * Math.pow(f1 / f0, Math.min(1, Math.max(0, x / d))) : f0);

/** RBJ 双二阶滤波系数；Q 对低通/高通取 0.707，带通用传入的线性 Q */
function biquad(type, f, q) {
  const w0 = (2 * Math.PI * Math.min(f, SR * 0.45)) / SR;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') [b0, b1, b2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
  else if (type === 'highpass') [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
  else [b0, b1, b2] = [alpha, 0, -alpha];
  const a0 = 1 + alpha;
  return [b0 / a0, b1 / a0, b2 / a0, (-2 * cos) / a0, (1 - alpha) / a0];
}

function noise(buf, t, d, type, f0, f1, pk, a = 0.01, q = 1) {
  const qq = type === 'bandpass' ? q : 0.707;
  const n = Math.floor((a + d + 0.05) * SR);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, co = null;
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(t * SR) + i;
    if (idx >= buf.length) break;
    const x = i / SR;
    if (i % 32 === 0) co = biquad(type, sweep(x, d, f0, f1), qq);
    const s = rnd() * 2 - 1;
    const y = co[0] * s + co[1] * x1 + co[2] * x2 - co[3] * y1 - co[4] * y2;
    x2 = x1; x1 = s; y2 = y1; y1 = y;
    buf[idx] += y * env(x, a, d, pk);
  }
}

function tone(buf, t, type, f0, f1, d, pk, a = 0.005) {
  const n = Math.floor((a + d + 0.05) * SR);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const idx = Math.floor(t * SR) + i;
    if (idx >= buf.length) break;
    const x = i / SR;
    ph += sweep(x, d, f0, f1) / SR;
    const s = type === 'triangle' ? 4 * Math.abs(ph - Math.floor(ph + 0.5)) - 1 : Math.sin(2 * Math.PI * ph);
    buf[idx] += s * env(x, a, d, pk);
  }
}

const SFX = {
  open(b) {
    for (let i = 0; i < Math.floor(0.605 * SR); i++) {
      const t = i / SR;
      const envelope = Math.min(1, t / 0.005) * Math.exp(-Math.max(0, t - 0.005) * 8);
      b[i] += envelope * (Math.sin(2 * Math.PI * 1320 * t) + 0.4 * Math.sin(2 * Math.PI * 1980 * t));
    }
  },
  meteor(b) {
    noise(b, 0, 0.3, 'bandpass', 2600, 380, 0.32, 0.04, 2);
    tone(b, 0.31, 'sine', 130, 38, 0.32, 0.75);
    noise(b, 0.31, 0.22, 'lowpass', 700, 0, 0.45, 0.003);
  },

};

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

mkdirSync(OUT, { recursive: true });
for (const [name, gen] of Object.entries(SFX)) {
  const len = Math.floor(MAX_LEN * SR);
  const buf = new Float32Array(len + SR); // 多留 1 秒余量，最后截断
  gen(buf);
  const out = buf.slice(0, len).map((v) => Math.tanh(v * MASTER)); // 柔和限幅
  const fade = Math.floor(0.04 * SR);
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade; // 截断处淡出，避免爆音
  // 各音效归一到相近响度（蓄力音更轻），播放音量交给 sfx.ts
  const peak0 = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const target = name === 'open' ? Math.pow(10, -18 / 20) : 0.7;
  out.forEach((v, i) => (out[i] = (v / peak0) * target));
  const peak = target;
  writeFileSync(join(OUT, `unseal-${name}.wav`), wav(out));
  console.log(`unseal-${name}.wav  ${(len / SR).toFixed(2)}s  peak ${peak.toFixed(2)}`);
}
