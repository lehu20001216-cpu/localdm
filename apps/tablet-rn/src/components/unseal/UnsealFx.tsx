import type { SkCanvas } from '@shopify/react-native-skia';
import React, { useEffect, useMemo } from 'react';
import {
  cancelAnimation,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { Ctx } from './core';
import type { UnsealKind } from './kinds';
import { EASE } from '../../theme/designEasing';

function playUnsealSfxSafe(kind: UnsealKind): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { playUnsealSfx } = require('./sfx') as typeof import('./sfx');
    playUnsealSfx(kind);
  } catch {
    // Ignore audio initialization failures in headless/test runtimes.
  }
}

/** 画布比页面四周各外扩这么多，火花、流星、碎块才能飞出页外 */
export const FX_PAD = 160;

interface FxDef {
  build: (c: Ctx) => { d: unknown; total: number };
  draw: (canvas: SkCanvas, tm: number, c: Ctx, d: never) => void;
}

type SkiaFxRuntime = {
  Canvas: typeof import('@shopify/react-native-skia').Canvas;
  Picture: typeof import('@shopify/react-native-skia').Picture;
  Skia: typeof import('@shopify/react-native-skia').Skia;
  makeCtx: typeof import('./art').makeCtx;
  fx: Record<UnsealKind, FxDef>;
};

let cachedRuntime: SkiaFxRuntime | null | undefined;
function getSkiaRuntime(): SkiaFxRuntime | null {
  if (cachedRuntime !== undefined) return cachedRuntime;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const skia = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { makeCtx } = require('./art') as typeof import('./art');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildMeteor, drawMeteor } = require('./meteor') as typeof import('./meteor');
    cachedRuntime = {
      Canvas: skia.Canvas,
      Picture: skia.Picture,
      Skia: skia.Skia,
      makeCtx,
      fx: { meteor: { build: buildMeteor, draw: drawMeteor } },
    };
  } catch {
    cachedRuntime = null;
  }
  return cachedRuntime;
}

function setup(runtime: SkiaFxRuntime | null, kind: UnsealKind, w: number, h: number, paperColor: string) {
  if (!runtime) return null;
  try {
    const c = runtime.makeCtx(w, h, FX_PAD, paperColor);
    if (!c) return null;
    const def = runtime.fx[kind];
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
  const runtime = useMemo(() => getSkiaRuntime(), []);
  const fx = useMemo(() => setup(runtime, kind, width, height, paperColor), [runtime, kind, width, height, paperColor]);
  const failed = useSharedValue(false);

  useEffect(() => {
    if (!fx) {
      onDone();
      return;
    }
    playUnsealSfxSafe(kind);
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
  const skia = runtime?.Skia;
  const picture = useDerivedValue(() => {
    if (!skia) return null as never;
    const rec = skia.PictureRecorder();
    const canvas = rec.beginRecording(skia.XYWHRect(0, 0, width + 2 * FX_PAD, height + 2 * FX_PAD));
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

  if (!fx || !runtime) return null;
  const { Canvas, Picture } = runtime;
  return (
    <Canvas style={canvasStyle(width, height)} pointerEvents="none">
      <Picture picture={picture} />
    </Canvas>
  );
}
