import { Image, type ImageContentFit } from 'expo-image';
import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ExpoImageSource } from '../data/fakeAssets';
import type { NightMode } from '../data/models';

/**
 * 原稿/卡图显示组件：支持夜读三档（原样 / 压暗 / 反白）。
 * 压暗＝整体降亮偏暖；反白＝暗纸暖字，不发蓝。
 */
export function NightFilterImage({
  source,
  nightMode,
  contentFit = 'contain',
  style,
}: {
  source: ExpoImageSource | null;
  nightMode: NightMode;
  contentFit?: ImageContentFit;
  style?: StyleProp<ViewStyle>;
}) {
  if (!source) return null;

  const webFilterStyle =
    Platform.OS === 'web'
      ? nightMode === 'dim'
        ? ({ filter: 'brightness(0.76) sepia(0.16)' } as unknown as ViewStyle)
        : nightMode === 'invert'
          ? ({ filter: 'invert(0.88) sepia(0.24) hue-rotate(180deg) brightness(0.92)' } as unknown as ViewStyle)
          : undefined
      : undefined;

  return (
    <View style={[styles.wrap, style]}>
      <Image
        source={source}
        contentFit={contentFit}
        transition={180}
        cachePolicy="memory-disk"
        style={[StyleSheet.absoluteFill, webFilterStyle as never]}
      />
      {Platform.OS !== 'web' && nightMode === 'dim' ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(34, 22, 12, 0.34)' }]}
        />
      ) : null}
      {Platform.OS !== 'web' && nightMode === 'invert' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: 'rgba(28, 22, 18, 0.72)' },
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
