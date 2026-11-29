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
  fire(b) {
    noise(b, 0, 0.6, 'bandpass', 300, 1900, 0.42, 0.06, 1.3);
    for (let i = 0; i < 6; i++) noise(b, R(0.05, 0.5), 0.02, 'highpass', 3000, 0, 0.25, 0.002);
  },
  ice(b) {
    noise(b, 0.36, 0.09, 'highpass', 4200, 0, 0.35, 0.002);
    for (let i = 0; i < 6; i++) tone(b, 0.36 + R(0, 0.13), 'sine', R(2300, 4300), 0, R(0.08, 0.18), 0.13);
    tone(b, 0, 'sine', 5200, 6400, 0.3, 0.03, 0.2);
  },
  meteor(b) {
    noise(b, 0, 0.3, 'bandpass', 2600, 380, 0.32, 0.04, 2);
    tone(b, 0.31, 'sine', 130, 38, 0.32, 0.75);
    noise(b, 0.31, 0.22, 'lowpass', 700, 0, 0.45, 0.003);
  },
  wax(b) {
    tone(b, 0, 'sine', 150, 60, 0.16, 0.55);
    noise(b, 0.2, 0.08, 'lowpass', 900, 0, 0.3, 0.002);
    tone(b, 0.21, 'triangle', 1318, 0, 0.7, 0.16);
    tone(b, 0.21, 'sine', 2637, 0, 0.45, 0.05);
  },
  ink(b) {
    noise(b, 0, 0.38, 'lowpass', 420, 180, 0.42, 0.05);
    tone(b, 0.02, 'sine', 95, 52, 0.4, 0.32, 0.03);
  },
  bolt(b) {
    noise(b, 0.12, 0.05, 'highpass', 2500, 0, 0.55, 0.001);
    noise(b, 0.13, 0.6, 'lowpass', 1400, 180, 0.75, 0.004);
    tone(b, 0.13, 'sine', 70, 35, 0.5, 0.4);
  },
  // 蓄力：200 -> 460Hz 上升正弦，0.1s 渐入后保持（HTML 里 0.06，文件里放大 3 倍以便和其他音效等响）
  charge(b) {
    const n = Math.floor(0.7 * SR);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const x = i / SR;
      ph += sweep(x, 0.65, 200, 460) / SR;
      b[i] += Math.sin(2 * Math.PI * ph) * Math.min(1, x / 0.1) * 0.18;
    }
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
  const target = name === 'charge' ? 0.3 : 0.7;
  out.forEach((v, i) => (out[i] = (v / peak0) * target));
  const peak = target;
  writeFileSync(join(OUT, `unseal-${name}.wav`), wav(out));
  console.log(`unseal-${name}.wav  ${(len / SR).toFixed(2)}s  peak ${peak.toFixed(2)}`);
}
