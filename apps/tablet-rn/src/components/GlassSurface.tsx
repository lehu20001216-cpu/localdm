import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';
import { androidGlassAlpha } from './androidLayout';
import { AndroidLiquidGlass } from './AndroidLiquidGlass';
import { alpha as designAlpha } from '../theme/design';
import { APP_COLORS, APP_GLASS } from '../theme/appColors';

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
  // Prefer an opaque first paint until iOS reports its accessibility state.
  const [reduceTransparency, setReduceTransparency] = useState(
    () => Platform.OS === 'ios' && typeof AccessibilityInfo?.isReduceTransparencyEnabled === 'function',
  );

  useEffect(() => {
    let active = true;
    let changed = false;
    if (typeof AccessibilityInfo?.isReduceTransparencyEnabled === 'function') {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((enabled) => {
          if (active && !changed) setReduceTransparency(Boolean(enabled));
        })
        .catch(() => {});
    }
    const sub =
      typeof AccessibilityInfo?.addEventListener === 'function'
        ? AccessibilityInfo.addEventListener('reduceTransparencyChanged', (enabled) => {
            // A late query must not undo an event that came in after it started.
            changed = true;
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
  const recipe = palette.isDark ? APP_GLASS.night : APP_GLASS.day;
  const solid = glassPref === 'solid';
  const clear = glassPref === 'clear';
  const modal = surfaceRole === 'modal';
  const modalTint = designAlpha(palette.panel, 0.95);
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
            boxShadow: `0 18px 50px -18px ${designAlpha(APP_COLORS.black, recipe.shadow)}, inset 0 1px 0 ${palette.glassHighlight}`,
          } as unknown as ViewStyle)
        : {
            shadowColor: APP_COLORS.black,
            shadowOpacity: recipe.shadow,
            shadowRadius: 28,
            shadowOffset: { width: 0, height: 14 },
            elevation: 12,
          };

  const containerBase: ViewStyle = {
    borderRadius,
    overflow: 'hidden',
    borderWidth: chrome === 'none' ? 0 : SHAPE.rim,
    borderColor: chrome === 'none' ? 'transparent' : palette.glassBorder,
    ...shadowStyle,
  };

  // Blur and tint may both be unavailable. Never let a page show through text.
  const floorColor = surfaceRole === 'modal' ? { backgroundColor: palette.panel } : null;
  const modalFloor = floorColor ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, floorColor]} /> : null;

  if (supportsNativeGlass && NativeGlassView) {
    const GlassComp = NativeGlassView;
    const effectStyle = glassPref === 'clear' ? 'clear' : 'regular';
    const nativeWeight = (palette.isDark ? 0.24 : 0.36) * (clear ? 0.65 : 1);
    const resolvedTint = modal ? modalTint : tintColor ?? designAlpha(palette.panel, recipe.fill * nativeWeight);
    return (
      <GlassComp
        glassEffectStyle={effectStyle}
        tintColor={resolvedTint}
        colorScheme={palette.isDark ? 'dark' : 'light'}
        style={[containerBase, stripBackgroundColor(style)]}
      >
        {modal ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.panel }]}>
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: modalTint }]} />
          </View>
        ) : null}
        {children}
      </GlassComp>
    );
  }

  // The Android path has no blur target; keep the denser floor in androidGlassAlpha.
  // Never reuse a previous theme's RGB triplet for the fallback.
  const intensity = clear ? 25 : 50;
  const top = recipe.fill * (clear ? 0.66 : 1);
  const bottom = top - recipe.faint;
  const [topAlpha, bottomAlpha] = androidFallback && !modal
    ? androidGlassAlpha(glassPref, palette.isDark, top, bottom)
    : [top, bottom];
  const paint = (opacity: number) => modal ? modalTint : tintColor ?? designAlpha(palette.panel, opacity);
  const opaque = solid || modal;

  const webBackdropStyle: ViewStyle =
    Platform.OS === 'web' && glassPref !== 'solid'
      ? ({
          backdropFilter: `blur(${glassPref === 'clear' ? 14 : 22}px) saturate(1.3)`,
          WebkitBackdropFilter: `blur(${glassPref === 'clear' ? 14 : 22}px) saturate(1.3)`,
        } as unknown as ViewStyle)
      : {};

  const flatStyle: ViewStyle | undefined =
    typeof StyleSheet.flatten === 'function'
      ? StyleSheet.flatten(style)
      : (Array.isArray(style)
          ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
          : (style as ViewStyle | undefined));
  const resolvedBorderRadius =
    typeof flatStyle?.borderRadius === 'number' ? flatStyle.borderRadius : borderRadius;
  const androidTopLeftRadius =
    typeof flatStyle?.borderTopLeftRadius === 'number' ? flatStyle.borderTopLeftRadius : undefined;
  const androidTopRightRadius =
    typeof flatStyle?.borderTopRightRadius === 'number' ? flatStyle.borderTopRightRadius : undefined;
  const androidBottomLeftRadius =
    typeof flatStyle?.borderBottomLeftRadius === 'number' ? flatStyle.borderBottomLeftRadius : undefined;
  const androidBottomRightRadius =
    typeof flatStyle?.borderBottomRightRadius === 'number' ? flatStyle.borderBottomRightRadius : undefined;

  return (
    <View style={[containerBase, webBackdropStyle, style, opaque && { backgroundColor: palette.panel }]}>
      {Platform.OS === 'ios' && glassPref !== 'solid' ? (
        <BlurView
          pointerEvents="none"
          intensity={Math.max(12, intensity)}
          tint={palette.isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {solid ? (
        tintColor && !modal ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: tintColor }]} />
        ) : null
      ) : androidFallback ? (
        <AndroidLiquidGlass
          dark={palette.isDark}
          variant={glassPref}
          role={modal ? 'modal' : 'chrome'}
          borderRadius={resolvedBorderRadius}
          borderTopLeftRadius={androidTopLeftRadius}
          borderTopRightRadius={androidTopRightRadius}
          borderBottomLeftRadius={androidBottomLeftRadius}
          borderBottomRightRadius={androidBottomRightRadius}
          baseColor={palette.panel}
          tintColor={modal ? modalTint : tintColor}
          solidColor={palette.panel}
          reduceTransparency={reduceTransparency}
          showRim={chrome !== 'none'}
        />
      ) : (
        <LinearGradient
          pointerEvents="none"
          colors={[paint(topAlpha), paint(bottomAlpha)]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      )}
      {chrome !== 'none' && Platform.OS !== 'web' && !androidFallback ? (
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
