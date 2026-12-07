import { Canvas, Picture, Skia, type SkCanvas } from '@shopify/react-native-skia';
import React, { useEffect, useMemo } from 'react';
import {
  cancelAnimation,
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { makeCtx } from './art';
import type { Ctx } from './core';
import { buildMeteor, drawMeteor } from './meteor';
import type { UnsealKind } from './kinds';
import { playUnsealSfx } from './sfx';
import { EASE } from '../../theme/designEasing';

/** 画布比页面四周各外扩这么多，火花、流星、碎块才能飞出页外 */
export const FX_PAD = 160;

interface FxDef {
  build: (c: Ctx) => { d: unknown; total: number };
  draw: (canvas: SkCanvas, tm: number, c: Ctx, d: never) => void;
}
const FX: Record<UnsealKind, FxDef> = { meteor: { build: buildMeteor, draw: drawMeteor } };

function setup(kind: UnsealKind, w: number, h: number, paperColor: string) {
  try {
    const c = makeCtx(w, h, FX_PAD, paperColor);
    if (!c) return null;
    const def = FX[kind];
    const { d, total } = def.build(c);
    return { c, d, total, draw: def.draw };
  } catch {
    return null;
  }
}

const canvasStyle = (w: number, h: number) =>
  ({ position: 'absolute', left: -FX_PAD, top: -FX_PAD, width: w + 2 * FX_PAD, height: h + 2 * FX_PAD }) as const;

/**
 * 拆封特效：Skia 画布叠在封页上，clock(ms) 由 UI 线程时间轴驱动，整张画面是 clock 的纯函数。
 * 播完（或出错）调用 onDone；播放期间页图已经在画布下面，特效边烧/裂边露出来。
 */
export function UnsealFx({
  kind,
  width,
  height,
  paperColor,
  clock,
  onDone,
}: {
  kind: UnsealKind;
  width: number;
  height: number;
  paperColor: string;
  clock: SharedValue<number>;
  onDone: () => void;
}) {
  const fx = useMemo(() => setup(kind, width, height, paperColor), [kind, width, height, paperColor]);
  const failed = useSharedValue(false);

  useEffect(() => {
    if (!fx) {
      onDone();
      return;
    }
    playUnsealSfx(kind);
    clock.value = 0;
    clock.value = withTiming(fx.total, { duration: fx.total, easing: EASE.linear }, (finished) => {
      if (finished) runOnJS(onDone)();
    });
    return () => cancelAnimation(clock);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fx]);

  useAnimatedReaction(
    () => failed.value,
    (f) => {
      if (f) runOnJS(onDone)();
    },
  );

  const draw = fx?.draw;
  const c = fx?.c;
  const d = fx?.d;
  const picture = useDerivedValue(() => {
    const rec = Skia.PictureRecorder();
    const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, width + 2 * FX_PAD, height + 2 * FX_PAD));
    if (draw && c) {
      canvas.translate(FX_PAD, FX_PAD);
      try {
        draw(canvas, Math.max(0, clock.value), c, d as never);
      } catch {
        failed.value = true;
      }
    }
    return rec.finishRecordingAsPicture();
  });

  if (!fx) return null;
  return (
    <Canvas style={canvasStyle(width, height)} pointerEvents="none">
      <Picture picture={picture} />
    </Canvas>
  );
}

