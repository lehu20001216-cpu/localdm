import { BlendMode, ClipOp, Skia, TileMode, type SkCanvas, type SkPaint, type SkShader } from '@shopify/react-native-skia';
import { bez, clamp01, drawEvents, drawSeal, eff, EvBuilder, glowAt, pick, R, SHAPE, type Ctx, type Ev } from './core';
import { alpha as designAlpha } from '../../theme/design';
import { APP_COLORS } from '../../theme/appColors';

const HIT = 380;
const STOP = 80;
const HOLE = 700;
const L2D = 180 / Math.PI;

export interface MeteorData {
  ev: Ev;
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  ang: number;
  maxR: number;
  trailL: number;
  trail: SkPaint;
  trail2: SkPaint;
  head: SkShader;
  headFar: SkShader;
  rimCols: Float32Array[];
  rim: SkPaint;
}

/** 流星：带拖尾的流星撞向中心 → 顿帧 → 冲击波 + 火花 → 以撞击点为圆心烧穿圆洞，洞边熔边 + 焦黑外圈 */
export function buildMeteor(c: Ctx): { d: MeteorData; total: number } {
  const { w, h, pad } = c;
  const sx = w + pad * 0.9;
  const sy = -pad * 0.9;
  const ex = c.cx + R(-12, 12);
  const ey = c.cy + R(-14, 10);
  const ang = Math.atan2(ey - sy, ex - sx);
  const maxR = Math.hypot(Math.max(ex, w - ex), Math.max(ey, h - ey)) + 30;
  const trailL = h * 0.6;

  const b = new EvBuilder(c.K);
  const trailCols = [b.color(APP_COLORS.tintC9B8FF), b.color(APP_COLORS.white), b.color(APP_COLORS.tintFFD27A)];
  const sparkCols = [b.color(APP_COLORS.white), b.color(APP_COLORS.tintE3D9FF), b.color(APP_COLORS.tintFFD27A), b.color(APP_COLORS.tintFFB36B)];
  const bloomC = b.color(APP_COLORS.tintD6C8FF);
  const ringC = b.color(APP_COLORS.tintECE6FF);
  const holeCols = [b.color(APP_COLORS.tintFFD08A), b.color(APP_COLORS.tintFF8A3A), b.color(APP_COLORS.white)];

  for (let t = 0; t < HIT; t += 16) {
    const p = bez(0.6, 0, 0.95, 0.55, t / HIT);
    b.part({
      t0: t, x: sx + (ex - sx) * p, y: sy + (ey - sy) * p, vx: R(-30, 30) - Math.cos(ang) * 60,
      vy: R(-30, 30) - Math.sin(ang) * 60, life: R(0.3, 0.6), size: R(1.5, 3), s1: 0.2, shape: SHAPE.glow,
      ci: pick(trailCols), vr: 0,
    });
  }
  b.bloom(HIT, ex, ey, 120, bloomC, 0.4, 6);
  b.ring(HIT, ex, ey, ringC, 0.6, 7);
  b.burst(HIT, ex, ey, 34, {
    shape: SHAPE.spark, ci: sparkCols, v0: 420, v1: 1000, g: 520, drag: 0.975, z0: 0, z1: 0, l0: 0.4, l1: 0.8,
    len: [26, 44], thick: 2.2,
  });
  let placed = 0;
  for (let i = 0; i < 80 && placed < 26; i++) {
    const t0 = HIT + R(0, HOLE);
    const e = 1 - Math.pow(1 - (t0 - HIT) / HOLE, 3);
    const rr = e * maxR + 4;
    const a = R(0, Math.PI * 2);
    const x = ex + Math.cos(a) * rr;
    const y = ey + Math.sin(a) * rr;
    if (x < 0 || x > w || y < 0 || y > h) continue;
    placed++;
    b.part({
      t0, x, y, vx: Math.cos(a) * R(20, 60) * c.K, vy: Math.sin(a) * R(20, 60) * c.K - 40, g: -60,
      life: R(0.4, 0.8), size: R(1.4, 2.8), s1: 0.2, shape: SHAPE.glow, ci: pick(holeCols), vr: 0,
    });
  }

  const col = (s: string) => Skia.Color(s);
  const trail = Skia.Paint();
  trail.setAntiAlias(true);
  trail.setBlendMode(BlendMode.Plus);
  trail.setMaskFilter(c.mf.b3);
  trail.setShader(
    Skia.Shader.MakeLinearGradient(
      { x: -trailL, y: 0 }, { x: 0, y: 0 },
      [col(designAlpha(APP_COLORS.tint8D6BFF, 0)), col(designAlpha(APP_COLORS.tint8D6BFF, .25)), col(designAlpha(APP_COLORS.tintC9B8FF, .8)), col(APP_COLORS.white)],
      [0, 0.4, 0.85, 1], TileMode.Clamp,
    ),
  );
  const trail2 = Skia.Paint();
  trail2.setAntiAlias(true);
  trail2.setBlendMode(BlendMode.Plus);
  trail2.setShader(
    Skia.Shader.MakeLinearGradient({ x: -trailL * 0.6, y: 0 }, { x: 0, y: 0 }, [col(designAlpha(APP_COLORS.white, 0)), col(APP_COLORS.white)], null, TileMode.Clamp),
  );
  const mkGlow = (colors: string[], pos: number[]) =>
    Skia.Shader.MakeRadialGradient({ x: 0, y: 0 }, 1, colors.map(col), pos, TileMode.Clamp);
  const rim = Skia.Paint();
  rim.setAntiAlias(true);
  return {
    d: {
      ev: b.done(), sx, sy, ex, ey, ang, maxR, trailL, trail, trail2,
      head: mkGlow([APP_COLORS.white, APP_COLORS.tintD9CCFF, designAlpha(APP_COLORS.tintA082FF, .5), designAlpha(APP_COLORS.tintA082FF, 0)], [0, 0.18, 0.45, 1]),
      headFar: mkGlow([designAlpha(APP_COLORS.tint785AFF, .35), designAlpha(APP_COLORS.tint785AFF, 0)], [0, 1]),
      rimCols: [
        designAlpha(APP_COLORS.white, 0), designAlpha(APP_COLORS.white, .95), APP_COLORS.tintFFD08A, APP_COLORS.tintFF6A1F, designAlpha(APP_COLORS.tint3C0E04, .9), designAlpha(APP_COLORS.tint1E0804, .55),
        designAlpha(APP_COLORS.tint1E0804, 0),
      ].map(col),
      rim,
    },
    total: Math.max(HIT + HOLE + 100, b.end()) + STOP,
  };
}

export function drawMeteor(canvas: SkCanvas, tm: number, c: Ctx, d: MeteorData) {
  'worklet';
  const a = eff(tm, HIT, STOP);
  const full = tm < HIT + STOP;
  if (full) {
    drawSeal(canvas, c, 1, tm >= HIT);
  } else {
    const t = clamp01((a - HIT) / HOLE);
    if (t < 1) {
      const rr = (1 - Math.pow(1 - t, 3)) * d.maxR + 4;
      const hole = Skia.PathBuilder.Make().addCircle(d.ex, d.ey, rr).build();
      canvas.save();
      canvas.clipPath(hole, ClipOp.Difference, true);
      drawSeal(canvas, c, 1, false);
      canvas.restore();
      // 熔边：白 - 金 - 橙 - 焦黑，只画在页面范围内
      const R2 = rr + 34;
      const pos = [rr - 5, rr - 1, rr + 2, rr + 6, rr + 11, rr + 20, rr + 34].map((v) => Math.max(0, v / R2));
      d.rim.setShader(Skia.Shader.MakeRadialGradient({ x: d.ex, y: d.ey }, R2, d.rimCols, pos, TileMode.Clamp));
      canvas.save();
      canvas.clipRect(c.r.page, ClipOp.Intersect, true);
      canvas.drawPaint(d.rim);
      canvas.restore();
    }
  }
  if (tm < HIT) {
    const p = bez(0.6, 0, 0.95, 0.55, tm / HIT);
    const hx = d.sx + (d.ex - d.sx) * p;
    const hy = d.sy + (d.ey - d.sy) * p;
    canvas.save();
    canvas.translate(hx, hy);
    canvas.rotate(d.ang * L2D, 0, 0);
    canvas.drawRect(Skia.XYWHRect(-d.trailL, -5, d.trailL, 10), d.trail);
    canvas.drawRect(Skia.XYWHRect(-d.trailL * 0.6, -1.5, d.trailL * 0.6, 3), d.trail2);
    canvas.restore();
    glowAt(canvas, c, d.headFar, hx, hy, 105, 1);
    glowAt(canvas, c, d.head, hx, hy, 46, 1);
  }
  drawEvents(canvas, a, c, d.ev);
}
