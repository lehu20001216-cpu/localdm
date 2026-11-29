import {
  ClipOp,
  PaintStyle,
  processTransform3d,
  Skia,
  TileMode,
  type SkCanvas,
  type SkPaint,
  type SkPath,
  type SkShader,
} from '@shopify/react-native-skia';
import { ballistic, bez, clamp01, drawEvents, drawSeal, eff, EvBuilder, R, SHAPE, type Ctx, type Ev } from './core';
import { stroked } from './stroke';

const HIT = 490;
const STOP = 90;
const D2R = Math.PI / 180;
const NS = 10;

type Pt = [number, number];

function perim(s: number): Pt {
  s = ((s % 400) + 400) % 400;
  const f = s % 100;
  const side = Math.floor(s / 100);
  return ([[f, 0], [100, f], [100 - f, 100], [0, 100 - f]] as Pt[])[side] as Pt;
}

/** 从中心向外的放射碎块（百分比坐标）：中心三角 + 外圈四边形，与设计演示同一算法 */
function radialShards(cx: number, cy: number, n: number) {
  const ss: number[] = [];
  const off = R(0, 400 / n);
  for (let i = 0; i < n; i++) ss.push(off + (i * 400) / n + R(-8, 8));
  const P = ss.map(perim);
  const M = P.map((p) => {
    const k = R(0.32, 0.55);
    return [cx + (p[0] - cx) * k, cy + (p[1] - cy) * k] as Pt;
  });
  const out: Pt[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    out.push([[cx, cy], M[i] as Pt, M[j] as Pt]);
    const poly: Pt[] = [M[i] as Pt, P[i] as Pt];
    const a = ss[i] as number;
    let b = ss[j] as number;
    if (b < a) b += 400;
    for (let c = Math.ceil(a / 100) * 100; c < b; c += 100) poly.push(perim(c));
    poly.push(P[j] as Pt, M[j] as Pt);
    out.push(poly);
  }
  return { out, P, M };
}

export interface IceData {
  ev: Ev;
  cracks: SkPath;
  polys: SkPath[];
  S: Float32Array; // 每块 12 个数：gx gy vx vy g k rx ry vr life s1 fade
  ox: number;
  oy: number;
  frost: SkPaint;
  glowLine: SkPaint;
  coreLine: SkPaint;
  edge: SkPaint;
  hi: SkPaint;
}

/** 冰：结霜 → 裂纹描出 → 顿帧 → 玻璃碎块 3D 翻滚就地下落 + 冰尘 */
export function buildIce(c: Ctx): { d: IceData; total: number } {
  const { w, h } = c;
  const cx = R(45, 55);
  const cy = R(40, 48);
  const { out, P, M } = radialShards(cx, cy, NS);
  const px = (p: Pt) => ({ x: (p[0] / 100) * w, y: (p[1] / 100) * h });
  const ox = (cx / 100) * w;
  const oy = (cy / 100) * h;

  const cp = Skia.PathBuilder.Make();
  M.forEach((m, i) => {
    cp.moveTo(ox, oy);
    cp.lineTo(px(m).x, px(m).y);
    cp.lineTo(px(P[i] as Pt).x, px(P[i] as Pt).y);
  });
  M.forEach((m, i) => (i === 0 ? cp.moveTo(px(m).x, px(m).y) : cp.lineTo(px(m).x, px(m).y)));
  cp.close();

  const polys = out.map((poly) => Skia.Path.Polygon(poly.map(px), true));
  const S: number[] = [];
  out.forEach((poly) => {
    const gx = poly.reduce((a, p) => a + p[0], 0) / poly.length;
    const gy = poly.reduce((a, p) => a + p[1], 0) / poly.length;
    const dx = gx - cx;
    const dy = gy - cy;
    const dd = Math.hypot(dx, dy) || 1;
    const v = R(50, 170) * c.K;
    const drag = 0.99;
    S.push(
      (gx / 100) * w, (gy / 100) * h, (dx / dd) * v, (dy / dd) * v - R(40, 110) * c.K, 1500 * c.K,
      -Math.log(drag) * 60, R(-320, 320), R(-320, 320), R(-90, 90), R(0.85, 1.1), 0.9, 0.45,
    );
  });

  const b = new EvBuilder(c.K);
  const dust = [b.color('#bdeaff'), b.color('#ffffff'), b.color('#d8f4ff'), b.color('#9EE6FF')];
  const e6 = b.color('#e6f8ff');
  for (let i = 0; i < 10; i++) {
    b.part({
      t0: 0, x: R(0.05, 0.95) * w, y: R(0.05, 0.95) * h, life: R(0.4, 0.7), size: R(2, 3.5), s0: 0.2, s1: 1.1,
      shape: SHAPE.star, ci: dust[0] as number, vr: 0,
    });
  }
  b.bloom(HIT, ox, oy, 90, dust[3] as number, 0.45, 5);
  b.ring(HIT, ox, oy, dust[2] as number, 0.5, 5);
  b.burst(HIT, ox, oy, 26, {
    shape: SHAPE.glow, ci: [dust[1] as number, dust[2] as number, dust[3] as number], v0: 80, v1: 420, up: -60, g: 240,
    drag: 0.96, z0: 1.4, z1: 2.8, l0: 0.6, l1: 1.2,
  });
  b.burst(HIT, ox, oy, 12, {
    shape: SHAPE.star, ci: e6, v0: 60, v1: 260, g: 120, drag: 0.95, z0: 2.5, z1: 4, l0: 0.6, l1: 1,
  });

  const mk = (css: string, width: number, mf: typeof c.mf.b2 | null, style: 'stroke' | 'fill') => {
    const p = Skia.Paint();
    p.setAntiAlias(true);
    if (style === 'stroke') stroked(p);
    else p.setStyle(PaintStyle.Fill);
    p.setColor(Skia.Color(css));
    p.setStrokeWidth(width);
    if (mf) p.setMaskFilter(mf);
    return p;
  };
  const frost = mk('#fff', 0, null, 'fill');
  frost.setShader(
    Skia.Shader.MakeRadialGradient(
      { x: w / 2, y: h * 0.45 },
      h * 0.62,
      [Skia.Color('rgba(190,235,255,.04)'), Skia.Color('rgba(200,240,255,.42)'), Skia.Color('rgba(240,252,255,.7)')],
      [0.2, 0.8, 1],
      TileMode.Clamp,
    ),
  );
  const hi = mk('#fff', 0, null, 'fill');
  const hiSh: SkShader = Skia.Shader.MakeLinearGradient(
    { x: 0, y: 0 },
    { x: w, y: h },
    [
      Skia.Color('rgba(255,255,255,.5)'), Skia.Color('rgba(190,235,255,.16)'), Skia.Color('rgba(190,235,255,0)'),
      Skia.Color('rgba(160,220,255,.12)'),
    ],
    [0, 0.28, 0.52, 0.8],
    TileMode.Clamp,
  );
  hi.setShader(hiSh);
  return {
    d: {
      ev: b.done(), cracks: cp.build(), polys, S: Float32Array.from(S), ox, oy, frost,
      glowLine: mk('#6fd0ff', 4, c.mf.b2, 'stroke'), coreLine: mk('#f4fcff', 1.2, null, 'stroke'),
      edge: mk('#ebfaff', 1.2, null, 'stroke'), hi,
    },
    total: Math.max(HIT + 1100, b.end()) + STOP,
  };
}

export function drawIce(canvas: SkCanvas, tm: number, c: Ctx, d: IceData) {
  'worklet';
  const { w, h } = c;
  const a = eff(tm, HIT, STOP);
  if (tm < HIT + STOP) {
    const stopping = tm >= HIT;
    drawSeal(canvas, c, 1, stopping, true);
    const f = clamp01(a / 520);
    d.frost.setAlphaf(f * f);
    canvas.drawRect(c.r.page, d.frost);
    const p = bez(0.2, 0.8, 0.2, 1, clamp01((a - 260) / 220));
    const part = p > 0 ? Skia.Path.Trim(d.cracks, 0, p, false) : null;
    if (part) {
      d.glowLine.setAlphaf(stopping ? 1 : 0.9);
      d.glowLine.setStrokeWidth(stopping ? 6 : 4);
      canvas.drawPath(part, d.glowLine);
      d.coreLine.setColor(stopping ? c.white : Float32Array.of(0.96, 0.99, 1, 1));
      canvas.drawPath(part, d.coreLine);
    }
  } else {
    const ta = (a - HIT) / 1000;
    const S = d.S;
    for (let i = 0; i < d.polys.length; i++) {
      const b = i * 12;
      const life = S[b + 9]!;
      if (ta >= life) continue;
      const k = ta / life;
      const m = ballistic(ta, S[b + 2]!, S[b + 3]!, S[b + 4]!, S[b + 5]!);
      const gx = S[b]!;
      const gy = S[b + 1]!;
      const fade = S[b + 11]!;
      const o = k < fade ? 1 : Math.max(0, 1 - (k - fade) / (1 - fade));
      const sc = 1 + (S[b + 10]! - 1) * k;
      canvas.save();
      canvas.concat(
        processTransform3d([
          { translateX: gx + m.x },
          { translateY: gy + m.y },
          { perspective: 900 },
          { rotateX: S[b + 6]! * ta * D2R },
          { rotateY: S[b + 7]! * ta * D2R },
          { rotate: S[b + 8]! * ta * D2R },
          { scale: sc },
          { translateX: -gx },
          { translateY: -gy },
        ]),
      );
      canvas.clipPath(d.polys[i]!, ClipOp.Intersect, true);
      drawSeal(canvas, c, o, false, true);
      d.hi.setAlphaf(o);
      canvas.drawRect(c.r.page, d.hi);
      d.edge.setAlphaf(o * 0.95);
      canvas.drawPath(d.polys[i]!, d.edge);
      canvas.restore();
    }
  }
  drawEvents(canvas, a, c, d.ev);
}
