/**
 * 设计稿 `@keyframes` → Reanimated 4 CSS 动画属性。
 *
 * 分工：
 * - `designKeyframes.generated.ts` 只放数据（从设计稿原文生成，测试与设计稿逐字对账）；
 * - 本文件是唯一把数据变成 Reanimated 能吃的属性的地方，组件只调这里。
 *
 * 三条语义要点（与浏览器一致，不许在本层「修正」）：
 * 1. `animation-timing-function` 作用在**每一段关键帧区间**内，不是整条时间轴。
 *    Reanimated 的 CSS 动画引擎与浏览器同语义，所以直接把设计稿的四数贝塞尔交过去。
 * 2. 过冲保留：`cubic-bezier(.3,1.6,.5,1)` 的 y 会大于 1，这是设计要的回弹，
 *    不准把进度钳在 [0,1]（第五轮对 `withTiming` 序列的钳位规则不适用于 CSS 关键帧）。
 * 3. 关键帧里写明的 `animation-timing-function`（逐段缓动）由生成器记在
 *    `keyframeEasings` 里，这里按偏移塞回该关键帧块，Reanimated 会照 CSS 语义执行。
 */
import * as Reanimated from 'react-native-reanimated';
import { css } from 'react-native-reanimated';
import type {
  CSSAnimationKeyframes,
  CSSAnimationTimingFunction,
  CSSKeyframesRule,
} from 'react-native-reanimated';
import { alpha as withAlpha } from './design';
import {
  DESIGN_ANIMATION_RULES,
  DESIGN_KEYFRAMES,
} from './designKeyframes.generated';
import type {
  DesignAnimationRule,
  DesignColorRef,
  DesignEasingSpec,
  DesignKeyframeName,
} from './designKeyframes.generated';

/** 设计稿里的四种缓动关键字（其余都是 cubic-bezier）。 */
const EASING_KEYWORDS: Record<string, CSSAnimationTimingFunction> = {
  linear: 'linear',
  ease: 'ease',
  'ease-in': 'ease-in',
  'ease-out': 'ease-out',
  'ease-in-out': 'ease-in-out',
};

/**
 * `css.keyframes` 的安全取用：单元测试把 `react-native-reanimated` 换成桩时没有 `css`，
 * 此时返回 null（组件照常渲染，只是不下发动画）。真实运行时缺导出由
 * `__tests__/designAnimation.test.tsx` 的守卫断言兜住。
 */
function makeKeyframesRule(keyframes: CSSAnimationKeyframes): CSSKeyframesRule | null {
  const factory = (css as { keyframes?: (value: CSSAnimationKeyframes) => CSSKeyframesRule } | undefined)
    ?.keyframes;
  if (typeof factory !== 'function') return null;
  return factory(keyframes);
}

/** 设计 token 名 → 当前主题的具体颜色（由调用方从 COLORS / designSpec 传进来）。 */
export type DesignColorPalette = Readonly<Record<string, string>>;

export interface DesignAnimationOptions {
  /** 当前主题颜色；缺 token 时该颜色声明被跳过（不猜颜色）。 */
  palette?: DesignColorPalette;
  /** 覆盖时长（毫秒）。设计稿同一关键帧在不同场景可能用不同时长。 */
  duration?: number;
  delay?: number;
  iterations?: number | 'infinite';
  direction?: DesignAnimationRule['direction'];
  fillMode?: DesignAnimationRule['fillMode'];
  /** 系统「减弱动态效果」：整条动画不下发。 */
  reducedMotion?: boolean;
  /** 覆盖设计稿里元素的基础样式（只在元素的实际基础值与设计稿不同时才需要）。 */
  base?: Readonly<Record<string, unknown>>;
}

/** Reanimated 的 CSS 动画属性集合（只含本条动画需要的字段）。 */
export interface DesignAnimationProps {
  animationName: CSSKeyframesRule;
  animationDuration: number;
  animationDelay?: number;
  animationTimingFunction: CSSAnimationTimingFunction;
  animationIterationCount?: number | 'infinite';
  animationDirection?: DesignAnimationRule['direction'];
  animationFillMode?: DesignAnimationRule['fillMode'];
}

/** 设计缓动（四数贝塞尔或关键字）→ Reanimated 的时序函数。过冲值原样保留。 */
/**
 * 贝塞尔/阶梯缓动的安全构造：单元测试把 `react-native-reanimated` 换成桩时没有
 * `cubicBezier` / `steps`，此时给一个带 `toString`/`normalize` 的等价对象
 * （Reanimated 的 `ParametrizedTimingFunction` 接口就是这个形状），
 * 断言里读到的仍是设计稿原文的 `cubic-bezier(...)`，不会把曲线悄悄换成别的。
 */
function makeCubicBezier(x1: number, y1: number, x2: number, y2: number): CSSAnimationTimingFunction {
  const factory = (Reanimated as unknown as {
    cubicBezier?: (a: number, b: number, c: number, d: number) => CSSAnimationTimingFunction;
  }).cubicBezier;
  if (typeof factory === 'function') return factory(x1, y1, x2, y2);
  return {
    toString: () => `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`,
    normalize: () => ({ name: 'cubicBezier', x1, y1, x2, y2 }),
  } as unknown as CSSAnimationTimingFunction;
}

function makeSteps(modifier: 'jump-start' | 'jump-end'): CSSAnimationTimingFunction {
  const factory = (Reanimated as unknown as {
    steps?: (n: number, m: string) => CSSAnimationTimingFunction;
  }).steps;
  if (typeof factory === 'function') return factory(1, modifier);
  return {
    toString: () => `steps(1, ${modifier})`,
    normalize: () => ({ name: 'steps', points: [] }),
  } as unknown as CSSAnimationTimingFunction;
}

export function designTimingFunction(easing: DesignEasingSpec): CSSAnimationTimingFunction {
  if (typeof easing === 'string') {
    if (easing === 'step-start') return makeSteps('jump-start');
    if (easing === 'step-end') return makeSteps('jump-end');
    return EASING_KEYWORDS[easing] ?? 'ease';
  }
  return makeCubicBezier(easing[0], easing[1], easing[2], easing[3]);
}

function resolveColor(ref: DesignColorRef, palette?: DesignColorPalette): string | null {
  if (ref.literal) return ref.literal;
  if (!ref.token) return null;
  const base = palette?.[ref.token];
  if (!base) return null;
  const opacity = ref.alpha ?? 1;
  if (opacity >= 1) return base;
  // 主题色都是 hex，直接用设计层的 alpha()（颜色字面量的唯一出口）
  return withAlpha(base, opacity);
}

/**
 * 生成可直接塞进 `style` 的关键帧对象。
 *
 * - 关键帧里的设计 token 颜色按 `palette` 换成具体色；
 * - 逐段缓动按偏移写回（`animationTimingFunction`）；
 * - 转不出任何属性的关键帧（例如只有 box-shadow 的 pulse）返回 null，
 *   让调用方明确走自己的实现，而不是渲染一条空动画。
 */
/** transform 数组的单位元（用于补齐关键帧缺的 0% 端点）。 */
function identityTransform(transform: unknown): unknown {
  if (!Array.isArray(transform)) return [];
  return transform.map((entry) => {
    const pair = Object.entries(entry as Record<string, unknown>)[0];
    if (!pair) return {};
    const [key, value] = pair;
    if (key === 'scale' || key === 'scaleX' || key === 'scaleY') return { [key]: 1 };
    if (key === 'skewX' || key === 'skewY') return { [key]: '0deg' };
    if (key === 'rotate' || key === 'rotateX' || key === 'rotateY' || key === 'rotateZ') return { [key]: '0deg' };
    if (typeof value === 'string' && value.endsWith('%')) return { [key]: '0%' };
    return { [key]: 0 };
  });
}

/**
 * 补齐 CSS 的隐式端点：
 * - 缺 `0%`：用组件给的 `base`（设计稿里元素自带的 base 样式），没有就给恒等值；
 * - 只有 `50%` 一类中间帧：`100%` 回落到 `0%`（CSS 的「起止都是基础值」）。
 *
 * 为什么必须补：浏览器会拿元素当前样式当隐式端点，Reanimated 的原生引擎不会；
 * 不补的话原生上只有半程。补齐用的值来自设计稿（ledger 的 `values[0]` 就是基础值）。
 */
function padImplicitEndpoints(
  blocks: Record<string, Record<string, unknown>>,
  base?: Record<string, unknown>,
) {
  const offsets = Object.keys(blocks);
  const numericOffsets = offsets
    .map((offset) => Number.parseFloat(offset))
    .filter((value) => Number.isFinite(value));
  const hasStart = numericOffsets.some((value) => value <= 0);
  const hasEnd = numericOffsets.some((value) => value >= 100);

  // 缺端点时，浏览器用的是元素的基础样式（设计稿里 `.outline{transform:…}` 这类）。
  // 基础样式由生成器从设计稿同选择器的规则里抽出来，随 animation 规则一起带过来。
  const endpointFor = (template: Record<string, unknown>): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    for (const property of Object.keys(template)) {
      if (base && base[property] !== undefined) {
        result[property] = base[property];
      } else if (property === 'transform') {
        // 基础样式没有 transform 时，隐式端点是 `transform:none`；
        // 这里写成同形状的恒等值（scale 1 / translate 0 / rotate 0deg），
        // 视觉与 none 相同，但立场间插值时不会缺项。
        result[property] = identityTransform(template.transform);
      } else if (property === 'opacity') {
        result[property] = 1;
      } else if (typeof template[property] === 'number') {
        result[property] = 0;
      }
    }
    return result;
  };

  const template = blocks[offsets[0] ?? ''] ?? {};
  if (!hasStart) {
    const start = endpointFor(template);
    if (Object.keys(start).length) blocks['0%'] = start;
  }
  if (!hasEnd) {
    const end = endpointFor(blocks['0%'] ?? template);
    if (Object.keys(end).length) blocks['100%'] = end;
  }
  // 基础样式给的 transform 可能比关键帧里的多一轴，保持形状一致
  void identityTransform;
}

export function designKeyframes(
  name: DesignKeyframeName,
  palette?: DesignColorPalette,
  base?: Record<string, unknown>,
): CSSAnimationKeyframes | null {
  const entry = DESIGN_KEYFRAMES[name];
  if (!entry) return null;
  const blocks: Record<string, Record<string, unknown>> = {};
  let hasContent = false;

  for (const [offset, style] of Object.entries(entry.keyframes)) {
    const block: Record<string, unknown> = { ...style };
    const colors = entry.tokenColors[offset as keyof typeof entry.tokenColors];
    if (colors) {
      for (const [property, ref] of Object.entries(colors)) {
        const resolved = resolveColor(ref as DesignColorRef, palette);
        if (resolved) block[property] = resolved;
      }
    }
    if (Object.keys(block).length > 0) hasContent = true;
    blocks[offset] = block;
  }
  if (!hasContent) return null;
  padImplicitEndpoints(blocks, base);

  for (const easing of entry.keyframeEasings) {
    blocks[easing.offset] = {
      ...(blocks[easing.offset] ?? {}),
      animationTimingFunction: designTimingFunction(easing.timingFunction as DesignEasingSpec),
    };
  }
  return blocks as CSSAnimationKeyframes;
}

/** 设计稿里第一条用到该关键帧的 animation 声明（同一名字可能有多条）。 */
export function designRuleFor(name: DesignKeyframeName): DesignAnimationRule | undefined {
  return DESIGN_ANIMATION_RULES.find((rule) => rule.name === name);
}

/** 按设计稿选择器取那条 animation 声明（组件按自己的场景选择器取，语义最贴近设计稿）。 */
export function designRuleForSelector(selector: string): DesignAnimationRule | undefined {
  return DESIGN_ANIMATION_RULES.find((rule) =>
    rule.selector.split(',').map((part) => part.trim()).includes(selector),
  );
}

/**
 * 组装一条 CSS 动画。
 *
 * @param name 设计稿关键帧名
 * @param ruleSelector 设计稿里那条声明对应的选择器（用来取这条用法的时长/迭代/方向/fill）
 * @param options 场景覆盖（例如同一关键帧在 app 里由事件触发，时长取设计稿那条）
 */
export function designAnimation(
  name: DesignKeyframeName,
  ruleSelector?: string | null,
  options: DesignAnimationOptions = {},
): DesignAnimationProps | null {
  if (options.reducedMotion) return null;
  const rule =
    (ruleSelector ? designRuleForSelector(ruleSelector) : undefined) ?? designRuleFor(name);
  if (!rule) return null;
  const keyframes = designKeyframes(name, options.palette, options.base ?? rule.base);  if (!keyframes) return null;

  const rule_ = makeKeyframesRule(keyframes);
  if (!rule_) return null;
  const props: DesignAnimationProps = {
    animationName: rule_,
    animationDuration: options.duration ?? rule.duration,
    animationTimingFunction: designTimingFunction(rule.easing),
  };
  const delay = options.delay ?? rule.delay;
  if (delay) props.animationDelay = delay;
  const iterations = options.iterations ?? rule.iterations;
  if (iterations !== 1) props.animationIterationCount = iterations;
  const direction = options.direction ?? rule.direction;
  if (direction !== 'normal') props.animationDirection = direction;
  const fillMode = options.fillMode ?? rule.fillMode;
  if (fillMode !== 'none') props.animationFillMode = fillMode;
  return props;
}

/**
 * 直接用「手写关键帧对象」组装一条 CSS 动画。
 *
 * 只给 `designEquivalents.ts` 用：RN 无法插值的三类属性（`box-shadow` 光晕、
 * `background-position` 扫光、`filter` 模糊/辉光）按第七轮总设计师裁决改用
 * 「叠层 + 透明度/位移」等效，那条等效的关键帧不是设计稿原文，因此不能混进
 * `DESIGN_KEYFRAMES`（那是与设计稿逐字对账的生成数据）。
 * 其余任何地方都必须走 `designAnimation()`。
 */
export function designAdhocAnimation(
  keyframes: CSSAnimationKeyframes,
  options: {
    duration: number;
    timingFunction: CSSAnimationTimingFunction;
    delay?: number;
    iterations?: number | 'infinite';
    direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
    fillMode?: 'none' | 'forwards' | 'backwards' | 'both';
    reducedMotion?: boolean;
  },
): DesignAnimationProps | null {
  if (options.reducedMotion) return null;
  const rule = makeKeyframesRule(keyframes);
  if (!rule) return null;
  const props: DesignAnimationProps = {
    animationName: rule,
    animationDuration: options.duration,
    animationTimingFunction: options.timingFunction,
  };
  if (options.delay) props.animationDelay = options.delay;
  const iterations = options.iterations ?? 1;
  if (iterations !== 1) props.animationIterationCount = iterations;
  if (options.direction && options.direction !== 'normal') props.animationDirection = options.direction;
  if (options.fillMode && options.fillMode !== 'none') props.animationFillMode = options.fillMode;
  return props;
}

/** CSS transition 属性集合（只含用到的字段）。 */
export interface DesignTransitionProps {
  transitionProperty: readonly string[];
  transitionDuration: number | readonly number[];
  transitionTimingFunction: CSSAnimationTimingFunction | readonly CSSAnimationTimingFunction[];
  transitionDelay?: number | readonly number[];
}

export interface DesignTransitionOptions {
  duration: number | readonly number[];
  timingFunction: readonly DesignEasingSpec[];
  delay?: number | readonly number[];
  reducedMotion?: boolean;
}

/**
 * 设计稿里用 `transition` 驱动的那一半动效（例如 `#sH.open .orb` 的开本放大）。
 *
 * 与关键帧动画同源同义：时长与曲线照设计稿原文，逐属性一一对应；
 * 过冲曲线原样下发（CSS 的 transition 与 animation 一样允许 y>1）。
 */
export function designTransition(
  properties: readonly string[],
  options: DesignTransitionOptions,
): DesignTransitionProps | null {
  if (options.reducedMotion) return null;
  const timing = options.timingFunction.map((value) => designTimingFunction(value));
  const props: DesignTransitionProps = {
    transitionProperty: properties,
    transitionDuration: options.duration,
    transitionTimingFunction: timing.length === 1 ? timing[0]! : timing,
  };
  if (options.delay) props.transitionDelay = options.delay;
  return props;
}

/**
 * 一次性/循环动画的通用包装：需要「触发一次后停住」的时刻用 `fillMode: 'both'`，
 * 需要无限循环的环境动效直接用设计稿的 `infinite`，不要自己造次数。
 */
export const DESIGN_ANIMATION_SELECTORS = DESIGN_ANIMATION_RULES.map((rule) => rule.selector);
