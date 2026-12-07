/**
 * 三类「RN 无法插值」的设计稿效果的共用实现（第七轮总设计师裁决第 2 条）。
 *
 * 只有这里和 `src/theme/designEquivalents.ts` 允许写「等效层」：
 * - `DesignGlowLayer`：`box-shadow: 0 0 0 Npx <color>` 的外环光晕 → 常驻外环 + 透明度关键帧；
 * - `DesignSweepLayer`：`background-position` 扫光 → `LinearGradient` 自己 translateX；
 * - `DesignBlurLayer`：`filter: blur()` → 模糊层与主体层交叉淡入（web 内联 filter，原生 expo-blur）。
 *
 * 组件用它们时，动画属性一律由 `designEquivalents.ts` 产出（时长/缓动/迭代仍取自设计稿），
 * 不要在这里另写毫秒数或曲线。
 */
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { MotionView } from '../theme/cssMotion';
import type { DesignAnimationProps } from '../theme/designAnimation';

type LinearGradientComponent = React.ComponentType<{
  colors: string[];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  style?: StyleProp<ViewStyle>;
}>;

let linearGradientModule: LinearGradientComponent | null | undefined;
function getLinearGradient(): LinearGradientComponent | null {
  if (linearGradientModule !== undefined) return linearGradientModule;
  try {
    linearGradientModule = (require('expo-linear-gradient') as { LinearGradient: LinearGradientComponent }).LinearGradient;
  } catch {
    linearGradientModule = null;
  }
  return linearGradientModule;
}

/**
 * `expo-blur` 用惰性 require：它的原生模块在个别 jsdom 测试套件里无法初始化
 * （`expo-constants` 的 EXDevLauncher 取不到），但那条路径只在原生端才会用到，
 * 所以取不到就退回「单层 + 透明度」——测试仍能渲染，原生端正常拿到 BlurView。
 */
type BlurViewComponent = React.ComponentType<{
  intensity?: number;
  tint?: 'light' | 'dark' | 'default';
  style?: StyleProp<ViewStyle>;
}>;

let blurViewModule: BlurViewComponent | null | undefined;
function getBlurView(): BlurViewComponent | null {
  if (blurViewModule !== undefined) return blurViewModule;
  try {
    blurViewModule = (require('expo-blur') as { BlurView: BlurViewComponent }).BlurView;
  } catch {
    blurViewModule = null;
  }
  return blurViewModule;
}

function motionStyle(animation: DesignAnimationProps | null): Record<string, unknown> | null {
  return animation ? ({ ...animation } as unknown as Record<string, unknown>) : null;
}

/** 外环光晕层：几何固定，透明度由关键帧驱动（`box-shadow` 的等效）。 */
export function DesignGlowLayer({
  testID,
  animation,
  color,
  borderRadius,
  spread,
  style,
  blur,
}: {
  testID?: string;
  animation: DesignAnimationProps | null;
  color: string;
  borderRadius: number;
  spread: number;
  blur?: number;
  style?: StyleProp<ViewStyle>;
}) {
  if (!animation) return null;
  return (
    <MotionView
      testID={testID}
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          top: -spread,
          left: -spread,
          right: -spread,
          bottom: -spread,
          borderRadius: borderRadius + spread,
          backgroundColor: color,
          opacity: 0,
          ...(blur ? { boxShadow: `0 0 ${blur}px ${color}` } : null),
        },
        style,
        motionStyle(animation),
      ]}
    />
  );
}

/**
 * 扫光层：一层渐变自己平移（`background-position` 的等效）。
 * `width` 是渐变带宽度占父层的比例；父层需要 `overflow: 'hidden'`。
 */
export function DesignSweepLayer({
  animation,
  colors,
  width = '60%',
  skew = '-18deg',
  style,
}: {
  animation: DesignAnimationProps | null;
  colors: readonly [string, string, ...string[]];
  width?: ViewStyle['width'];
  skew?: string;
  style?: StyleProp<ViewStyle>;
}) {
  if (!animation) return null;
  return (
    <MotionView
      pointerEvents="none"
      style={[
        { position: 'absolute', top: 0, bottom: 0, left: 0, width },
        style,
        motionStyle(animation),
      ]}
    >
      {(() => {
        const Gradient = getLinearGradient();
        if (!Gradient) {
          return (
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: colors[Math.floor(colors.length / 2)] ?? 'transparent', transform: [{ skewX: skew }] },
              ]}
            />
          );
        }
        return (
          <Gradient
            colors={colors as unknown as [string, string, ...string[]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={[StyleSheet.absoluteFill, { transform: [{ skewX: skew }] }]}
          />
        );
      })()}
    </MotionView>
  );
}

/**
 * 模糊层：web 用内联 `filter: blur(px)`（与设计稿同一个滤镜），原生用 expo-blur 的强度层，
 * 两者的透明度都由 `designBlurFadeAnimation` 的关键帧驱动，主体层在它下面照常跑设计稿关键帧。
 */
export function DesignBlurLayer({
  animation,
  blurPx,
  tint = 'default',
  intensity = 40,
  children,
  style,
}: {
  animation: DesignAnimationProps | null;
  blurPx: number;
  tint?: 'light' | 'dark' | 'default';
  intensity?: number;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  if (!animation) return null;
  const isWeb = Platform.OS === 'web';
  return (
    <MotionView
      pointerEvents="none"
      style={[
        { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
        style,
        isWeb ? ({ filter: `blur(${blurPx}px)` } as unknown as ViewStyle) : null,
        motionStyle(animation),
      ]}
    >
      {isWeb ? children : null}
      {isWeb ? null : (
        <View style={StyleSheet.absoluteFill}>
          {(() => {
            const Blur = getBlurView();
            return Blur ? <Blur intensity={intensity} tint={tint} style={StyleSheet.absoluteFill} /> : null;
          })()}
          {children}
        </View>
      )}
    </MotionView>
  );
}
