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
import { AmbientBackdropSkia } from './AmbientBackdropSkia';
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
  const blob1X = stageW * 0.42;
  const blob1Y = stageH * 0.26;
  const blob2X = stageW - 520 + 40;
  const blob2Y = stageH - 460 + 80;
  const blob3X = stageW * 0.28;
  const blob3Y = stageH * 0.36;
  const primaryBlobOpacity = palette.isDark ? 0.28 : 0.42;
  const secondaryBlobOpacity = palette.isDark ? 0.36 : 0.42;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.bg, overflow: 'hidden' }]}>
      {wallpaperUri ? (
        <>
          <Image
            source={{ uri: wallpaperUri }}
            contentFit="cover"
            transition={150}
            cachePolicy="memory-disk"
            recyclingKey={`ambient-wallpaper-${wallpaperUri}`}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: palette.isDark ? designAlpha(APP_COLORS.black, 0.25) : designAlpha(APP_COLORS.dayPanel, 0.25) },
            ]}
          />
        </>
      ) : (
        <View style={styles.tbgWrap}>
          {/* 保持四角沉静落回 palette.bg（夜场 #090C0B / 日场 #EBE8E1），避免深色模式向 palette.deep (#010202) 塌陷成死黑 */}
          <LinearGradient
            colors={palette.isDark ? [palette.bg, palette.bg] : [palette.bg, palette.bg]}
            start={{ x: 0.41, y: 0 }}
            end={{ x: 0.59, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          {Platform.OS === 'web' ? (
            <>
              {/* 中右沉静墨绿主氛围光（560×480, blur 100px, 18s），避开左上角避免出现亮斑 */}
              <MotionView
                style={[
                  styles.blob,
                  {
                    width: 560,
                    height: 480,
                    left: '42%',
                    top: '26%',
                    opacity: primaryBlobOpacity,
                    backgroundColor: palette.blobA,
                  },
                  driftMotions[0] ?? null,
                ]}
              />
              {/* 右下柔和深墨绿光晕（520×460, blur 100px, 22s） */}
              <MotionView
                style={[
                  styles.blob,
                  {
                    width: 520,
                    height: 460,
                    right: -40,
                    bottom: -80,
                    opacity: secondaryBlobOpacity,
                    backgroundColor: palette.blobB,
                  },
                  driftMotions[1] ?? null,
                ]}
              />
              {/* 中央偏下柔和底晕（440×420, blur 100px, 26s） */}
              <MotionView
                style={[
                  styles.blob,
                  {
                    width: 440,
                    height: 420,
                    left: '28%',
                    top: '36%',
                    opacity: secondaryBlobOpacity,
                    backgroundColor: palette.blobC,
                  },
                  driftMotions[2] ?? null,
                ]}
              />
            </>
          ) : (
            <AmbientBackdropSkia
              blobA={palette.blobA}
              blobB={palette.blobB}
              blobC={palette.blobC}
              blob1X={blob1X}
              blob1Y={blob1Y}
              blob2X={blob2X}
              blob2Y={blob2Y}
              blob3X={blob3X}
              blob3Y={blob3Y}
              primaryOpacity={primaryBlobOpacity}
              secondaryOpacity={secondaryBlobOpacity}
              skiaT1={skiaT1}
              skiaT2={skiaT2}
              skiaT3={skiaT3}
            />
          )}
          {ambientSource ? (
            <Image
              source={ambientSource}
              contentFit="cover"
              blurRadius={Platform.OS === 'web' ? 50 : 24}
              // 不设 recyclingKey：换页时旧图留到新图模糊好再淡过去，否则背景会闪一下
              transition={timing('common.settle320').duration}
              cachePolicy="memory-disk"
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
    opacity: 0.36,
    ...(Platform.OS === 'web'
      ? ({ filter: 'blur(100px)' } as Record<string, unknown>)
      : {}),
  },
});
