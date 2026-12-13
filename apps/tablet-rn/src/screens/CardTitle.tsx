import React, { useEffect, useRef } from 'react';
import {
  BlurMask,
  Canvas,
  Group,
  LinearGradient,
  Mask,
  Rect,
  Text,
  useFont,
  vec,
} from '@shopify/react-native-skia';
import { useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS as C } from '../theme/appColors';
import { alpha } from '../theme/design';
import { useTheme } from '../theme/ThemeContext';
import { safeWithDelay, safeWithSequence } from '../theme/motion';

export function CardTitle({
  name,
  size,
  width,
  progress,
  reduced,
}: {
  name: string;
  size: number;
  width: number;
  progress: number;
  reduced: boolean;
}) {
  const palette = useTheme();
  const font = useFont(require('../../assets/fonts/NotoSerifSC-200.ttf'), size);
  const height = size * 1.2 + 60;
  const chars = Array.from(name);
  const widths = chars.map((ch) => font?.measureText(ch).width ?? size);
  const total = widths.reduce((a, b) => a + b, 0) + (chars.length - 1) * size * 0.14;
  const edge = (width - total) / 2;
  const fill = useSharedValue(progress);
  const flash = useSharedValue(0);
  const previous = useRef(progress);
  useEffect(() => {
    fill.value = reduced ? progress : withTiming(progress, APP_MOTION.clueFill);
    flash.value =
      !reduced && progress === 1 && previous.current < 1
        ? safeWithDelay(
            APP_MOTION.clueFlash.duration,
            safeWithSequence(withTiming(1, APP_MOTION.clueFlash), withTiming(0, APP_MOTION.clueFlash)),
          )
        : 0;
    previous.current = progress;
  }, [progress, reduced, fill, flash]);
  const start = useDerivedValue(() => vec(edge - 50 + fill.value * (total + 56), 0));
  const end = useDerivedValue(() => vec(edge - 6 + fill.value * (total + 56), 0));
  const glow = useDerivedValue(() => 0.5 + flash.value * 0.5);
  const shine = useDerivedValue(() => 0.36 * flash.value);
  if (!font) return null;
  let x = edge;
  const glyphs = chars.map((ch, i) => {
    const glyph = <Text key={i} font={font} text={ch} x={x} y={height / 2 + size * 0.36} />;
    x += widths[i]! + size * 0.14;
    return glyph;
  });
  const colors = palette.isDark ? [C.clueAmber, C.clueLight] : [C.clueRed, C.clueBrightRed];
  return (
    <Canvas style={{ width, height, marginTop: -30 }}>
      <Group color={alpha(palette.ink, 0.3)}>{glyphs}</Group>
      <Mask
        mode="alpha"
        mask={
          <Rect x={0} y={0} width={width} height={height}>
            <LinearGradient start={start} end={end} colors={[C.white, 'transparent']} />
          </Rect>
        }
      >
        {palette.isDark && (
          <Group opacity={glow} color={C.clueHalo}>
            <BlurMask blur={14} style="normal" />
            {glyphs}
          </Group>
        )}
        <Group>
          <LinearGradient start={vec(0, height - 30)} end={vec(0, 30)} colors={colors} />
          {glyphs}
        </Group>
        <Group color={palette.isDark ? C.white : C.clueBrightRed} opacity={shine}>
          {glyphs}
        </Group>
      </Mask>
    </Canvas>
  );
}
