import { Image, type ImageContentFit } from 'expo-image';
import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ExpoImageSource } from '../data/fakeAssets';
import type { NightMode } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

/**
 * 原稿/卡图显示组件：支持夜读三档（原样 / 压暗 / 反白）。
 * 压暗＝整体降亮偏暖；反白＝暗纸暖字，不发蓝。
 */
export function NightFilterImage({
  source,
  nightMode,
  paperTone = 'orig',
  contentFit = 'contain',
  blurRadius = 0,
  transition: _transition = 0,
  cachePolicy: _cachePolicy = 'memory-disk',
  recyclingKey,
  alt,
  accessibilityLabel,
  decorative = false,
  onDisplay,
  onError,
  onImageSize,
  style,
}: {
  source: ExpoImageSource | null;
  nightMode: NightMode;
  paperTone?: 'orig' | 'eye' | 'dark';
  contentFit?: ImageContentFit;
  blurRadius?: number;
  transition?: 0;
  cachePolicy?: 'memory-disk';
  recyclingKey?: string;
  alt?: string;
  accessibilityLabel?: string;
  decorative?: boolean;
  onDisplay?: () => void;
  onError?: () => void;
  onImageSize?: (width: number, height: number) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = useTheme();
  if (!source) return null;

  const resolvedRecyclingKey =
    recyclingKey ??
    (typeof source === 'object' && source !== null && 'uri' in source && typeof source.uri === 'string'
      ? source.uri
      : undefined);

  const baseNight: NightMode = palette.isDark ? nightMode : 'off';
  const effNight: NightMode =
    paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : baseNight;

  const isSvgPlaceholder =
    typeof source === 'object' &&
    source !== null &&
    'uri' in source &&
    typeof source.uri === 'string' &&
    source.uri.startsWith('data:image/svg+xml');
  const skipEyeFilter = isSvgPlaceholder && paperTone === 'eye';

  const webFilterStyle =
    Platform.OS === 'web'
      ? paperTone === 'eye' && !skipEyeFilter
        ? ({ filter: 'sepia(0.18) hue-rotate(48deg) saturate(0.95) brightness(0.95)' } as unknown as ViewStyle)
        : effNight === 'dim'
          ? ({ filter: 'brightness(0.76) sepia(0.16)' } as unknown as ViewStyle)
          : effNight === 'invert'
            ? ({ filter: 'invert(0.88) sepia(0.24) hue-rotate(180deg) brightness(0.92)' } as unknown as ViewStyle)
            : undefined
      : undefined;

  const isDecorative = decorative || alt === '';
  const resolvedAlt = isDecorative ? '' : (alt ?? accessibilityLabel ?? '剧本图片');

  return (
    <View style={[styles.wrap, style]}>
      <Image
        source={source}
        alt={resolvedAlt}
        accessibilityLabel={resolvedAlt}
        accessible={!isDecorative}
        accessibilityElementsHidden={isDecorative}
        importantForAccessibility={isDecorative ? 'no' : 'auto'}
        contentFit={contentFit}
        blurRadius={blurRadius}
        transition={0}
        cachePolicy="memory-disk"
        recyclingKey={resolvedRecyclingKey}
        onDisplay={onDisplay}
        onLoad={
          onImageSize
            ? (e) => {
                const w = e?.source?.width;
                const h = e?.source?.height;
                if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
                  onImageSize(w, h);
                }
              }
            : undefined
        }
        onError={onError}
        style={[StyleSheet.absoluteFill, webFilterStyle as never]}
      />
      {paperTone === 'eye' && !skipEyeFilter ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: designAlpha(APP_COLORS.nightInk3, 0.34) },
          ]}
        />
      ) : null}
      {Platform.OS !== 'web' && paperTone !== 'eye' && effNight === 'dim' ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: designAlpha(APP_COLORS.tint22160C, 0.34) }]}
        />
      ) : null}
      {Platform.OS !== 'web' && paperTone !== 'eye' && effNight === 'invert' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: designAlpha(APP_COLORS.nightPanel, 0.72) },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
  },
});
