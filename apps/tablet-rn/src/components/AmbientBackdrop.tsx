import { Image } from 'expo-image';
import React from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';
import type { ExpoImageSource } from '../data/fakeAssets';
import { useTheme } from '../theme/ThemeContext';
import { alpha as designAlpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';

/**
 * 沉浸氛围底：无自定义壁纸时与 v2 `<Glow />`（`#p::before` 双径向椭圆）保持完全一致的几何与透明度，
 * 使平板局前 11/12/15 与局内 13/16/18/19 在日夜模式与动态色板下无缝衔接。
 */
export function AmbientBackdrop({
  ambientSource,
  wallpaperUri,
}: {
  ambientSource?: ExpoImageSource | null;
  wallpaperUri?: string | null;
}) {
  const palette = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const glowAlpha = palette.isDark ? 0.72 : 0.15;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.bg, overflow: 'hidden' }]}>
      {wallpaperUri ? (
        <>
          <Image
            source={{ uri: wallpaperUri }}
            alt=""
            accessibilityLabel=""
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no"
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
        <View style={StyleSheet.absoluteFill}>
          <Svg width={winW} height={winH}>
            <Defs>
              <RadialGradient id="amb-v2g1">
                <Stop offset="0" stopColor={palette.glow} stopOpacity={glowAlpha} />
                <Stop offset="1" stopColor={palette.glow} stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id="amb-v2g2">
                <Stop offset="0" stopColor={palette.glow} stopOpacity={glowAlpha * 0.42} />
                <Stop offset="1" stopColor={palette.glow} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Ellipse cx={winW * 0.02} cy={winH} rx={winW * 0.46} ry={winH * 0.5} fill="url(#amb-v2g2)" />
            <Ellipse cx={winW * 0.62} cy={winH * 0.32} rx={winW * 0.6} ry={winH * 0.78} fill="url(#amb-v2g1)" />
          </Svg>
          {ambientSource ? (
            <Image
              source={ambientSource}
              alt=""
              accessibilityLabel=""
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no"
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
