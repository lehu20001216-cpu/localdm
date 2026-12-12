import { BlurMask, Canvas, Group, LinearGradient, Skia, Text as SkiaText, vec } from '@shopify/react-native-skia';
import { Image } from 'expo-image';
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, type SharedValue, useAnimatedStyle, useDerivedValue, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import type { ExpoImageSource } from '../../data/fakeAssets';
import { APP_MOTION } from '../../theme/appMotion';
import { APP_COLORS } from '../../theme/appColors';
import { COLORS } from '../../theme/design';



export function NumeralFill({ page, width, height, source, progress, reveal, canOpen }: {
  page: number; width: number; height: number; source: ExpoImageSource | null;
  progress: SharedValue<number>; reveal: SharedValue<number>; canOpen: boolean;
}) {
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
  const hasCover = Boolean(source);
  const outlineOpacity = useDerivedValue(() => progress.value > 0 ? 0.4 : hasCover ? 0 : 0.84 + breath.value * 0.16);
  const glowOpacity = useDerivedValue(() => progress.value > 0 ? 0.15 + 0.35 * (1 - Math.pow(1 - progress.value, 3)) : 0);
  const glowRadius = useDerivedValue(() => 10 + 30 * (1 - Math.pow(1 - progress.value, 3)));
  const flashStyle = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - Math.abs(reveal.value - 0.35) / 0.35) * 0.45 }));
  const numberStyle = useAnimatedStyle(() => ({ opacity: 1 - Math.min(1, reveal.value / 0.45), transform: [{ scale: 1 + 0.08 * reveal.value }] }));
  const veilStyle = useAnimatedStyle(() => ({ opacity: (hasCover ? 0.12 : 1) * (1 - reveal.value) }));
  const promptStyle = useAnimatedStyle(() => ({ opacity: progress.value > 0 ? 0 : 0.84 + breath.value * 0.16 }));
  return <View style={StyleSheet.absoluteFill} pointerEvents="none">
    {source ? <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" /> : null}
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: APP_COLORS.tint10080B }, veilStyle]} />
    <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: APP_COLORS.tintFFF6E2 }, flashStyle]} />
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
      <Animated.View style={[styles.prompt, { top: height * (source ? 0.84 : 0.65) }, promptStyle]}><Text style={styles.promptText}>{canOpen ? '长按拆封' : '请先拆前一页'}</Text></Animated.View>
    </Animated.View>
  </View>;
}
const styles = StyleSheet.create({ prompt: { position: 'absolute', width: '100%', alignItems: 'center' }, promptText: { backgroundColor: APP_COLORS.tint10080B, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 8, color: APP_COLORS.tintFFF6E2, letterSpacing: 3, fontSize: 17 } });
