import React from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { AndroidLiquidGlass } from '../components/AndroidLiquidGlass';
import { useV3 } from './theme';

type BlurViewComponent = React.ComponentType<{
  intensity?: number;
  tint?: string;
  style?: StyleProp<ViewStyle>;
}>;

type GlassEffectModule = {
  GlassView: React.ComponentType<{
    glassEffectStyle?: 'clear' | 'regular';
    colorScheme?: 'dark' | 'light';
    isInteractive?: boolean;
    style?: StyleProp<ViewStyle>;
    children?: React.ReactNode;
  }>;
  isLiquidGlassAvailable: () => boolean;
};

type LinearGradientComponent = React.ComponentType<{
  colors: readonly [string, string, ...string[]];
  style?: StyleProp<ViewStyle>;
}>;

let blurViewCache: BlurViewComponent | null | undefined;
function getBlurView(): BlurViewComponent | null {
  if (blurViewCache !== undefined) return blurViewCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    blurViewCache = (require('expo-blur') as { BlurView?: BlurViewComponent }).BlurView ?? null;
  } catch {
    blurViewCache = null;
  }
  return blurViewCache;
}

let glassEffectCache: GlassEffectModule | null | undefined;
function getGlassEffect(): GlassEffectModule | null {
  if (glassEffectCache !== undefined) return glassEffectCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-glass-effect') as Partial<GlassEffectModule>;
    glassEffectCache = mod?.GlassView && typeof mod?.isLiquidGlassAvailable === 'function'
      ? (mod as GlassEffectModule)
      : null;
  } catch {
    glassEffectCache = null;
  }
  return glassEffectCache;
}

let linearGradientCache: LinearGradientComponent | null | undefined;
function getLinearGradient(): LinearGradientComponent | null {
  if (linearGradientCache !== undefined) return linearGradientCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    linearGradientCache = (require('expo-linear-gradient') as { LinearGradient?: LinearGradientComponent }).LinearGradient ?? null;
  } catch {
    linearGradientCache = null;
  }
  return linearGradientCache;
}

const WEB_BLUR = { backdropFilter: 'blur(26px) saturate(1.5)' } as object;

export interface V3GlassCapsuleProps extends ViewProps {
  /** 胶囊圆角，输入胶囊默认 36（对应 屏.css .gl），小型工具胶囊可传 24 或 16 */
  radius?: number;
  pressed?: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * 第三版磨砂输入胶囊与悬浮工具条容器（对应 屏.css .gl / .inp.gl）。
 * 严格遵守 INVARIANTS V4：仅用于悬浮按钮、工具栏与输入胶囊，不用于弹窗底色。
 * 当系统开启「降低透明度」或用户选择实色（glass === 'solid'）时自动降级为不透明底色。
 */
export function V3GlassCapsule({
  radius = 36,
  pressed = false,
  children,
  style,
  ...rest
}: V3GlassCapsuleProps) {
  const { c, dark, glass, reduced } = useV3();
  const boxStyle: StyleProp<ViewStyle> = [styles.capsule, { borderRadius: radius }, style];

  if (glass === 'solid') {
    return (
      <View
        {...rest}
        style={[boxStyle, { backgroundColor: c.sf, borderWidth: 1, borderColor: c.ln }]}
      >
        {children}
      </View>
    );
  }

  if (Platform.OS === 'ios') {
    const glassMod = getGlassEffect();
    if (glassMod && glassMod.isLiquidGlassAvailable()) {
      const { GlassView } = glassMod;
      return (
        <View {...rest} style={boxStyle}>
          <GlassView
            glassEffectStyle={glass}
            colorScheme={dark ? 'dark' : 'light'}
            isInteractive
            style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
          />
          {children}
        </View>
      );
    }
  }

  if (Platform.OS === 'android') {
    return (
      <View {...rest} style={boxStyle}>
        <AndroidLiquidGlass
          dark={dark}
          variant={glass}
          role="capsule"
          borderRadius={radius}
          baseColor={c.sf}
          solidColor={c.sf}
          pressed={pressed}
          reduced={reduced}
        />
        {children}
      </View>
    );
  }

  const BlurView = Platform.OS === 'web' ? null : getBlurView();
  const LinearGradient = getLinearGradient();

  return (
    <View {...rest} style={boxStyle}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
        {Platform.OS === 'web' ? (
          <View style={[StyleSheet.absoluteFill, WEB_BLUR]} />
        ) : BlurView ? (
          <BlurView
            intensity={40}
            tint={dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.sf }]} />
        )}
        {LinearGradient ? (
          <LinearGradient colors={c.glassFill} style={StyleSheet.absoluteFill} />
        ) : null}
      </View>
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: radius, borderWidth: 1, borderColor: c.ln },
          Platform.OS === 'web' ? ({ boxShadow: c.glassShadow } as unknown as ViewStyle) : null,
        ]}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingHorizontal: 14,
    gap: 8,
    overflow: 'hidden',
  },
});
