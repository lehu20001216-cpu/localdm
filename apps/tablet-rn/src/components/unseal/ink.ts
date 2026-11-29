import { ClipOp, PaintStyle, Skia, type SkCanvas, type SkPaint, type SkPath } from '@shopify/react-native-skia';
import { bez, clamp01, drawEvents, drawSeal, EvBuilder, SHAPE, type Ctx, type Ev } from './core';

const T_MAIN = 640;
const T_FADE_AT = 590;
const T_FADE = 480;
const BURST = 170;

const BLOB = 'M0-30C10-31 13-22 22-22S33-12 30-2 36 14 26 20 16 33 4 30-8 36-16 28-32 24-30 12-38-2-28-10-26-26-14-26-8-29 0-30Z';
const B2 = 'M0-9C6-9 9-4 8 2S4 10-1 9-9 6-8 0-5-9 0-9Z';
const B3 = 'M0-7C5-7 7-3 6 2S2 8-1 7-7 4-6-1-4-7 0-7Z';

export interface InkData {
  ev: Ev;
  blob: SkPath;
  b2: SkPath;
  b3: SkPath;
  ink: SkPaint;
  halo: SkPaint;
  layer: SkPaint;
}

/** 墨：墨团晕开 + 金色晕边 → 墨滴飞溅 → 整体淡出 */
export function buildInk(c: Ctx): { d: InkData; total: number } {
  const b = new EvBuilder(c.K);
  const dark = b.color('#0b0507');
  const gold = b.color('#e8c26a');
  const ringC = b.color('rgba(217,178,111,.9)');
  b.burst(BURST, c.cx, c.cy, 22, {
    shape: SHAPE.drop, ci: dark, v0: 300, v1: 700, up: -80, g: 1000, drag: 0.99, z0: 3, z1: 7, l0: 0.6, l1: 1,
  });
  b.burst(BURST, c.cx, c.cy, 10, {
    shape: SHAPE.star, ci: gold, v0: 80, v1: 260, g: 60, drag: 0.95, z0: 2, z1: 3.5, l0: 0.6, l1: 1,
  });
  b.ring(BURST, c.cx, c.cy, ringC, 0.9, 5);
  const path = (s: string) => Skia.Path.MakeFromSVGString(s) ?? Skia.Path.Make();
  const ink = Skia.Paint();
  ink.setAntiAlias(true);
  ink.setColor(Skia.Color('#0b0507'));
  const halo = Skia.Paint();
  halo.setAntiAlias(true);
  halo.setStyle(PaintStyle.Stroke);
  halo.setStrokeWidth(0.6);
  halo.setColor(Skia.Color('rgba(232,194,106,.85)'));
  return {
    d: { ev: b.done(), blob: path(BLOB), b2: path(B2), b3: path(B3), ink, halo, layer: Skia.Paint() },
    total: Math.max(T_FADE_AT + T_FADE + 60, b.end()),
  };
}

export function drawInk(canvas: SkCanvas, tm: number, c: Ctx, d: InkData) {
  'worklet';
  const { w, h, cx, cy } = c;
  if (tm < T_FADE_AT + T_FADE) {
    const f = clamp01((tm - T_FADE_AT) / T_FADE);
    const fe = f * f;
    d.layer.setAlphaf(1 - fe);
    canvas.save();
    canvas.translate(w / 2, h / 2);
    canvas.scale(1 + 0.035 * fe, 1 + 0.035 * fe);
    canvas.translate(-w / 2, -h / 2);
    canvas.saveLayer(d.layer);
    canvas.clipRect(c.r.page, ClipOp.Intersect, true);
    drawSeal(canvas, c, 1, false, true);
    const ease = (t: number) => bez(0.15, 0.75, 0.25, 1, clamp01(t));
    const U = (0.7 * w) / 100;
    canvas.save();
    canvas.translate(cx, cy);
    canvas.scale(U, U);
    const pm = ease(tm / T_MAIN);
    const ph = ease(tm / 700);
    canvas.save();
    canvas.rotate(26 * ph, 0, 0);
    canvas.scale(2.85 * ph, 2.85 * ph);
    d.halo.setAlphaf(1 - ph);
    canvas.drawPath(d.blob, d.halo);
    canvas.restore();
    canvas.save();
    canvas.rotate(26 * pm, 0, 0);
    canvas.scale(2.7 * pm, 2.7 * pm);
    canvas.drawPath(d.blob, d.ink);
    canvas.restore();
    const s2 = ease((tm - 100) / 460) * 1.9;
    const s3 = ease((tm - 170) / 460) * 1.9;
    canvas.save();
    canvas.translate(-26, 18);
    canvas.scale(s2, s2);
    canvas.drawPath(d.b2, d.ink);
    canvas.restore();
    canvas.save();
    canvas.translate(24, -22);
    canvas.scale(s3, s3);
    canvas.drawPath(d.b3, d.ink);
    canvas.restore();
    canvas.restore();
    canvas.restore();
    canvas.restore();
  }
  drawEvents(canvas, tm, c, d.ev);
}
