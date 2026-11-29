import {
  BlendMode,
  BlurStyle,
  ClipOp,
  FontStyle,
  PaintStyle,
  Skia,
  TileMode,
  type SkCanvas,
  type SkImage,
  type SkPaint,
} from '@shopify/react-native-skia';
import { PixelRatio } from 'react-native';
import type { Ctx, Paints } from './core';
import { stroked } from './stroke';

const WAX_PATH =
  'M50 4c7 0 9 5 15 6s11-2 15 3 0 10 4 15 9 7 8 13-6 7-6 13 5 10 1 15-10 3-14 7-4 11-11 12-10-4-16-4-11 6-16 2-2-10-6-14-12-4-13-11 5-9 4-15-7-9-3-14 10-2 14-6 3-11 9-13 9 1 15 1 7-5 14-5z';

const paint = (f?: (p: SkPaint) => void) => {
  const p = Skia.Paint();
  p.setAntiAlias(true);
  f?.(p);
  return p;
};

export function makePaints(): Paints {
  const b = 1.9;
  return {
    img: paint(),
    bright: paint((p) =>
      p.setColorFilter(Skia.ColorFilter.MakeMatrix([b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, b, 0, 0, 0, 0, 0, 1, 0])),
    ),
    fill: paint(),
    line: paint(stroked),
    addGlow: paint((p) => p.setBlendMode(BlendMode.Plus)),
    addLine: paint((p) => {
      stroked(p);
      p.setBlendMode(BlendMode.Plus);
    }),
    ringGlow: paint((p) => {
      stroked(p);
      p.setBlendMode(BlendMode.Plus);
      p.setMaskFilter(Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 5, true));
    }),
  };
}

export const blurFilters = () => ({
  b2: Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 2, true),
  b3: Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 3, true),
  b5: Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 5, true),
  b14: Skia.MaskFilter.MakeBlur(BlurStyle.Normal, 14, true),
});

function snapshot(w: number, h: number, draw: (c: SkCanvas) => void) {
  const surface = Skia.Surface.Make(w, h) ?? Skia.Surface.MakeOffscreen(w, h);
  if (!surface) return null;
  draw(surface.getCanvas());
  surface.flush();
  return surface.makeImageSnapshot();
}

/** 用 Skia 重画封页：深色纸面 + 金细框；火漆印单独成图（蜡封特效要单独放大） */
export function makeSealImages(w: number, h: number, paperColor: string): { paper: SkImage; wax: SkImage; ws: number } | null {
  const pr = Math.min(2, PixelRatio.get());
  const ws = Math.round(w * 0.27);
  const paper = snapshot(Math.ceil(w * pr), Math.ceil(h * pr), (c) => {
    c.scale(pr, pr);
    c.clipRRect(Skia.RRectXY(Skia.XYWHRect(0, 0, w, h), 4, 4), ClipOp.Intersect, true);
    c.drawPaint(paint((p) => p.setColor(Skia.Color(paperColor))));
    c.drawRect(
      Skia.XYWHRect(0, 0, w, h),
      paint((p) =>
        p.setShader(
          Skia.Shader.MakeRadialGradient(
            { x: w / 2, y: h * 0.42 },
            Math.max(w, h) * 0.75,
            [Skia.Color('rgba(0,0,0,0)'), Skia.Color('rgba(0,0,0,.4)')],
            [0.35, 1],
            TileMode.Clamp,
          ),
        ),
      ),
    );
    c.drawRRect(
      Skia.RRectXY(Skia.XYWHRect(w * 0.045, h * 0.045, w * 0.91, h * 0.91), 2, 2),
      paint((p) => {
        p.setStyle(PaintStyle.Stroke);
        p.setStrokeWidth(1);
        p.setColor(Skia.Color('rgba(217,178,111,.32)'));
      }),
    );
  });
  const wax = snapshot(Math.ceil(ws * pr), Math.ceil(ws * pr), (c) => {
    c.scale((ws * pr) / 100, (ws * pr) / 100);
    const blob = Skia.Path.MakeFromSVGString(WAX_PATH);
    if (blob) {
      c.drawPath(
        blob,
        paint((p) =>
          p.setShader(
            Skia.Shader.MakeRadialGradient(
              { x: 38, y: 32 },
              75,
              [Skia.Color('#d4554a'), Skia.Color('#8e2228'), Skia.Color('#4c0d12')],
              [0, 0.55, 1],
              TileMode.Clamp,
            ),
          ),
        ),
      );
    }
    c.drawCircle(50, 50, 27, paint((p) => {
      p.setStyle(PaintStyle.Stroke);
      p.setStrokeWidth(3);
      p.setColor(Skia.Color('rgba(0,0,0,.28)'));
    }));
    try {
      const tf = Skia.FontMgr.System().matchFamilyStyle('PingFang SC', FontStyle.Normal);
      const font = Skia.Font(tf, 30);
      c.drawText('封', 35, 61, paint((p) => p.setColor(Skia.Color('rgba(243,217,192,.88)'))), font);
    } catch {
      // 取不到中文字体就只留印面
    }
  });
  return paper && wax ? { paper, wax, ws } : null;
}

export function makeCtx(w: number, h: number, pad: number, paperColor: string): Ctx | null {
  const imgs = makeSealImages(w, h, paperColor);
  if (!imgs) return null;
  const { paper, wax, ws } = imgs;
  const cx = w / 2;
  const cy = h / 2 - 14; // 与未拆封封面的环/图标位置大致对齐
  return {
    w, h, pad, K: Math.min(1.5, Math.max(0.8, h / 470)), cx, cy, paper, wax,
    r: {
      page: Skia.XYWHRect(0, 0, w, h),
      paperSrc: Skia.XYWHRect(0, 0, paper.width(), paper.height()),
      waxSrc: Skia.XYWHRect(0, 0, wax.width(), wax.height()),
      waxDst: Skia.XYWHRect(cx - ws / 2, cy - ws / 2, ws, ws),
    },
    p: makePaints(),
    mf: blurFilters(),
    white: Skia.Color('#ffffff'),
  };
}
