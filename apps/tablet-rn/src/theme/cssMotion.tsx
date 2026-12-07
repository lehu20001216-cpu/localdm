import React from 'react';
import { Pressable, Text, View } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import type { Palette } from './tokens';
import type { DesignColorPalette } from './designAnimation';

/**
 * CSS 动画（`animationName` / `transition*`）只有 Reanimated 的 **CSS 版** 组件才会接管：
 * 普通 `Animated.View` 会把这些属性过滤掉，动画根本不会发生（见
 * `react-native-reanimated/src/createAnimatedComponent/PropsFilter.tsx` 与
 * `css/component/AnimatedComponent.tsx` 的 `IS_JEST` 分支）。所以平板里凡是走设计稿
 * 关键帧的元素，都用这里的 `MotionView` / `MotionText`。
 *
 * 为什么这里做「取不到就退回普通组件」的兜底：
 * 单元测试里 `react-native-reanimated` 被 mock（不需要 worklets 运行时），mock 里通常没有
 * `createCSSAnimatedComponent`。兜底让这些测试仍然能渲染组件、断言结构与文案；
 * 真实运行时导出一旦缺失，`__tests__/designAnimation.test.ts` 的守卫会直接失败，
 * 因此不会把「原生上动画其实没跑」藏起来。
 */
type CreateCSSComponent = (component: unknown) => React.ComponentType<Record<string, unknown>>;

const createCSSComponent = (Reanimated as unknown as { createCSSAnimatedComponent?: CreateCSSComponent })
  .createCSSAnimatedComponent;

const MotionView = (createCSSComponent
  ? createCSSComponent(View)
  : (View as unknown)) as React.ComponentType<Record<string, unknown>>;

const MotionText = (createCSSComponent
  ? createCSSComponent(Text)
  : (Text as unknown)) as React.ComponentType<Record<string, unknown>>;

const MotionPressable = (createCSSComponent
  ? createCSSComponent(Pressable)
  : (Pressable as unknown)) as React.ComponentType<Record<string, unknown>>;

export { MotionPressable, MotionView, MotionText };

/**
 * 设计 token → 当前主题色。设计稿关键帧里只出现 `--brass` / `--ink` / `--warn` / `--line`
 * 这几个 token，这里按主题给值，不猜别的。
 */
export function designPalette(palette: Palette): DesignColorPalette {
  return {
    brass: palette.brass,
    ink: palette.ink,
    ink2: palette.ink2,
    ink3: palette.ink3,
    warn: palette.warn,
    line: palette.line,
    panel: palette.panel,
    paper: palette.paper,
    paperInk: palette.paperInk,
  };
}
