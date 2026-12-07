/**
 * 动效单测的共用小工具。
 *
 * 三件事：
 * 1. `bezierY`：CSS cubic-bezier 求值（与生成器同一套语义，测试里独立实现并自测，
 *    用来核对生成器算出的采样值，防止生成器算错却被自身的断言放过）。
 * 2. 内联样式解析：react-native-web 把 RN 样式写成内联 CSS，需要把 transform / 颜色 /
 *    长度读回数值。
 * 3. 时间钳制：jest 的假时钟按帧推进（Reanimated 16.7ms 一帧），采样点期望值按
 *    「±1 帧区间」比较，抵消帧粒度误差，而不是放宽数值公差。
 */
import { act } from 'react';
import type { ReactElement } from 'react';

/** react-dom/client 没有随包类型（app 依赖里没装 @types/react-dom），这里给出用到的最小形状。 */
interface DomRoot {
  render: (node: ReactElement) => void;
  unmount: () => void;
}
const { createRoot } = require('react-dom/client') as { createRoot: (container: Element) => DomRoot };
import type { MotionCase, ChannelSample } from '../generated/motionCases.generated';

export const FRAME_MS = 1000 / 60;

/** CSS cubic-bezier 求值：先解 x(u)=p，再取 y(u)。 */
export function bezierY(p: number, x1: number, y1: number, x2: number, y2: number): number {
  const t = Math.min(1, Math.max(0, p));
  if (x1 === 0 && y1 === 0 && x2 === 1 && y2 === 1) return t;
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (u: number) => ((ax * u + bx) * u + cx) * u;
  const sampleDX = (u: number) => (3 * ax * u + 2 * bx) * u + cx;
  const sampleY = (u: number) => ((ay * u + by) * u + cy) * u;

  let u = t;
  for (let i = 0; i < 12; i += 1) {
    const x = sampleX(u) - t;
    if (Math.abs(x) < 1e-12) return sampleY(u);
    const dx = sampleDX(u);
    if (Math.abs(dx) < 1e-12) break;
    u -= x / dx;
    if (u < 0 || u > 1) break;
  }
  let lo = 0;
  let hi = 1;
  u = t;
  for (let i = 0; i < 80; i += 1) {
    const x = sampleX(u);
    if (Math.abs(x - t) < 1e-12) break;
    if (x < t) lo = u;
    else hi = u;
    u = (lo + hi) / 2;
  }
  return sampleY(u);
}

export interface TransformParts {
  tx: number;
  ty: number;
  scale: number;
  rotate: number;
}

/** CSS transform 字符串 → 位移/缩放/旋转分量（与生成器同口径）。 */
export function parseTransform(text: string | null | undefined): TransformParts {
  const out: TransformParts = { tx: 0, ty: 0, scale: 1, rotate: 0 };
  const value = String(text ?? '').trim();
  if (!value || value === 'none') return out;
  const fnRe = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(value))) {
    const name = m[1] ?? '';
    const args = (m[2] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const nums = args.map((a) => (a.endsWith('%') ? Number.parseFloat(a) / 100 : Number.parseFloat(a)));
    if (name === 'translate' || name === 'translate3d') {
      out.tx += nums[0] || 0;
      out.ty += nums[1] || 0;
    } else if (name === 'translateX') out.tx += nums[0] || 0;
    else if (name === 'translateY') out.ty += nums[0] || 0;
    else if (name === 'scale') out.scale *= nums[0] ?? 1;
    else if (name === 'scaleX' || name === 'scaleY') out.scale *= nums[0] ?? 1;
    else if (name === 'rotate' || name === 'rotateZ') {
      const v = nums[0] || 0;
      out.rotate += /rad$/.test(args[0] || '') ? (v * 180) / Math.PI : v;
    } else if (name === 'matrix') {
      out.tx += nums[4] || 0;
      out.ty += nums[5] || 0;
      const a = nums[0] ?? 1;
      const b = nums[1] ?? 0;
      const c = nums[2] ?? 0;
      const d = nums[3] ?? 1;
      const sx = Math.hypot(a, b) || 1;
      const det = a * d - b * c;
      const sy = det / sx || 1;
      out.scale *= (sx + sy) / 2;
      out.rotate += (Math.atan2(b, a) * 180) / Math.PI;
    }
  }
  return out;
}

/** rgb()/rgba() → 通道值；读不出来的返回 null。 */
export function parseColorText(text: string | null | undefined): { r: number; g: number; b: number; a: number } | null {
  const value = String(text ?? '').trim().toLowerCase();
  if (!value) return null;
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)\s*(?:[,/]\s*([\d.]+)\s*)?\)$/.exec(value);
  if (rgb) {
    return {
      r: Number(rgb[1]),
      g: Number(rgb[2]),
      b: Number(rgb[3]),
      a: rgb[4] == null ? 1 : Number(rgb[4]),
    };
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(value);
  if (hex) {
    let h = hex[1] ?? '';
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return {
      r: Number.parseInt(h.slice(0, 2), 16),
      g: Number.parseInt(h.slice(2, 4), 16),
      b: Number.parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  return null;
}

/** CIE76 ΔE（与 METHOD.md 的颜色公差同一口径）。 */
export function deltaE(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
): number {
  const lab = (c: { r: number; g: number; b: number }) => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const r = f(c.r);
    const g = f(c.g);
    const bl = f(c.b);
    const x = (r * 0.4124 + g * 0.3576 + bl * 0.1805) / 0.95047;
    const y = (r * 0.2126 + g * 0.7152 + bl * 0.0722) / 1.0;
    const z = (r * 0.0193 + g * 0.1192 + bl * 0.9505) / 1.08883;
    const t = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
    const fx = t(x);
    const fy = t(y);
    const fz = t(z);
    return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
  };
  const la = lab(a);
  const lb = lab(b);
  return Math.hypot(la.L - lb.L, la.a - lb.a, la.b - lb.b);
}

export interface Mounted {
  container: HTMLDivElement;
  root: DomRoot;
  unmount: () => Promise<void>;
}

/** 渲染到 jsdom（react-native-web 输出真实 DOM 与内联样式）。 */
export async function mount(node: ReactElement): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => {
    root.render(node);
  });
  return {
    container,
    root,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** 拨动假时钟（Reanimated / rAF 都在假时钟上）。 */
export async function advance(ms: number): Promise<void> {
  if (ms <= 0) return;
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

/** 找页面里第一处内联 style 属性包含 `needle` 的元素（Animated.View 都带内联 style）。 */
export function findByStyle(container: HTMLElement, needle: string): HTMLElement | null {
  const all = Array.from(container.querySelectorAll<HTMLElement>('[style]'));
  for (const el of all) {
    if (String(el.getAttribute('style') || '').includes(needle)) return el;
  }
  return null;
}

export function byTestId(container: HTMLElement, testId: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

export function channelOf(kase: MotionCase, key: string): ChannelSample[] | null {
  const channel = kase.channels.find((c) => c.key === key);
  return channel ? [...channel.samples] : null;
}

/** 公差：位置/尺寸 ≤2px、透明度 ≤0.03、缩放 ≤0.01（METHOD.md）。 */
export function toleranceFor(unit: string, kind?: 'scale' | 'rotate' | 'progress' | 'tx' | 'ty'): number {
  if (unit === 'opacity') return 0.03;
  if (kind === 'scale') return 0.01;
  if (kind === 'progress') return 0.03;
  if (kind === 'rotate') return 1; // 1°：旋转没有位置公差，取帧粒度以内的最小可见差
  return 2;
}

/**
 * 期望区间：采样点前后各一帧的期望值范围（帧粒度误差用区间吸收，不放宽数值公差）。
 * `unit` 只影响公差，具体数值由调用方传入。
 */
export function expectedInterval(
  samples: readonly ChannelSample[],
  t: number,
  pick: (value: NonNullable<ChannelSample['value']>) => number,
): { lo: number; hi: number } {
  const at = (time: number) => {
    // 采样点是离散的，区间端点用相邻采样线性插值，避免端点落空
    const first = samples[0]!;
    if (time <= first.t) return pick(first.value as never);
    const last = samples[samples.length - 1]!;
    if (time >= last.t) return pick(last.value as never);
    for (let i = 1; i < samples.length; i += 1) {
      const a = samples[i - 1]!;
      const b = samples[i]!;
      if (time <= b.t) {
        const r = b.t === a.t ? 0 : (time - a.t) / (b.t - a.t);
        return pick(a.value as never) + (pick(b.value as never) - pick(a.value as never)) * r;
      }
    }
    return pick(last.value as never);
  };
  const lo = Math.min(at(t - FRAME_MS), at(t), at(t + FRAME_MS));
  const hi = Math.max(at(t - FRAME_MS), at(t), at(t + FRAME_MS));
  return { lo, hi };
}

/** 断言：实际值落在期望区间 ± 公差内。 */
export function expectWithin(
  actual: number,
  interval: { lo: number; hi: number },
  tol: number,
  label: string,
): void {
  const inside = actual >= interval.lo - tol && actual <= interval.hi + tol;
  if (!inside) {
    throw new Error(
      `${label}：期望 ${interval.lo.toFixed(3)}~${interval.hi.toFixed(3)}（±${tol}），实际 ${actual.toFixed(3)}`,
    );
  }
}
