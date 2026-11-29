import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { ExpoImageSource } from '../data/fakeAssets';
import { useTheme } from '../theme/ThemeContext';

/**
 * 沉浸氛围底：有壁纸时只铺壁纸 + 轻压暗；否则基色 + 三团柔和光晕 + 取色模糊氛围图。
 */
export function AmbientBackdrop({
  ambientSource,
  wallpaperUri,
}: {
  ambientSource?: ExpoImageSource | null;
  wallpaperUri?: string | null;
}) {
  const palette = useTheme();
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
              { backgroundColor: palette.isDark ? 'rgba(0, 0, 0, 0.25)' : 'rgba(255, 250, 244, 0.25)' },
            ]}
          />
        </>
      ) : (
        <>
          <LinearGradient
            colors={[palette.glow, palette.bg, palette.deep]}
            locations={[0, 0.48, 1]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
      {/* 左上暖红/绯色氛围光斑 */}
      <View
        style={[
          styles.blob,
          {
            left: '-8%',
            top: '12%',
            width: '48%',
            height: '48%',
            backgroundColor: palette.blobA,
          },
        ]}
      />
      {/* 右下黄铜/暖金光斑 */}
      <View
        style={[
          styles.blob,
          {
            right: '-10%',
            bottom: '-8%',
            width: '50%',
            height: '48%',
            backgroundColor: palette.blobB,
          },
        ]}
      />
      {/* 顶部微光 */}
      <View
        style={[
          styles.blob,
          {
            left: '38%',
            top: '-10%',
            width: '36%',
            height: '36%',
            backgroundColor: palette.blobC,
          },
        ]}
      />
      {ambientSource ? (
        <Image
          source={ambientSource}
          contentFit="cover"
          blurRadius={Platform.OS === 'web' ? 50 : 70}
          transition={350}
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: palette.isDark ? 0.18 : 0.24,
              transform: [{ scale: 1.25 }],
            },
          ]}
        />
      ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  blob: {
    position: 'absolute',
    borderRadius: 9999,
    opacity: 0.55,
    ...(Platform.OS === 'web'
      ? ({ filter: 'blur(72px)' } as Record<string, unknown>)
      : {}),
  },
});
