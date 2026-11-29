import { PaintStyle, StrokeCap, StrokeJoin, type SkPaint } from '@shopify/react-native-skia';

/** 圆头圆角描边画笔 */
export function stroked(p: SkPaint) {
  p.setStyle(PaintStyle.Stroke);
  p.setStrokeCap(StrokeCap.Round);
  p.setStrokeJoin(StrokeJoin.Round);
}
