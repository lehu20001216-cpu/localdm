import { BlendMode, ClipOp, Skia, type SkCanvas, type SkPaint } from '@shopify/react-native-skia';
import { drawEvents, drawSeal, EvBuilder, pick, R, SHAPE, type Ctx, type Ev } from './core';
import { stroked } from './stroke';

const T = 1200;
const N = 16;

export interface FireData {
  ev: Ev;
  char: SkPaint;
  g3: SkPaint;
  g2: SkPaint;
  core: SkPaint;
}

/** 火烧：锯齿燃烧线从左下推进，线以下的封页被裁掉，线上叠焦边/橙光/亮芯，线上飘火星和灰 */
export function buildFire(c: Ctx): { d: FireData; total: number } {
  const b = new EvBuilder(c.K);
  const sparks = [b.color('#ffd27a'), b.color('#ff9a3a'), b.color('#ff6a1f')];
  const ash = b.color('rgba(60,48,42,.92)');
  const bloom = b.color('#ff7a2a');
  const lineY = (x: number, tt: number) => {
    const e = tt < 0.12 ? (tt * tt) / 0.24 : (tt - 0.06) / 0.94;
    return 108 - 145 * Math.min(1, e) + (22 * (x - 50)) / 50;
  };
  const place = (t0: number) => {
    for (let i = 0; i < 12; i++) {
      const x = R(0, 100);
      const y = lineY(x, t0 / T);
      if (y > 0 && y < 100) return { x: (x / 100) * c.w, y: (y / 100) * c.h };
    }
    return null;
  };
  b.bloom(0, 0, c.h, 140, bloom, 0.6, 3);
  for (let i = 0; i < 50; i++) {
    const t0 = R(0, T * 0.97);
    const p = place(t0);
    if (!p) continue;
    b.part({
      t0, ...p, vx: R(-40, 40) * c.K, vy: R(-200, -70) * c.K, g: -80 * c.K, drag: 0.99,
      life: R(0.6, 1.2), size: R(1.6, 3.2), s1: 0.2, shape: SHAPE.glow, ci: pick(sparks), vr: 0,
    });
  }
  for (let i = 0; i < 14; i++) {
    const t0 = R(0, T * 0.85);
    const p = place(t0);
    if (!p) continue;
    b.part({
      t0, ...p, vx: R(-25, 25), vy: R(-90, -40) * c.K, g: -30, life: 1.1, size: R(4, 7), s1: 0.5,
      shape: SHAPE.flake, ci: ash,
    });
  }
  const lay = (css: string, w: number, mf: typeof c.mf.b3 | null, plus: boolean) => {
    const p = Skia.Paint();
    p.setAntiAlias(true);
    stroked(p);
    p.setColor(Skia.Color(css));
    p.setStrokeWidth(w);
    if (mf) p.setMaskFilter(mf);
    if (plus) p.setBlendMode(BlendMode.Plus);
    return p;
  };
  return {
    d: {
      ev: b.done(),
      char: lay('rgba(30,8,3,.95)', 14, c.mf.b3, false),
      g3: lay('#ff3d00', 26, c.mf.b14, true),
      g2: lay('#ff8a2a', 8, c.mf.b3, true),
      core: lay('#fff1c4', 2.4, null, true),
    },
    total: Math.max(T + 200, b.end()),
  };
}

export function drawFire(canvas: SkCanvas, tm: number, c: Ctx, d: FireData) {
  'worklet';
  const { w, h } = c;
  if (tm < T) {
    const tt = tm / T;
    const e = tt < 0.12 ? (tt * tt) / 0.24 : (tt - 0.06) / 0.94;
    const base = 108 - 145 * e;
    const s = tm / 1000;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i <= N; i++) {
      const y =
        base + (22 * (i * 100 / N - 50)) / 50 + Math.sin(i * 1.7 + s * 9) * 2.8 + Math.sin(i * 3.3 - s * 14) * 1.8 +
        Math.sin(i * 0.7 + s * 5) * 2;
      xs.push((i * w) / N);
      ys.push((y / 100) * h);
    }
    const clip = Skia.PathBuilder.Make();
    clip.moveTo(0, -0.05 * h);
    clip.lineTo(w, -0.05 * h);
    for (let i = N; i >= 0; i--) clip.lineTo(xs[i]!, Math.max(-0.05 * h, Math.min(1.05 * h, ys[i]!)));
    clip.close();
    canvas.save();
    canvas.clipPath(clip.build(), ClipOp.Intersect, true);
    drawSeal(canvas, c, 1, false, true);
    canvas.restore();

    const line = Skia.PathBuilder.Make();
    let started = false;
    for (let i = 0; i <= N; i++) {
      const y = ys[i]!;
      if (y < -0.02 * h || y > 1.04 * h) continue;
      if (started) line.lineTo(xs[i]!, y);
      else {
        line.moveTo(xs[i]!, y);
        started = true;
      }
    }
    if (started) {
      const path = line.build();
      canvas.save();
      canvas.translate(0, -2);
      canvas.drawPath(path, d.char);
      canvas.restore();
      canvas.drawPath(path, d.g3);
      canvas.drawPath(path, d.g2);
      canvas.drawPath(path, d.core);
    }
  }
  drawEvents(canvas, tm, c, d.ev);
}
