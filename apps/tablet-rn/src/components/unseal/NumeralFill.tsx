import { BlurMask, Canvas, Group, LinearGradient, Skia, Text as SkiaText, vec } from '@shopify/react-native-skia';
import { Image } from 'expo-image';
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle, useDerivedValue, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import type { ExpoImageSource } from '../../data/fakeAssets';
import type { NightMode } from '../../data/models';
import { APP_MOTION } from '../../theme/appMotion';
import { APP_COLORS } from '../../theme/appColors';
import { COLORS } from '../../theme/design';
import { useTheme } from '../../theme/ThemeContext';
import { resolveNightTintColor } from '../NightFilterImage';

export function NumeralFill({ page, width, height, source, progress, reveal, nightMode = 'off', paperTone = 'orig' }: {
  page: number; width: number; height: number; source: ExpoImageSource | null;
  progress: SharedValue<number>; reveal: SharedValue<number>;
  nightMode?: NightMode; paperTone?: 'orig' | 'eye' | 'dark';
}) {
  const palette = useTheme();
  const nightTintColor = resolveNightTintColor(nightMode, paperTone, palette.isDark);
  const breath = useSharedValue(0);
  useEffect(() => { breath.value = withRepeat(withTiming(1, APP_MOTION.numeralBreath), -1, true); }, [breath]);
  const font = useMemo(() => Skia.Font(Skia.FontMgr.System().matchFamilyStyle('Didot', { weight: 300, width: 5, slant: 0 }), height * 0.37), [height]);
  const value = String(page);
  const x = (width - font.measureText(value).width) / 2;
  const y = height * 0.59;
  const bounds = font.measureText(value);
  const top = y + bounds.y;
  const bottom = top + bounds.height;
  const clip = useDerivedValue(() => Skia.XYWHRect(0, bottom - bounds.height * progress.value, width, bounds.height * progress.value));
  const edgeClip = useDerivedValue(() => Skia.XYWHRect(0, bottom - bounds.height * progress.value - 1, width, progress.value > 0 && progress.value < 1 ? 2 : 0));
  const outlineOpacity = useDerivedValue(() => progress.value > 0 ? 0.4 : 0.84 + breath.value * 0.16);
  const glowOpacity = useDerivedValue(() => progress.value > 0 ? 0.15 + 0.35 * (1 - Math.pow(1 - progress.value, 3)) : 0);
  const glowRadius = useDerivedValue(() => 10 + 30 * (1 - Math.pow(1 - progress.value, 3)));
  // 模糊半径不能逐帧变：expo-image 每改一次属性都会重新加载并模糊整张图，改为清晰图淡入
  const clearStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, reveal.value)) }));
  const imageStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 + progress.value * 0.012 * (1 - reveal.value) }] }));
  const numberStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, reveal.value / 0.45), transform: [{ scale: 1 + 0.08 * reveal.value }] }));
  const veilStyle = useAnimatedStyle(() => ({ opacity: (0.5 - 0.1 * progress.value) * (1 - reveal.value) }));
  // 来源对象每次渲染都是新的，内容没变就沿用同一个，免得整张图重载
  const sourceKey = JSON.stringify(source);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableSource = useMemo(() => source, [sourceKey]);
  const blurred = useMemo(
    () => (
      <Image
        source={stableSource}
        alt=""
        accessibilityLabel=""
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no"
        blurRadius={30}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
      />
    ),
    [stableSource],
  );
  const clear = useMemo(
    () => (
      <Image
        source={stableSource}
        alt=""
        accessibilityLabel=""
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={StyleSheet.absoluteFill}
        contentFit="cover"
      />
    ),
    [stableSource],
  );
  return <View style={StyleSheet.absoluteFill} pointerEvents="none">
    {source ? <Animated.View style={[StyleSheet.absoluteFill, imageStyle]}>{blurred}</Animated.View> : null}
    {/* 夜读色只随清晰图淡入：叠在模糊盖面上会把未拆封页压成一片淡黑 */}
    {source ? <Animated.View style={[StyleSheet.absoluteFill, clearStyle]}>
      {clear}
      {nightTintColor ? (
        <View testID="numeral-night-tint" pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: nightTintColor }]} />
      ) : null}
    </Animated.View> : null}
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: APP_COLORS.nightDeep }, veilStyle]} />
    <Animated.View style={[StyleSheet.absoluteFill, numberStyle]}>
      <Canvas style={StyleSheet.absoluteFill}>
        <SkiaText x={x} y={y} text={value} font={font} color={COLORS.night.ink} opacity={outlineOpacity} style="stroke" strokeWidth={2} />
        <Group clip={clip}>
          <SkiaText x={x} y={y} text={value} font={font} color={APP_COLORS.tintE8CC99} opacity={glowOpacity}>
            <BlurMask blur={glowRadius} style="normal" />
          </SkiaText>
        </Group>
        <Group clip={clip}>
          <SkiaText x={x} y={y} text={value} font={font}>
            <LinearGradient start={vec(0, height)} end={vec(0, 0)} colors={[APP_COLORS.tintE9CF9C, APP_COLORS.tintF4E2BC, APP_COLORS.tintFFF6E2]} />
          </SkiaText>
        </Group>
        <Group clip={edgeClip}><SkiaText x={x} y={y} text={value} font={font} color={APP_COLORS.tintFFF6E2} /></Group>
      </Canvas>
    </Animated.View>
  </View>;
}
