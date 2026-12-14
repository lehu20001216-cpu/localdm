import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';
import { androidGlassAlpha } from './androidLayout';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

let NativeGlassView: React.ComponentType<{
  style?: StyleProp<ViewStyle>;
  glassEffectStyle?: 'clear' | 'regular' | 'none';
  tintColor?: string;
  colorScheme?: 'light' | 'dark';
  children?: React.ReactNode;
}> | null = null;
let checkGlassApi: (() => boolean) | null = null;
let checkLiquidGlass: (() => boolean) | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('expo-glass-effect');
  if (mod?.GlassView) NativeGlassView = mod.GlassView;
  if (typeof mod?.isGlassEffectAPIAvailable === 'function') {
    checkGlassApi = mod.isGlassEffectAPIAvailable;
  }
  if (typeof mod?.isLiquidGlassAvailable === 'function') {
    checkLiquidGlass = mod.isLiquidGlassAvailable;
  }
} catch {
  // fallback
}

function stripBackgroundColor(style: StyleProp<ViewStyle>): StyleProp<ViewStyle> {
  if (!style) return style;
  if (Array.isArray(style)) {
    return style.map((item) => stripBackgroundColor(item as StyleProp<ViewStyle>)) as StyleProp<ViewStyle>;
  }
  if (typeof style === 'object' && 'backgroundColor' in style) {
    const { backgroundColor: _dropped, ...rest } = style as ViewStyle;
    return rest;
  }
  return style;
}

interface GlassSurfaceProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  chrome?: 'default' | 'none';
  surfaceRole?: 'chrome' | 'modal';
  overrideGlassStyle?: 'clear' | 'regular' | 'solid';
  tintColor?: string;
}

/**
 * 原生液态玻璃容器：iOS 26 用系统 GlassView，其余平台/旧系统/降低透明度无障碍回落 BlurView 或实色。
 * 遵循阅读设置里的「玻璃（清透/常规/实色）」外观选项。
 */
export function GlassSurface({
  children,
  style,
  borderRadius = SHAPE.glass,
  chrome = 'default',
  surfaceRole = 'chrome',
  overrideGlassStyle,
  tintColor,
}: GlassSurfaceProps) {
  const palette = useTheme();
  const app = useAppState();
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    let active = true;
    if (typeof AccessibilityInfo?.isReduceTransparencyEnabled === 'function') {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((enabled) => {
          if (active) setReduceTransparency(Boolean(enabled));
        })
        .catch(() => {});
    }
    const sub =
      typeof AccessibilityInfo?.addEventListener === 'function'
        ? AccessibilityInfo.addEventListener('reduceTransparencyChanged', (enabled) => {
            if (active) setReduceTransparency(Boolean(enabled));
          })
        : null;
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  const rawGlassPref = overrideGlassStyle ?? app.glassStyle;
  const glassPref = reduceTransparency ? 'solid' : rawGlassPref;
  const alpha = 0.62;
  // Android SDK 58 的真实背景模糊要求 BlurTargetView，不能直接沿用旧 experimentalBlurMethod。
  // 先统一使用较不透明的渐变兜底，避免不同 GPU 上的模糊失效及滚动掉帧。
  const androidFallback = Platform.OS === 'android' && glassPref !== 'solid';

  const supportsNativeGlass =
    Platform.OS === 'ios' &&
    glassPref !== 'solid' &&
    NativeGlassView != null &&
    checkGlassApi != null &&
    checkGlassApi() &&
    (checkLiquidGlass == null || checkLiquidGlass());

  const shadowStyle: ViewStyle =
    chrome === 'none'
      ? {}
      : Platform.OS === 'web'
        ? ({
            boxShadow: `0 18px 50px -18px ${designAlpha(APP_COLORS.black, 0.55)}, inset 0 1px 0 ${palette.glassHighlight}`,
          } as unknown as ViewStyle)
        : {
            shadowColor: APP_COLORS.black,
            shadowOpacity: palette.isDark ? 0.42 : 0.14,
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

  // Blur and tint may both be unavailable. Never let a page show through text.
  const floorColor = surfaceRole === 'modal' ? { backgroundColor: palette.panel } : null;
  const modalFloor = floorColor ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, floorColor]} /> : null;

  if (supportsNativeGlass && NativeGlassView) {
    const GlassComp = NativeGlassView;
    const effectStyle = glassPref === 'clear' ? 'clear' : 'regular';
    const resolvedTint =
      tintColor ??
      (surfaceRole === 'modal'
        ? palette.isDark
          ? designAlpha(COLORS.night.panel, 0.95)
          : designAlpha(COLORS.day.panel, 0.95)
        : palette.isDark
          ? designAlpha(COLORS.night.panel, 0.22 * alpha)
          : designAlpha(COLORS.day.panel, 0.45 * alpha));
    const modalBackdropColor =
      surfaceRole === 'modal'
        ? tintColor ?? (palette.isDark ? designAlpha(COLORS.night.panel, 0.95) : designAlpha(COLORS.day.panel, 0.95))
        : null;
    return (
      <GlassComp
        glassEffectStyle={effectStyle}
        tintColor={resolvedTint}
        colorScheme={palette.isDark ? 'dark' : 'light'}
        style={[containerBase, stripBackgroundColor(style)]}
      >
        {modalFloor}
        {modalBackdropColor ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: modalBackdropColor }]}
          />
        ) : null}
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
      : surfaceRole === 'modal'
        ? 0.95
        : palette.isDark
          ? (glassPref === 'clear' ? 0.08 : 0.16) * alpha + 0.04
          : (glassPref === 'clear' ? 0.36 : 0.64) * alpha + 0.12;
  const bottomAlpha =
    glassPref === 'solid'
      ? 0.94
      : surfaceRole === 'modal'
        ? 0.95
        : palette.isDark
          ? (glassPref === 'clear' ? 0.03 : 0.07) * alpha + 0.02
          : (glassPref === 'clear' ? 0.22 : 0.38) * alpha + 0.08;

  const [resolvedTop, resolvedBottom] =
    androidFallback && surfaceRole !== 'modal'
      ? androidGlassAlpha(glassPref, palette.isDark, topAlpha, bottomAlpha)
      : [topAlpha, bottomAlpha];

  const finalTopAlpha = resolvedTop;
  const finalBottomAlpha = resolvedBottom;

  const baseRgb = palette.isDark
    ? glassPref === 'solid'
      ? '42, 16, 22'
      : '30, 12, 16'
    : glassPref === 'solid'
      ? '255, 251, 245'
      : '255, 250, 244';

  const resolvedTopFill =
    tintColor ??
    (Platform.OS === 'web'
      ? glassPref === 'solid'
        ? palette.panel
        : surfaceRole === 'modal'
          ? `rgba(${baseRgb}, ${Math.min(1, finalTopAlpha).toFixed(2)})`
          : glassPref === 'clear'
            ? palette.isDark
              ? designAlpha(COLORS.night.panel, 0.54)
              : designAlpha(COLORS.day.panel, 0.54)
            : palette.glassFillTop
      : `rgba(${baseRgb}, ${Math.min(1, finalTopAlpha).toFixed(2)})`);

  const resolvedBottomFill =
    tintColor ??
    (Platform.OS === 'web'
      ? glassPref === 'solid'
        ? palette.panel
        : surfaceRole === 'modal'
          ? `rgba(${baseRgb}, ${Math.min(1, finalBottomAlpha).toFixed(2)})`
          : glassPref === 'clear'
            ? palette.isDark
              ? designAlpha(COLORS.night.panel, 0.54)
              : designAlpha(COLORS.day.panel, 0.54)
            : palette.glassFillBottom
      : `rgba(${baseRgb}, ${Math.min(1, finalBottomAlpha).toFixed(2)})`);

  const webBackdropStyle: ViewStyle =
    Platform.OS === 'web' && glassPref !== 'solid'
      ? ({
          backdropFilter: `blur(${glassPref === 'clear' ? 14 : 22}px) saturate(1.3)`,
          WebkitBackdropFilter: `blur(${glassPref === 'clear' ? 14 : 22}px) saturate(1.3)`,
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
      {modalFloor}
      <LinearGradient
        pointerEvents="none"
        colors={[resolvedTopFill, resolvedBottomFill]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {chrome !== 'none' && Platform.OS !== 'web' ? (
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
