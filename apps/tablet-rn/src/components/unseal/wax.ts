import {
  ClipOp,
  processTransform3d,
  Skia,
  TileMode,
  type SkCanvas,
  type SkPaint,
} from '@shopify/react-native-skia';
import { bez, clamp01, drawEvents, drawSeal, eff, EvBuilder, glowAt, R, SHAPE, type Ctx, type Ev } from './core';

const HIT = 300;
const STOP = 90;
const DOOR = 860;

export interface WaxData {
  ev: Ev;
  edgeL: SkPaint;
  edgeR: SkPaint;
  layer: SkPaint;
  glowSh: Ev['gl'][number];
}

/** 蜡封：火漆鼓胀 → 顿帧 → 金色泛光 + 金粉 + 四芒星 → 封页从中线两扇门 3D 翻开，中缝金光 */
export function buildWax(c: Ctx): { d: WaxData; total: number } {
  const b = new EvBuilder(c.K);
  const gold = [b.color('#fff4d0'), b.color('#f7e1a1'), b.color('#e8c26a'), b.color('#ffcf6a')];
  const star = b.color('#fff0c0');
  const ringC = b.color('#f7e1a1');
  const { cx, cy } = c;
  b.bloom(HIT, cx, cy, 150, gold[3] as number, 0.5, 4);
  b.ring(HIT, cx, cy, ringC, 0.6, 6);
  b.burst(HIT, cx, cy, 44, {
    shape: SHAPE.glow, ci: gold, v0: 180, v1: 720, up: -150, g: 560, drag: 0.985, z0: 1.5, z1: 3.4, l0: 0.7, l1: 1.3,
  });
  b.burst(HIT, cx, cy, 16, {
    shape: SHAPE.star, ci: star, v0: 120, v1: 420, up: -80, g: 300, drag: 0.97, z0: 2.5, z1: 4.5, l0: 0.6, l1: 1.1,
    vr: R(-200, 200),
  });
  const edge = (x0: number, x1: number, a0: number, a1: number) => {
    const p = Skia.Paint();
    p.setShader(
      Skia.Shader.MakeLinearGradient(
        { x: x0, y: 0 }, { x: x1, y: 0 },
        [Skia.Color(`rgba(255,220,150,${a0})`), Skia.Color(`rgba(255,220,150,${a1})`)], null, TileMode.Clamp,
      ),
    );
    return p;
  };
  const w = c.w;
  return {
    d: {
      ev: b.done(),
      edgeL: edge(w * 0.46, w * 0.5, 0, 0.65),
      edgeR: edge(w * 0.5, w * 0.54, 0.65, 0),
      layer: Skia.Paint(),
      glowSh: (b.gl[3] as Ev['gl'][number]),
    },
    total: Math.max(HIT + DOOR + 200, b.end()) + STOP,
  };
}

export function drawWax(canvas: SkCanvas, tm: number, c: Ctx, d: WaxData) {
  'worklet';
  const { w, h, cx, cy } = c;
  const a = eff(tm, HIT, STOP);
  if (tm < HIT + STOP) {
    const stopping = tm >= HIT;
    const u = bez(0.5, 0, 0.75, 0, clamp01(a / HIT));
    drawSeal(canvas, c, 1, stopping, false);
    const ws = c.r.waxDst.width;
    glowAt(canvas, c, d.glowSh, cx, cy, ws * (0.5 + 0.35 * u) * (1 + 0.38 * u), 0.8 * u);
    canvas.save();
    canvas.translate(cx, cy);
    canvas.rotate(-9 * u, 0, 0);
    canvas.scale(1 + 0.38 * u, 1 + 0.38 * u);
    canvas.translate(-cx, -cy);
    const br = 1 + 0.7 * u;
    d.layer.setColorFilter(
      Skia.ColorFilter.MakeMatrix([br, 0, 0, 0, 0, 0, br, 0, 0, 0, 0, 0, br, 0, 0, 0, 0, 0, 1, 0]),
    );
    canvas.drawImageRect(c.wax, c.r.waxSrc, c.r.waxDst, d.layer);
    canvas.restore();
  } else {
    const u = clamp01((a - HIT) / DOOR);
    const p = bez(0.4, 0, 0.15, 1, u);
    const ang = (122 * p * Math.PI) / 180;
    const op = p < 0.65 ? 1 : 1 - (p - 0.65) / 0.35;
    const seam = clamp01(1 - (a - HIT) / 600);
    for (let side = 0; side < 2; side++) {
      const left = side === 0;
      const hx = left ? 0 : w;
      d.layer.setAlphaf(op);
      d.layer.setColorFilter(null);
      canvas.saveLayer(d.layer);
      canvas.concat(
        processTransform3d([
          { translateX: hx },
          { translateY: h / 2 },
          { perspective: 1100 },
          { rotateY: left ? -ang : ang },
          { translateX: -hx },
          { translateY: -h / 2 },
        ]),
      );
      canvas.clipRect(Skia.XYWHRect(left ? 0 : w / 2, 0, w / 2, h), ClipOp.Intersect, true);
      drawSeal(canvas, c, 1, false, true);
      const e = left ? d.edgeL : d.edgeR;
      e.setAlphaf(seam);
      canvas.drawRect(Skia.XYWHRect(left ? w * 0.46 : w * 0.5, 0, w * 0.04, h), e);
      canvas.restore();
    }
  }
  drawEvents(canvas, a, c, d.ev);
}
