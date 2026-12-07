import {
  BlendMode,
  BlurStyle,
  ClipOp,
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
import { COLORS, alpha as designAlpha } from '../../theme/design';
import { APP_COLORS } from '../../theme/appColors';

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

/**
 * 用 Skia 重画封页：深色纸面 + 金细框。
 *
 * 第五轮裁决（总设计师）：用户禁止实物道具质感，火漆印 / 蜡封这类「实物」艺术整段删除，
 * 拆封只保留数字灌光（NumeralFill）与流星彩蛋（meteor.ts）。
 */
export function makeSealImages(w: number, h: number, paperColor: string): { paper: SkImage } | null {
  const pr = Math.min(2, PixelRatio.get());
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
            [Skia.Color(designAlpha(APP_COLORS.black, 0)), Skia.Color(designAlpha(APP_COLORS.black, .4))],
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
        p.setColor(Skia.Color(designAlpha(COLORS.night.brass, .32)));
      }),
    );
  });
  return paper ? { paper } : null;
}

export function makeCtx(w: number, h: number, pad: number, paperColor: string): Ctx | null {
  const imgs = makeSealImages(w, h, paperColor);
  if (!imgs) return null;
  const { paper } = imgs;
  const cx = w / 2;
  const cy = h / 2 - 14; // 与未拆封封面的环/图标位置大致对齐
  return {
    w, h, pad, K: Math.min(1.5, Math.max(0.8, h / 470)), cx, cy, paper,
    r: {
      page: Skia.XYWHRect(0, 0, w, h),
      paperSrc: Skia.XYWHRect(0, 0, paper.width(), paper.height()),
    },
    p: makePaints(),
    mf: blurFilters(),
    white: Skia.Color(APP_COLORS.white),
  };
}
