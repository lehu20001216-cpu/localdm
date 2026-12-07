import { Blur, Canvas, Group, Oval, vec } from '@shopify/react-native-skia';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import type { ExpoImageSource } from '../data/fakeAssets';
import { useTheme } from '../theme/ThemeContext';
import { safeCancelAnimation, useAppReducedMotion } from '../theme/motion';
import { alpha as designAlpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { APP_COLORS } from '../theme/appColors';

/**
 * 沉浸氛围底：对齐 base.src.html .tbg（170deg bg->deep + 3 团缓漂 80px 柔雾光斑 + 封面取色氛围图）。
 * Web 使用 CSS blur(80px)，iOS/Android 原生端使用 Skia Blur(blur=80) 绘制，不靠多层近似。
 */
export function AmbientBackdrop({
  ambientSource,
  wallpaperUri,
}: {
  ambientSource?: ExpoImageSource | null;
  wallpaperUri?: string | null;
}) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width: winW, height: winH } = useWindowDimensions();

  const d1 = useSharedValue(0);
  const d2 = useSharedValue(0);
  const d3 = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion || wallpaperUri) {
      safeCancelAnimation(d1);
      safeCancelAnimation(d2);
      safeCancelAnimation(d3);
      d1.value = 0;
      d2.value = 0;
      d3.value = 0;
      return;
    }
    d1.value = withRepeat(withTiming(1, timing('common.ambientDrift1')), -1, true);
    d2.value = withRepeat(withTiming(1, timing('common.ambientDrift2')), -1, true);
    d3.value = withRepeat(withTiming(1, timing('common.ambientDrift3')), -1, true);
  }, [d1, d2, d3, reducedMotion, wallpaperUri]);

  // 设计稿 `.stage.t .tbg i { animation: drift 18s ease-in-out infinite alternate }`
  // （另有 22s / 26s 两份同前缀变体）：`to{transform:translate(60px,40px) scale(1.12)}`。
  // web 分支直接吃生成的关键帧；原生分支仍是 Skia 光斑（derived 值），数值同源、引擎不同。
  const driftMotions = [
    designAnimation('drift', '.stage.t .tbg i', { reducedMotion }),
    designAnimation('drift', '.stage.t .tbg i:nth-child(2)', { reducedMotion }),
    designAnimation('drift', '.stage.t .tbg i:nth-child(3)', { reducedMotion }),
  ];

  const skiaT1 = useDerivedValue(() => [
    { translateX: 60 * d1.value },
    { translateY: 40 * d1.value },
    { scale: 1 + 0.12 * d1.value },
  ]);

  const skiaT2 = useDerivedValue(() => [
    { translateX: 60 * d2.value },
    { translateY: 40 * d2.value },
    { scale: 1 + 0.12 * d2.value },
  ]);

  const skiaT3 = useDerivedValue(() => [
    { translateX: 60 * d3.value },
    { translateY: 40 * d3.value },
    { scale: 1 + 0.12 * d3.value },
  ]);

  const stageW = winW + 120;
  const stageH = winH + 120;
  const blob2X = stageW - 520 + 60;
  const blob2Y = stageH - 460 + 140;
  const blob3X = stageW * 0.4;
  const blob3Y = stageH * 0.3;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.bg, overflow: 'hidden' }]}>
      {wallpaperUri ? (
        <>
          <Image
            source={{ uri: wallpaperUri }}
            contentFit="cover"
            transition={350}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: palette.isDark ? designAlpha(APP_COLORS.black, 0.25) : designAlpha(APP_COLORS.tintFFFAF4, 0.25) },
            ]}
          />
        </>
      ) : (
        <View style={styles.tbgWrap}>
          <LinearGradient
            colors={[palette.bg, palette.deep]}
            start={{ x: 0.41, y: 0 }}
            end={{ x: 0.59, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          {Platform.OS === 'web' ? (
            <>
              {/* 左上深红/暖桃光斑（620×520, blur 80px, 18s） */}
              <MotionView
                style={[
                  styles.blob,
                  {
                    width: 620,
                    height: 520,
                    left: -80,
                    top: -120,
                    backgroundColor: palette.blobA,
                  },
                  driftMotions[0] ?? null,
                ]}
              />
              {/* 右下古铜/暖米光斑（520×460, blur 80px, 22s） */}
              <MotionView
                style={[
                  styles.blob,
                  {
                    width: 520,
                    height: 460,
                    right: -60,
                    bottom: -140,
                    backgroundColor: palette.blobB,
                  },
                  driftMotions[1] ?? null,
                ]}
              />
              {/* 中央底晕光斑（380×380, blur 80px, 26s） */}
              <MotionView
                style={[
                  styles.blob,
                  {
                    width: 380,
                    height: 380,
                    left: '40%',
                    top: '30%',
                    backgroundColor: palette.blobC,
                  },
                  driftMotions[2] ?? null,
                ]}
              />
            </>
          ) : (
            <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Group origin={vec(230, 140)} transform={skiaT1}>
                <Oval x={-80} y={-120} width={620} height={520} color={palette.blobA} opacity={0.55}>
                  <Blur blur={80} mode="decal" />
                </Oval>
              </Group>
              <Group origin={vec(blob2X + 260, blob2Y + 230)} transform={skiaT2}>
                <Oval x={blob2X} y={blob2Y} width={520} height={460} color={palette.blobB} opacity={0.55}>
                  <Blur blur={80} mode="decal" />
                </Oval>
              </Group>
              <Group origin={vec(blob3X + 190, blob3Y + 190)} transform={skiaT3}>
                <Oval x={blob3X} y={blob3Y} width={380} height={380} color={palette.blobC} opacity={0.55}>
                  <Blur blur={80} mode="decal" />
                </Oval>
              </Group>
            </Canvas>
          )}
          {ambientSource ? (
            <Image
              source={ambientSource}
              contentFit="cover"
              blurRadius={Platform.OS === 'web' ? 50 : 70}
              transition={350}
              style={[
                StyleSheet.absoluteFill,
                {
                  opacity: palette.isDark ? 0.04 : 0.05,
                  transform: [{ scale: 1.25 }],
                },
              ]}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tbgWrap: {
    position: 'absolute',
    top: -60,
    left: -60,
    right: -60,
    bottom: -60,
    overflow: 'hidden',
  },
  blob: {
    position: 'absolute',
    borderRadius: 9999,
    opacity: 0.55,
    ...(Platform.OS === 'web'
      ? ({ filter: 'blur(80px)' } as Record<string, unknown>)
      : {}),
  },
});
