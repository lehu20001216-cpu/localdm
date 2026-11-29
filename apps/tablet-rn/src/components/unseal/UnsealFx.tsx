import { BlendMode, Canvas, Picture, Skia, TileMode, type SkCanvas } from '@shopify/react-native-skia';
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
import { buildBolt, drawBolt } from './bolt';
import type { Ctx } from './core';
import { buildFire, drawFire } from './fire';
import { buildIce, drawIce } from './ice';
import { buildInk, drawInk } from './ink';
import { buildMeteor, drawMeteor } from './meteor';
import { CHARGE_COL, KINDS, type UnsealKind } from './kinds';
import { playUnsealSfx } from './sfx';
import { buildWax, drawWax } from './wax';

/** 画布比页面四周各外扩这么多，火花、流星、碎块才能飞出页外 */
export const FX_PAD = 160;

interface FxDef {
  build: (c: Ctx) => { d: unknown; total: number };
  draw: (canvas: SkCanvas, tm: number, c: Ctx, d: never) => void;
}
const FX: Record<UnsealKind, FxDef> = {
  fire: { build: buildFire, draw: drawFire },
  ice: { build: buildIce, draw: drawIce },
  meteor: { build: buildMeteor, draw: drawMeteor },
  wax: { build: buildWax, draw: drawWax },
  ink: { build: buildInk, draw: drawInk },
  bolt: { build: buildBolt, draw: drawBolt },
};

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
    clock.value = withTiming(fx.total, { duration: fx.total, easing: Easing.linear }, (finished) => {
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

const CHARGE_N = 28;

/** 蓄力：对应颜色的光点向封印中心聚拢，越接近满越密；progress 是 0..1 的长按进度 */
export function ChargeFx({
  width,
  height,
  progress,
  kindIdx,
}: {
  width: number;
  height: number;
  progress: SharedValue<number>;
  kindIdx: SharedValue<number>;
}) {
  const data = useMemo(() => {
    const parts: number[] = [];
    for (let i = 0; i < CHARGE_N; i++) {
      parts.push(Math.random() * Math.PI * 2, width * (0.45 + Math.random() * 0.17), Math.random() * 0.5, 1.5 + Math.random() * 2.5);
    }
    const shaders = KINDS.map((k) => {
      const col = Skia.Color(CHARGE_COL[k]);
      return Skia.Shader.MakeRadialGradient(
        { x: 0, y: 0 },
        1,
        [Float32Array.of(1, 1, 1, 1), Float32Array.from(col), Float32Array.of(col[0] ?? 1, col[1] ?? 1, col[2] ?? 1, 0.3), Float32Array.of(col[0] ?? 1, col[1] ?? 1, col[2] ?? 1, 0)],
        [0, 0.31, 0.64, 1],
        TileMode.Clamp,
      );
    });
    const paint = Skia.Paint();
    paint.setBlendMode(BlendMode.Plus);
    return { parts: Float32Array.from(parts), shaders, paint };
  }, [width]);
  const cx = width / 2;
  const cy = height / 2 - 14;

  const picture = useDerivedValue(() => {
    const rec = Skia.PictureRecorder();
    const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, width + 2 * FX_PAD, height + 2 * FX_PAD));
    const p = progress.value;
    if (p > 0.02) {
      canvas.translate(FX_PAD, FX_PAD);
      const { parts, shaders, paint } = data;
      const sh = shaders[kindIdx.value];
      const active = Math.floor(CHARGE_N * (0.3 + 0.7 * p));
      if (sh) {
        paint.setShader(sh);
        for (let i = 0; i < active; i++) {
          const u = ((p * 0.65 + parts[i * 4 + 2]!) % 0.5) / 0.5;
          const dist = parts[i * 4 + 1]! * (1 - 0.95 * u);
          const a = parts[i * 4]!;
          const r = parts[i * 4 + 3]! * (1 - 0.8 * u) * 3;
          paint.setAlphaf(u < 0.6 ? 1 : 1 - (u - 0.6) / 0.4);
          canvas.save();
          canvas.translate(cx + Math.cos(a) * dist, cy + Math.sin(a) * dist);
          canvas.scale(r, r);
          canvas.drawCircle(0, 0, 1, paint);
          canvas.restore();
        }
      }
    }
    return rec.finishRecordingAsPicture();
  });

  return (
    <Canvas style={canvasStyle(width, height)} pointerEvents="none">
      <Picture picture={picture} />
    </Canvas>
  );
}
