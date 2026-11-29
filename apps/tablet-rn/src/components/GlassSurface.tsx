import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';
import { androidGlassAlpha } from './androidLayout';

let NativeGlassView: React.ComponentType<{
  style?: StyleProp<ViewStyle>;
  glassEffectStyle?: 'clear' | 'regular' | 'none';
  tintColor?: string;
  colorScheme?: 'light' | 'dark';
  children?: React.ReactNode;
}> | null = null;
let checkGlassApi: (() => boolean) | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('expo-glass-effect');
  if (mod?.GlassView) NativeGlassView = mod.GlassView;
  if (typeof mod?.isGlassEffectAPIAvailable === 'function') {
    checkGlassApi = mod.isGlassEffectAPIAvailable;
  }
} catch {
  // fallback
}

interface GlassSurfaceProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  chrome?: 'default' | 'none';
  overrideGlassStyle?: 'clear' | 'regular' | 'solid';
  tintColor?: string;
}

/**
 * 原生液态玻璃容器：iOS 26 用系统 GlassView，其余平台/旧系统回落 BlurView + 渐变高光。
 * 遵循阅读设置里的「玻璃（清透/常规/实色）」外观选项。
 */
export function GlassSurface({
  children,
  style,
  borderRadius = SHAPE.glass,
  chrome = 'default',
  overrideGlassStyle,
  tintColor,
}: GlassSurfaceProps) {
  const palette = useTheme();
  const app = useAppState();
  const glassPref = overrideGlassStyle ?? app.glassStyle;
  const alpha = 0.62;
  // Android SDK 58 的真实背景模糊要求 BlurTargetView，不能直接沿用旧 experimentalBlurMethod。
  // 先统一使用较不透明的渐变兜底，避免不同 GPU 上的模糊失效及滚动掉帧。
  const androidFallback = Platform.OS === 'android' && glassPref !== 'solid';

  const supportsNativeGlass =
    Platform.OS === 'ios' &&
    glassPref !== 'solid' &&
    NativeGlassView != null &&
    checkGlassApi != null &&
    checkGlassApi();

  const shadowStyle: ViewStyle =
    chrome === 'none'
      ? {}
      : {
          shadowColor: '#000000',
          shadowOpacity: palette.glassShadowOpacity,
          shadowRadius: 28,
          shadowOffset: { width: 0, height: 14 },
          elevation: 12,
        };

  const containerBase: ViewStyle = {
    borderRadius,
    overflow: 'hidden',
    borderWidth: chrome === 'none' ? 0 : 1,
    borderColor: chrome === 'none' ? 'transparent' : palette.glassBorder,
    ...shadowStyle,
  };

  if (supportsNativeGlass && NativeGlassView) {
    const GlassComp = NativeGlassView;
    const effectStyle = glassPref === 'clear' ? 'clear' : 'regular';
    const resolvedTint =
      tintColor ??
      (palette.isDark
        ? `rgba(42, 16, 22, ${(0.22 * alpha).toFixed(2)})`
        : `rgba(255, 251, 245, ${(0.45 * alpha).toFixed(2)})`);
    return (
      <GlassComp
        glassEffectStyle={effectStyle}
        tintColor={resolvedTint}
        colorScheme={palette.isDark ? 'dark' : 'light'}
        style={[containerBase, style]}
      >
        {children}
      </GlassComp>
    );
  }

  // Fallback：BlurView + 半透明渐变底 + 上缘 1px 高光
  const intensity =
    glassPref === 'solid' ? 0 : glassPref === 'clear' ? Math.round(40 * alpha) : Math.round(80 * alpha);
  const topAlpha =
    glassPref === 'solid'
      ? 0.96
      : palette.isDark
        ? (glassPref === 'clear' ? 0.08 : 0.16) * alpha + 0.04
        : (glassPref === 'clear' ? 0.36 : 0.64) * alpha + 0.12;
  const bottomAlpha =
    glassPref === 'solid'
      ? 0.94
      : palette.isDark
        ? (glassPref === 'clear' ? 0.03 : 0.07) * alpha + 0.02
        : (glassPref === 'clear' ? 0.22 : 0.38) * alpha + 0.08;

  const [resolvedTop, resolvedBottom] = androidFallback
    ? androidGlassAlpha(glassPref, palette.isDark, topAlpha, bottomAlpha)
    : [topAlpha, bottomAlpha];

  const baseRgb = palette.isDark
    ? glassPref === 'solid'
      ? '42, 16, 22'
      : '30, 12, 16'
    : glassPref === 'solid'
      ? '255, 251, 245'
      : '255, 250, 244';

  const webBackdropStyle: ViewStyle =
    Platform.OS === 'web' && glassPref !== 'solid'
      ? ({
          backdropFilter: `blur(${glassPref === 'clear' ? 16 : 28}px) saturate(1.8)`,
          WebkitBackdropFilter: `blur(${glassPref === 'clear' ? 16 : 28}px) saturate(1.8)`,
        } as unknown as ViewStyle)
      : {};

  return (
    <View style={[containerBase, webBackdropStyle, style]}>
      {Platform.OS === 'ios' && glassPref !== 'solid' ? (
        <BlurView
          pointerEvents="none"
          intensity={Math.max(12, intensity)}
          tint={palette.isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <LinearGradient
        pointerEvents="none"
        colors={[
          tintColor ?? `rgba(${baseRgb}, ${Math.min(1, resolvedTop).toFixed(2)})`,
          `rgba(${baseRgb}, ${Math.min(1, resolvedBottom).toFixed(2)})`,
        ]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {chrome !== 'none' ? (
        <View
          pointerEvents="none"
          style={[
            styles.topHighlight,
            {
              backgroundColor: palette.glassHighlight,
              borderTopLeftRadius: borderRadius,
              borderTopRightRadius: borderRadius,
            },
          ]}
        />
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  topHighlight: {
    position: 'absolute',
    top: 0,
    left: 10,
    right: 10,
    height: 1,
    opacity: 0.65,
  },
});
