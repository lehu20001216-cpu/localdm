import {
  Skia,
  TileMode,
  type SkCanvas,
  type SkImage,
  type SkMaskFilter,
  type SkPaint,
  type SkRect,
  type SkShader,
} from '@shopify/react-native-skia';

/* ---------- 构建期（JS 线程）：随机、粒子表、资源 ---------- */

export const R = (a: number, b: number) => a + Math.random() * (b - a);
export const pick = <T,>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)] as T;

export interface Paints {
  img: SkPaint;
  bright: SkPaint;
  fill: SkPaint;
  line: SkPaint;
  addGlow: SkPaint;
  addLine: SkPaint;
  ringGlow: SkPaint;
}

/** 一次特效播放用到的全部静态资源；整个对象被捕获进 UI 线程 worklet，只读 */
export interface Ctx {
  w: number;
  h: number;
  pad: number;
  /** 速度缩放：设计稿页高约 470px */
  K: number;
  /** 特效中心（火漆印位置） */
  cx: number;
  cy: number;
  paper: SkImage;
  wax: SkImage;
  r: { page: SkRect; paperSrc: SkRect; waxSrc: SkRect; waxDst: SkRect };
  p: Paints;
  mf: { b2: SkMaskFilter; b3: SkMaskFilter; b5: SkMaskFilter; b14: SkMaskFilter };
  white: Float32Array;
}

export interface Ev {
  P: Float32Array;
  np: number;
  B: Float32Array;
  nb: number;
  W: Float32Array;
  nw: number;
  col: Float32Array[];
  gl: SkShader[];
}

const PS = 18;
const BS = 8;
const WS = 7;
export const SHAPE = { glow: 0, spark: 1, star: 2, drop: 3, flake: 4 } as const;

export interface PartOpts {
  t0: number; // ms（特效有效时间轴）
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  g?: number;
  drag?: number; // 每帧(60fps)速度保留比例
  life: number; // s
  size: number;
  s0?: number;
  s1?: number;
  fade?: number;
  o0?: number;
  shape: number;
  ci: number;
  rot?: number;
  vr?: number;
  aux?: number;
}

export interface BurstOpts {
  shape: number;
  ci: number | number[];
  v0: number;
  v1: number;
  up?: number;
  g?: number;
  drag?: number;
  z0: number;
  z1: number;
  l0: number;
  l1: number;
  len?: [number, number];
  thick?: number;
  s0?: number;
  s1?: number;
  vr?: number;
}

export class EvBuilder {
  P: number[] = [];
  B: number[] = [];
  W: number[] = [];
  col: Float32Array[] = [];
  gl: SkShader[] = [];
  constructor(public K: number) {}

  /** 登记一个颜色，返回索引（同时生成 加法发光 用的径向渐变） */
  color(css: string): number {
    const c = Skia.Color(css);
    const mix = (a: number) => Float32Array.of(c[0] ?? 1, c[1] ?? 1, c[2] ?? 1, (c[3] ?? 1) * a);
    this.col.push(Float32Array.from(c));
    this.gl.push(
      Skia.Shader.MakeRadialGradient(
        { x: 0, y: 0 },
        1,
        [Float32Array.of(1, 1, 1, 1), mix(1), mix(0.3), mix(0)],
        [0, 0.31, 0.64, 1],
        TileMode.Clamp,
      ),
    );
    return this.col.length - 1;
  }

  part(o: PartOpts) {
    const k = o.drag === undefined || o.drag >= 1 ? 0 : -Math.log(o.drag) * 60;
    this.P.push(
      o.t0, o.life, o.x, o.y, o.vx ?? 0, o.vy ?? 0, o.g ?? 0, k, o.size, o.s0 ?? 1, o.s1 ?? 1,
      o.fade ?? 0.5, o.o0 ?? 1, o.shape, o.ci, o.rot ?? R(0, 360), o.vr ?? R(-360, 360), o.aux ?? 0,
    );
  }

  burst(t0: number, x: number, y: number, n: number, o: BurstOpts) {
    const K = this.K;
    for (let i = 0; i < n; i++) {
      const a = R(0, Math.PI * 2);
      const v = R(o.v0, o.v1) * K;
      const ci = Array.isArray(o.ci) ? pick(o.ci) : o.ci;
      this.part({
        t0, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + (o.up ?? 0) * K, g: (o.g ?? 0) * K,
        drag: o.drag, life: R(o.l0, o.l1), size: o.len ? R(o.len[0], o.len[1]) : R(o.z0, o.z1),
        s0: o.s0, s1: o.s1, shape: o.shape, ci, vr: o.vr, aux: o.thick,
      });
    }
  }

  bloom(t0: number, x: number, y: number, size: number, ci: number, life: number, s1: number) {
    this.B.push(t0, life, x, y, size, ci, 0.3, s1);
  }

  ring(t0: number, x: number, y: number, ci: number, life: number, s1: number) {
    this.W.push(t0, life, x, y, ci, 0.2, s1);
  }

  /** 所有事件的最晚结束时间 ms */
  end(): number {
    let e = 0;
    for (let i = 0; i < this.P.length; i += PS) e = Math.max(e, (this.P[i] ?? 0) + (this.P[i + 1] ?? 0) * 1000);
    for (let i = 0; i < this.B.length; i += BS) e = Math.max(e, (this.B[i] ?? 0) + (this.B[i + 1] ?? 0) * 1000);
    for (let i = 0; i < this.W.length; i += WS) e = Math.max(e, (this.W[i] ?? 0) + (this.W[i + 1] ?? 0) * 1000);
    return e;
  }

  done(): Ev {
    return {
      P: Float32Array.from(this.P), np: this.P.length / PS,
      B: Float32Array.from(this.B), nb: this.B.length / BS,
      W: Float32Array.from(this.W), nw: this.W.length / WS,
      col: this.col, gl: this.gl,
    };
  }
}

/* ---------- 播放期（UI 线程 worklet） ---------- */

export function clamp01(x: number): number {
  'worklet';
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** 顿帧：命中时刻起冻结 stop ms，其余时间轴整体后移 */
export function eff(tm: number, hit: number, stop: number): number {
  'worklet';
  return tm < hit ? tm : tm < hit + stop ? hit : tm - stop;
}

/** CSS cubic-bezier 缓动 */
export function bez(x1: number, y1: number, x2: number, y2: number, t: number): number {
  'worklet';
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  let s = t;
  for (let i = 0; i < 6; i++) {
    const xs = ((ax * s + bx) * s + cx) * s - t;
    const dx = (3 * ax * s + 2 * bx) * s + cx;
    if (Math.abs(dx) < 1e-6) break;
    s -= xs / dx;
  }
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  return ((ay * s + by) * s + cy) * s;
}

/** 速度 + 重力 + 线性阻尼 的解析位移与瞬时速度 */
export function ballistic(age: number, vx: number, vy: number, g: number, k: number) {
  'worklet';
  if (k < 0.001) {
    return { x: vx * age, y: vy * age + 0.5 * g * age * age, vx, vy: vy + g * age };
  }
  const f = Math.exp(-k * age);
  const gk = g / k;
  return { x: (vx * (1 - f)) / k, y: ((vy - gk) * (1 - f)) / k + gk * age, vx: vx * f, vy: (vy - gk) * f + gk };
}

export function glowAt(canvas: SkCanvas, c: Ctx, sh: SkShader, x: number, y: number, r: number, alpha: number) {
  'worklet';
  const pa = c.p.addGlow;
  pa.setShader(sh);
  pa.setAlphaf(alpha);
  canvas.save();
  canvas.translate(x, y);
  canvas.scale(r, r);
  canvas.drawCircle(0, 0, 1, pa);
  canvas.restore();
}

/** 封页（纸面 + 火漆印） */
export function drawSeal(canvas: SkCanvas, c: Ctx, alpha: number, bright: boolean, wax: boolean) {
  'worklet';
  const p = bright ? c.p.bright : c.p.img;
  p.setAlphaf(alpha);
  canvas.drawImageRect(c.paper, c.r.paperSrc, c.r.page, p);
  if (wax) canvas.drawImageRect(c.wax, c.r.waxSrc, c.r.waxDst, p);
}

/** 粒子 / 泛光 / 冲击波，t 为有效时间轴 ms */
export function drawEvents(canvas: SkCanvas, t: number, c: Ctx, d: Ev) {
  'worklet';
  const { P, B, W, col, gl } = d;
  const add = c.p.addLine;
  const fl = c.p.fill;

  for (let i = 0; i < d.nb; i++) {
    const b = i * 8;
    const life = B[b + 1]!;
    const age = (t - B[b]!) / 1000;
    if (age < 0 || age >= life) continue;
    const k = age / life;
    const sc = B[b + 6]! + (B[b + 7]! - B[b + 6]!) * k;
    const o = k < 0.1 ? 1 : 1 - (k - 0.1) / 0.9;
    glowAt(canvas, c, gl[B[b + 5]!]!, B[b + 2]!, B[b + 3]!, (B[b + 4]! / 2) * sc, o);
  }

  for (let i = 0; i < d.nw; i++) {
    const b = i * 7;
    const life = W[b + 1]!;
    const age = (t - W[b]!) / 1000;
    if (age < 0 || age >= life) continue;
    const k = age / life;
    const sc = W[b + 5]! + (W[b + 6]! - W[b + 5]!) * k;
    const o = k < 0.15 ? 1 : 1 - (k - 0.15) / 0.85;
    const cl = col[W[b + 4]!]!;
    const rg = c.p.ringGlow;
    rg.setColor(cl);
    rg.setAlphaf(o * 0.7);
    rg.setStrokeWidth(8);
    canvas.drawCircle(W[b + 2]!, W[b + 3]!, 30 * sc, rg);
    add.setColor(cl);
    add.setAlphaf(o);
    add.setStrokeWidth(2.4);
    canvas.drawCircle(W[b + 2]!, W[b + 3]!, 30 * sc, add);
  }

  for (let i = 0; i < d.np; i++) {
    const b = i * 18;
    const life = P[b + 1]!;
    const age = (t - P[b]!) / 1000;
    if (age < 0 || age >= life) continue;
    const k = age / life;
    const m = ballistic(age, P[b + 4]!, P[b + 5]!, P[b + 6]!, P[b + 7]!);
    const x = P[b + 2]! + m.x;
    const y = P[b + 3]! + m.y;
    const fade = P[b + 11]!;
    const o = P[b + 12]! * (k < fade ? 1 : Math.max(0, 1 - (k - fade) / (1 - fade)));
    const sc = P[b + 9]! + (P[b + 10]! - P[b + 9]!) * k;
    const sz = P[b + 8]!;
    const shape = P[b + 13]!;
    const ci = P[b + 14]!;
    if (shape === 0) {
      glowAt(canvas, c, gl[ci]!, x, y, sz * 1.5 * sc, o);
    } else if (shape === 1) {
      const sp = Math.hypot(m.vx, m.vy) || 1;
      const ux = m.vx / sp;
      const uy = m.vy / sp;
      const L = sz * sc;
      const th = P[b + 17]! || 2;
      add.setColor(col[ci]!);
      add.setAlphaf(o * 0.75);
      add.setStrokeWidth(th * 1.7);
      canvas.drawLine(x - ux * L, y - uy * L, x, y, add);
      add.setColor(c.white);
      add.setAlphaf(o);
      add.setStrokeWidth(th);
      canvas.drawLine(x - ux * L * 0.35, y - uy * L * 0.35, x, y, add);
    } else if (shape === 2) {
      const half = sz * 1.5 * sc;
      glowAt(canvas, c, gl[ci]!, x, y, half * 0.45, o);
      add.setColor(col[ci]!);
      add.setAlphaf(o);
      add.setStrokeWidth(1.3);
      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(P[b + 15]! + P[b + 16]! * age, 0, 0);
      canvas.drawLine(-half, 0, half, 0, add);
      canvas.drawLine(0, -half, 0, half, add);
      canvas.restore();
    } else if (shape === 3) {
      const sp = Math.atan2(m.vy, m.vx) * (180 / Math.PI);
      fl.setColor(col[ci]!);
      fl.setAlphaf(o);
      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(sp, 0, 0);
      canvas.drawOval(Skia.XYWHRect(-1.1 * sz * sc, (-0.5 * sz * sc), 2.2 * sz * sc, sz * sc), fl);
      canvas.restore();
    } else {
      fl.setColor(col[ci]!);
      fl.setAlphaf(o);
      canvas.save();
      canvas.translate(x, y);
      canvas.rotate(P[b + 15]! + P[b + 16]! * age, 0, 0);
      canvas.drawRect(Skia.XYWHRect((-sz * sc) / 2, (-sz * sc) / 2, sz * sc, sz * sc), fl);
      canvas.restore();
    }
  }
}
