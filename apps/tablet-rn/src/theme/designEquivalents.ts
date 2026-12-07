/**
 * RN 无法插值的 3 类设计稿属性 → 等效做法（第七轮总设计师裁决第 2 条）。
 *
 * 裁决要求：`box-shadow` / `background-position` 扫光 / `filter` 这三类
 * **不准删、不准静默跳过**；每条要么用「带阴影的叠层 + 透明度动画」交叉淡入，
 * 要么用「渐变层 translateX」，要么用「两层透明度交叉淡入 / expo-blur 强度」。
 *
 * 本文件是这三类等效做法的唯一出口；组件只管用，不再各写一套。每条等效都在
 * `PARITY.md`「第七轮」的等效表里对上「设计原文 / 等效做法 / 截图对比」。
 *
 * 为什么等效而不是照搬：
 * - `box-shadow` 的 spread/blur 在 RN 里是静态样式，Reanimated 的原生插值不支持它，
 *   所以把它拆成「一层常驻外环 + 只动透明度和缩放」，视觉上等价于 spread 从小到大的光晕；
 * - `background-position` 在 RN 里没有渐变位移概念，所以改成一层 `LinearGradient`
 *   自己平移（CSS 的 100% 位移按自身宽度换算成 px）；
 * - `filter: blur()` / `drop-shadow()` 在原生没有等价滤镜，web 走内联 `filter`，
 *   原生用「模糊层与清晰层交叉淡入」或 expo-blur 的强度层近似。
 */
import { Platform } from 'react-native';
import type { CSSAnimationKeyframes, CSSAnimationTimingFunction } from 'react-native-reanimated';
import { designAdhocAnimation, designRuleFor } from './designAnimation';
import type { DesignAnimationProps } from './designAnimation';
import { designTimingFunction } from './designAnimation';
import type { DesignAnimationRule, DesignEasingSpec, DesignKeyframeName } from './designKeyframes.generated';

type Easings = DesignEasingSpec;

export interface EquivalentAnimationOptions {
  duration: number;
  easing: Easings;
  delay?: number;
  iterations?: number | 'infinite';
  direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  fillMode?: 'none' | 'forwards' | 'backwards' | 'both';
  reducedMotion?: boolean;
}

function timingOf(options: EquivalentAnimationOptions): CSSAnimationTimingFunction {
  return designTimingFunction(options.easing);
}

/**
 * `box-shadow: 0 0 0 Npx <color>` 一类「外环光晕」。
 *
 * 设计原文（逐条在账本里）：
 *   pulse        50%{box-shadow:0 0 0 8px color-mix(in srgb,var(--brass) 0%,transparent)}
 *   breathe      50%{box-shadow:0 10px 36px -4px color-mix(in srgb,var(--brass) 90%,transparent)}
 *   t6bump/t7bump/t3Bump 40%{transform:scale(1.1);box-shadow:0 0 0 8px color-mix(…24–28%…)}
 *   t5pulse      40%{transform:scale(1.14);box-shadow:0 0 0 4px var(--brass)}
 *   t2_warnpulse 0%,100%{opacity:.78;…}50%{opacity:1;box-shadow:0 0 18px 2px …}
 *
 * 等效：外环层几何固定（spread 最大值），只让透明度按设计稿关键帧起伏；
 * 与主体层的 `scale` 关键帧叠加后，观感等同设计稿的「光圈鼓一下」。
 */
export function designGlowAnimation(
  peakOpacity: number,
  options: EquivalentAnimationOptions,
): DesignAnimationProps | null {
  const keyframes: CSSAnimationKeyframes = {
    '0%': { opacity: 0 },
    '50%': { opacity: peakOpacity },
    '100%': { opacity: 0 },
  };
  return designAdhocAnimation(keyframes, {
    duration: options.duration,
    timingFunction: timingOf(options),
    delay: options.delay,
    iterations: options.iterations ?? 1,
    direction: options.direction ?? 'normal',
    fillMode: options.fillMode ?? 'none',
    reducedMotion: options.reducedMotion,
  });
}

/**
 * 按设计稿那条动画声明（`DESIGN_ANIMATION_RULES`）取时长/缓动/迭代/方向/fill，
 * 生成等效光晕的透明度关键帧：等效层不必再借语义名表（有些场景的关键帧在表里没有对应语义名，
 * 但设计稿原文的 `animation:` 声明是齐全的）。
 */
export function designGlowFromRule(
  name: DesignKeyframeName,
  peakOpacity: number,
  options: { reducedMotion?: boolean; delay?: number } = {},
): DesignAnimationProps | null {
  const rule: DesignAnimationRule | undefined = designRuleFor(name);
  if (!rule) return null;
  return designGlowAnimation(peakOpacity, {
    duration: rule.duration,
    easing: rule.easing,
    delay: options.delay ?? rule.delay,
    iterations: rule.iterations,
    direction: rule.direction,
    fillMode: rule.fillMode,
    reducedMotion: options.reducedMotion,
  });
}

/**
 * `background-position` 扫光（t5wave / b1tab_wave / t1Sweep）→ 渐变层平移。
 *
 * 设计原文：
 *   t5wave   0%{opacity:1;background-position:-60% 0} 100%{opacity:0;background-position:160% 0}
 *   b1tab_wave 0%{opacity:1;background-position:-50% 0} 100%{opacity:1;background-position:150% 0}
 *   t1Sweep  0%,65%{background-position:110% 0} 100%{background-position:-10% 0}
 *
 * 等效：把「背景图位移」换成「一整层渐变自己从 -宽 平移到 +宽」，
 * 透明度端点照设计稿原文保留（-60%→160% 对应 -0.6→1.6 个自身宽度）。
 * 调用方给这层一个 `FROM/TO` 乘数即可（不同场景的起止百分比不同）。
 */
export function designSweepAnimation(
  from: number,
  to: number,
  options: EquivalentAnimationOptions & { fadeOut?: boolean; holdOpacity?: boolean },
): DesignAnimationProps | null {
  // `holdOpacity` 对应设计稿 `b1tab_wave`（opacity 1→1，靠元素基础样式 opacity:0 在动画结束后隐形）。
  // 等效层没有 background-position，只有自己平移的渐变，所以必须显式写出这两条 opacity 关键帧，
  // 否则渐变层在动画期间也会被基础 opacity:0 隐掉。
  const keyframes: CSSAnimationKeyframes = options.fadeOut
    ? {
        '0%': { transform: [{ translateX: `${from * 100}%` }], opacity: 1 },
        '100%': { transform: [{ translateX: `${to * 100}%` }], opacity: 0 },
      }
    : options.holdOpacity
      ? {
          '0%': { transform: [{ translateX: `${from * 100}%` }], opacity: 1 },
          '100%': { transform: [{ translateX: `${to * 100}%` }], opacity: 1 },
        }
      : {
          '0%': { transform: [{ translateX: `${from * 100}%` }] },
          '100%': { transform: [{ translateX: `${to * 100}%` }] },
        };
  return designAdhocAnimation(keyframes, {
    duration: options.duration,
    timingFunction: timingOf(options),
    delay: options.delay,
    iterations: options.iterations ?? 1,
    direction: options.direction ?? 'normal',
    fillMode: options.fillMode ?? 'none',
    reducedMotion: options.reducedMotion,
  });
}

/**
 * `filter: blur()` 的交叉淡入（b1tab_land 的 0%→60%）。
 *
 * 设计原文：b1tab_land{0%{transform:translateY(-300px) scale(2.4);opacity:0;filter:blur(10px)}
 *                       60%{opacity:1;filter:blur(0)}100%{transform:none;opacity:1}}
 *
 * 等效：模糊层（`filter` / 原生 BlurView）只在前 60% 存在，靠这层的两条透明度关键帧
 * 与主体层交叉淡入——主体层本身的 transform/opacity 仍用设计稿生成的关键帧，
 * 所以位移、缩放、时长、缓动都没有被改写，被替换的只有 `filter` 本身。
 */
export function designBlurFadeAnimation(options: EquivalentAnimationOptions): DesignAnimationProps | null {
  const keyframes: CSSAnimationKeyframes = {
    '0%': { opacity: 1 },
    '60%': { opacity: 0 },
    '100%': { opacity: 0 },
  };
  return designAdhocAnimation(keyframes, {
    duration: options.duration,
    timingFunction: timingOf(options),
    delay: options.delay,
    iterations: options.iterations ?? 1,
    direction: options.direction ?? 'normal',
    fillMode: options.fillMode ?? 'both',
    reducedMotion: options.reducedMotion,
  });
}

/**
 * `filter: drop-shadow()` 辉光（t3xArcBreath）→ 独立辉光层。
 *
 * 设计原文：t3xArcBreath{0%,100%{opacity:.4}50%{opacity:.9;filter:drop-shadow(0 0 4px var(--brass))}}
 *
 * 等效：主体仍是设计稿的 opacity 关键帧（0.4→0.9），另加一层同形状辉光，
 * 透明度跟着同一条曲线走；原生与 web 都能跑到同一条曲线。
 */
export function designDropShadowGlowAnimation(
  peakOpacity: number,
  options: EquivalentAnimationOptions & { baseOpacity?: number },
): DesignAnimationProps | null {
  const baseOpacity = options.baseOpacity ?? 0;
  const keyframes: CSSAnimationKeyframes = {
    '0%': { opacity: baseOpacity },
    '50%': { opacity: peakOpacity },
    '100%': { opacity: baseOpacity },
  };
  return designAdhocAnimation(keyframes, {
    duration: options.duration,
    timingFunction: timingOf(options),
    delay: options.delay,
    iterations: options.iterations ?? 'infinite',
    direction: options.direction ?? 'normal',
    fillMode: options.fillMode ?? 'none',
    reducedMotion: options.reducedMotion,
  });
}

/** 浏览器 `filter` 能直接用；原生没有等价滤镜，由调用方决定走哪条等效。 */
export function supportsWebFilter(): boolean {
  return Platform.OS === 'web';
}
