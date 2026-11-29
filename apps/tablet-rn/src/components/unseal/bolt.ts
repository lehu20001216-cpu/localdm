import { BlendMode, ClipOp, Skia, TileMode, type SkCanvas, type SkPaint, type SkPath } from '@shopify/react-native-skia';
import { bez, clamp01, drawEvents, drawSeal, eff, EvBuilder, pick, R, SHAPE, type Ctx, type Ev } from './core';
import { stroked } from './stroke';

const HIT = 260;
const STOP = 90;
const DUR = 760;

export interface BoltData {
  ev: Ev;
  bolt: SkPath;
  branches: SkPath[];
  left: SkPath;
  right: SkPath;
  layers: SkPaint[];
  branch: SkPaint;
  dim: SkPaint;
  flash: SkPaint;
  layer: SkPaint;
}

/** 雷：压暗 → 闪电劈下 → 白闪 → 顿帧 → 封页沿闪电路径裂成两半弹开 + 电火花 */
export function buildBolt(c: Ctx): { d: BoltData; total: number } {
  const { w, h, pad } = c;
  const split: [number, number][] = [];
  let x = R(42, 58);
  for (let i = 0; i <= 8; i++) {
    split.push([(Math.max(18, Math.min(82, x)) / 100) * w, (i * 12.5 * h) / 100]);
    x += R(-13, 13);
  }
  const sx0 = (split[0] as [number, number])[0];
  const pts: [number, number][] = [];
  let tx = sx0 + R(-80, 80);
  const n = 5;
  for (let i = 0; i < n; i++) {
    pts.push([tx, -pad + (i * pad) / n]);
    tx += (sx0 - tx) / (n - i) + R(-22, 22);
  }
  pts.push(...split);
  const poly = (p: [number, number][]) => {
    const pb = Skia.PathBuilder.Make();
    p.forEach(([px, py], i) => (i === 0 ? pb.moveTo(px, py) : pb.lineTo(px, py)));
    return pb;
  };
  const branches = [0, 1, 2].map((k) => {
    const s = pick(split.slice(2, 7));
    const dir = k % 2 ? 1 : -1;
    return poly([
      [s[0], s[1]],
      [s[0] + dir * R(30, 50), s[1] + R(15, 30)],
      [s[0] + dir * R(55, 90), s[1] + R(40, 70)],
    ]).build();
  });
  const left = poly([[0, 0], ...split, [0, h]]).close().build();
  const right = poly([[w, 0], [w, h], ...split.slice().reverse()]).close().build();

  const b = new EvBuilder(c.K);
  const blues = [b.color('#cfe8ff'), b.color('#7cc4ff'), b.color('#ffffff')];
  for (let i = 0; i < 26; i++) {
    const s = pick(split);
    b.part({
      t0: HIT, x: s[0], y: s[1], vx: R(-460, 460) * c.K, vy: R(-280, 200) * c.K, g: 520 * c.K, drag: 0.97,
      life: R(0.3, 0.6), size: R(18, 32), aux: 1.8, shape: SHAPE.spark, ci: pick(blues),
    });
  }
  for (let i = 0; i < 14; i++) {
    const s = pick(split);
    b.part({
      t0: HIT, x: s[0], y: s[1], vx: R(-40, 40), vy: R(-40, 40), life: R(0.4, 0.8), size: R(1.5, 3), s1: 0.3,
      shape: SHAPE.glow, ci: blues[1] as number, vr: 0,
    });
  }

  const lay = (css: string, width: number, mf: typeof c.mf.b3 | null) => {
    const p = Skia.Paint();
    p.setAntiAlias(true);
    stroked(p);
    p.setBlendMode(BlendMode.Plus);
    p.setColor(Skia.Color(css));
    p.setStrokeWidth(width);
    if (mf) p.setMaskFilter(mf);
    return p;
  };
  // 压暗 / 白闪：页面范围内满强度，向画布边缘淡出，避免露出画布矩形的边
  const falloff = (css: string) => {
    const p = Skia.Paint();
    const R1 = Math.hypot(w / 2 + pad, h / 2 + pad);
    const inner = Math.hypot(w / 2, h / 2) / R1;
    p.setShader(
      Skia.Shader.MakeRadialGradient(
        { x: w / 2, y: h / 2 }, R1,
        [Skia.Color(css), Skia.Color(css), Skia.Color(css.replace(/[\d.]+\)$/, '0)'))], [0, inner, 1], TileMode.Clamp,
      ),
    );
    return p;
  };
  return {
    d: {
      ev: b.done(), bolt: poly(pts).build(), branches, left, right,
      layers: [lay('#2f7dff', 28, c.mf.b14), lay('#5ab0ff', 12, c.mf.b5), lay('#bfe2ff', 5, c.mf.b2), lay('#ffffff', 2.4, null)],
      branch: lay('#cfe8ff', 1.6, c.mf.b2), dim: falloff('rgba(2,4,14,.66)'), flash: falloff('rgba(244,250,255,.95)'),
      layer: Skia.Paint(),
    },
    total: Math.max(HIT + DUR + 40, b.end()) + STOP,
  };
}

export function drawBolt(canvas: SkCanvas, tm: number, c: Ctx, d: BoltData) {
  'worklet';
  const { w, h } = c;
  const a = eff(tm, HIT, STOP);
  const after = Math.max(0, a - HIT);
  const dimA = a < 160 ? clamp01(a / 160) : 1 - clamp01((after - 220) / 480);

  if (tm < HIT + STOP) {
    drawSeal(canvas, c, 1, tm >= HIT, true);
  } else {
    const u = clamp01(after / DUR);
    const p = bez(0.2, 0.8, 0.3, 1, u);
    const op = p < 0.55 ? 1 : 1 - (p - 0.55) / 0.45;
    if (op > 0) {
      for (let side = 0; side < 2; side++) {
        const left = side === 0;
        d.layer.setAlphaf(op);
        canvas.save();
        canvas.translate(w / 2 + (left ? -1 : 1) * w * 0.42 * p, h / 2 + h * (left ? 0.06 : 0.05) * p);
        canvas.rotate((left ? -9 : 8) * p, 0, 0);
        canvas.translate(-w / 2, -h / 2);
        canvas.saveLayer(d.layer);
        canvas.clipPath(left ? d.left : d.right, ClipOp.Intersect, true);
        drawSeal(canvas, c, 1, false, true);
        canvas.restore();
        canvas.restore();
      }
    }
  }

  const bg = a < HIT ? 1 : 1 - clamp01((after - 120) / 360);
  if (dimA > 0) {
    d.dim.setAlphaf(dimA);
    canvas.drawRect(Skia.XYWHRect(-c.pad, -c.pad, w + 2 * c.pad, h + 2 * c.pad), d.dim);
  }
  const g = clamp01((a - 160) / 100);
  if (g > 0 && bg > 0) {
    const part = Skia.Path.Trim(d.bolt, 0, g, false);
    if (part) {
      for (let i = 0; i < d.layers.length; i++) {
        d.layers[i]!.setAlphaf(bg);
        canvas.drawPath(part, d.layers[i]!);
      }
    }
    if (a >= HIT) {
      d.branch.setAlphaf(bg);
      for (let i = 0; i < d.branches.length; i++) canvas.drawPath(d.branches[i]!, d.branch);
    }
  }
  if (a >= HIT) {
    const fu = clamp01(after / 240);
    const fo = fu < 0.25 ? 1 : 1 - (fu - 0.25) / 0.75;
    if (fo > 0) {
      d.flash.setAlphaf(fo);
      canvas.drawRect(Skia.XYWHRect(-c.pad, -c.pad, w + 2 * c.pad, h + 2 * c.pad), d.flash);
    }
  }
  drawEvents(canvas, a, c, d.ev);
}
