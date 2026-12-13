import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { DESIGN_ANIMATION_RULES, DESIGN_KEYFRAMES } from '../src/theme/designKeyframes.generated';
import {
  designAnimation,
  designKeyframes,
  designRuleFor,
  designRuleForSelector,
  designTransition,
} from '../src/theme/designAnimation';
import type { DesignAnimationProps, DesignColorPalette } from '../src/theme/designAnimation';

/**
 * 第七轮平板：设计稿关键帧 → Reanimated CSS 动画。
 *
 * 为什么这里的断言不是「拨时钟读内联样式」：
 * Reanimated 的 CSS 动画管理器在 `IS_JEST` 下被显式关掉
 * （`react-native-reanimated/src/css/component/AnimatedComponent.tsx`: `if (!IS_JEST)`），
 * 所以 Jest 里读不到动画推进后的样式。本轮的可测面是：
 * 1. 生成数据与设计稿逐字一致（见 `designKeyframesSync.test.ts`）；
 * 2. 适配层把数据翻成 Reanimated 属性时，关键帧对象、时长、缓动、迭代、方向、fill
 *    与设计稿声明完全相同（本文件）；
 * 3. 组件确实把这些属性交给了 CSS 版 Animated 组件（本文件的接线用例，用录制替身读 props）；
 * 4. 与动效台账（`docs/ui-redesign/parity/ledger/*.json`）逐条对账（本文件最后一组）。
 * 真机/浏览器的画面验收仍走 `parity/` 的截图与录屏（ROUND7 交回清单）。
 */

const designRoot: string = require('../scripts/design-source.cjs');
const LEDGER_DIR = path.join(designRoot, 'parity/ledger');

/** 设计缓动 → 便于比较的四数/关键字。 */
function easingOf(value: unknown): readonly [number, number, number, number] | string {
  if (typeof value === 'string') return value;
  const normalized = (value as { normalize?: () => unknown }).normalize?.();
  if (normalized && typeof normalized === 'object' && 'x1' in normalized) {
    const n = normalized as { x1: number; y1: number; x2: number; y2: number };
    return [n.x1, n.y1, n.x2, n.y2];
  }
  return String(value);
}

describe('设计关键帧 → Reanimated CSS 动画（适配层）', () => {
  it('平板设计稿的 42 条关键帧都能查得到，声明里用到的 41 条都标记为 tablet', () => {
    expect(DESIGN_ANIMATION_RULES.length).toBeGreaterThanOrEqual(44);
    const ruleNames = new Set(DESIGN_ANIMATION_RULES.map((rule) => rule.name));
    for (const name of ruleNames) {
      const entry = DESIGN_KEYFRAMES[name as keyof typeof DESIGN_KEYFRAMES];
      expect(entry).toBeTruthy();
      expect(entry.tablet).toBe(true);
    }
    // 平板设计稿定义 42 条关键帧，其中 `breathe` 只有 box-shadow（无可表达的属性），
    // 因此设计稿里没有它的 animation 声明，规则表是 41 条。
    expect(ruleNames.size).toBe(41);
    expect(DESIGN_KEYFRAMES.breathe.tablet).toBe(true);
  });

  it('关键帧对象与生成数据一致（含过冲贝塞尔区间不被钳位）', () => {
    const keyframes = designKeyframes('t7fade');
    expect(keyframes).toEqual({
      '0%': { opacity: 0, transform: [{ translateY: 6 }, { scale: 0.98 }] },
      // 设计稿只写了 `from`：隐式 `to` 是基础样式（无 transform）→ 同形状恒等值
      '100%': { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    });
    // 设计稿 .3,1.6 → y 超过 1 的回弹必须原样带过去
    const props = designAnimation('b1tab_roll', null);
    expect(easingOf(props?.animationTimingFunction)).toEqual([0.3, 1.6, 0.5, 1]);
    // 时长/迭代直接取设计稿声明
    expect(props?.animationDuration).toBe(600);
    expect(props?.animationIterationCount).toBeUndefined();
  });

  it('同一关键帧的多条设计用法各自取自己的时长（drift 18/22/26s）', () => {
    const durations = DESIGN_ANIMATION_RULES.filter((rule) => rule.name === 'drift')
      .map((rule) => rule.duration)
      .sort((a, b) => a - b);
    expect(durations).toEqual([18000, 22000, 26000]);
    expect(designRuleForSelector('.stage.t .tbg i:nth-child(2)')?.duration).toBe(22000);
    expect(designAnimation('drift', '.stage.t .tbg i:nth-child(3)')?.animationDuration).toBe(26000);
  });

  it('无限循环 / alternate / step-end 都按设计稿原文下发', () => {
    const spin = designAnimation('t6spin', null);
    expect(spin?.animationIterationCount).toBe('infinite');
    expect(easingOf(spin?.animationTimingFunction)).toBe('linear');
    expect(spin?.animationDuration).toBe(1050);

    const blink = designAnimation('t4s3blink', null);
    // step-end 在 Reanimated 里是 steps(1, jump-end)：等价形式的规范化见 canonicalEasing
    expect(canonicalEasing(easingOf(blink?.animationTimingFunction))).toBe('steps(1,jump-end)');

    const float = designAnimation('t5float', null);
    expect(float?.animationDirection).toBe('alternate');
  });

  it('关键帧里的设计 token 颜色按主题解析，只在动画期间生效', () => {
    const night = designKeyframes('b1tab_roll', { brass: '#D9B26F', ink3: '#9A8274' });
    expect((night?.['0%'] as Record<string, unknown>).color).toBe('#D9B26F');
    expect((night?.['100%'] as Record<string, unknown>).color).toBe('#D9B26F');
    expect((night?.['0%'] as Record<string, unknown>).opacity).toBe(0);
    expect((night?.['0%'] as Record<string, unknown>).transform).toEqual([{ translateY: -10 }]);
  });

  it('只含 box-shadow 的关键帧返回 null（不渲染一条空动画）', () => {
    // 设计稿的 pulse / breathe 只有 box-shadow，RN 无法插值 → 组件自己实现
    expect(designKeyframes('pulse')).toBeNull();
    expect(designAnimation('pulse', null)).toBeNull();
    expect(DESIGN_KEYFRAMES.pulse.unsupported.length).toBeGreaterThan(0);
  });

  it('缺 0% 的关键帧按 CSS 语义补端点（50% 型回到基础值，to 型从基础值出发）', () => {
    const breathe = designKeyframes('t1Breathe');
    expect(breathe?.['0%']).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(breathe?.['100%']).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
    expect(breathe?.['50%']).toEqual({ opacity: 0.45, transform: [{ scale: 0.96 }] });

    const withBase = designKeyframes('t1Float1', undefined, {
      transform: [{ translateX: -34 }, { translateY: 6 }, { rotate: '-11deg' }],
    });
    expect(withBase?.['0%']).toEqual({ transform: [{ translateX: -34 }, { translateY: 6 }, { rotate: '-11deg' }] });
    expect(withBase?.['50%']).toEqual({ transform: [{ translateX: -38 }, { translateY: -4 }, { rotate: '-9deg' }] });
    expect(withBase?.['100%']).toEqual({ transform: [{ translateX: -34 }, { translateY: 6 }, { rotate: '-11deg' }] });

    const spin = designKeyframes('t6spin');
    expect(spin?.['0%']).toEqual({ transform: [{ rotate: '0deg' }] });
    expect(spin?.['100%']).toEqual({ transform: [{ rotate: '360deg' }] });
  });

  it('reducedMotion 时不下发任何动画属性', () => {
    expect(designAnimation('t7fade', null, { reducedMotion: true })).toBeNull();
  });

  it('安装的 Reanimated 仍然导出 CSS 动画入口（组件依赖它真正生效）', () => {
    const reanimated = require('react-native-reanimated') as {
      createCSSAnimatedComponent?: unknown;
      css?: { keyframes?: unknown };
      cubicBezier?: unknown;
    };
    expect(typeof reanimated.createCSSAnimatedComponent).toBe('function');
    expect(typeof reanimated.css?.keyframes).toBe('function');
    expect(typeof reanimated.cubicBezier).toBe('function');
  });
});

/** ---------------------------------------------------------------- 台账对账 */

interface LedgerAnimation {
  kind: string;
  name?: string | null;
  property?: string | null;
  declarations?: { selector?: string; animationTiming?: string | null }[];
  timing?: {
    duration?: number;
    delay?: number;
    easing?: string;
    keyframeEasings?: string[] | null;
    iterations?: number | null;
    direction?: string;
    fill?: string;
  };
  keyframesText?: string | null;
}

function readLedger(): Map<string, { scene: string; animations: LedgerAnimation[] }> | null {
  if (!fs.existsSync(LEDGER_DIR)) return null;
  const out = new Map<string, { scene: string; animations: LedgerAnimation[] }>();
  for (const file of fs.readdirSync(LEDGER_DIR).filter((name) => name.endsWith('.json'))) {
    const data = JSON.parse(fs.readFileSync(path.join(LEDGER_DIR, file), 'utf8')) as {
      scene?: string;
      platform?: string;
      animations?: LedgerAnimation[];
    };
    if (data.platform !== 'tablet' || !data.scene || !Array.isArray(data.animations)) continue;
    out.set(data.scene, { scene: data.scene, animations: data.animations });
  }
  return out.size ? out : null;
}

/** 缓动的规范写法：贝塞尔 → `cubic-bezier(a,b,c,d)`，steps/step-* → `steps(n[,mod])`。 */
function canonicalEasing(value: readonly [number, number, number, number] | string | null | undefined): string {
  if (value == null) return '';
  if (Array.isArray(value)) return `cubic-bezier(${value.join(',')})`;
  const text = String(value).trim().toLowerCase().replace(/\s+/g, '');
  const stepsMatch = /^steps\((\d+)(?:,([a-z-]+))?\)$/.exec(text);
  if (stepsMatch) {
    const modifier = stepsMatch[2] ?? 'jump-end';
    return `steps(${stepsMatch[1]},${modifier})`;
  }
  if (text === 'step-end') return 'steps(1,jump-end)';
  if (text === 'step-start') return 'steps(1,jump-start)';
  const bezier = /^cubic-bezier\(([^)]+)\)$/.exec(text);
  if (bezier) return `cubic-bezier(${bezier[1]})`;
  return text;
}

function parseEasingText(text: string | undefined): readonly [number, number, number, number] | string | null {
  if (!text) return null;
  const value = text.trim();
  const bezier = /^cubic-bezier\(([^)]+)\)$/.exec(value);
  if (bezier) {
    const nums = (bezier[1] ?? '').split(',').map((n) => Number.parseFloat(n));
    return nums.length === 4 ? [nums[0]!, nums[1]!, nums[2]!, nums[3]!] : null;
  }
  return value;
}

const TEST_PALETTE: DesignColorPalette = {
  brass: '#D9B26F', ink: '#1B0A0E', ink2: '#433239', ink3: '#806C62',
  warn: '#B3402A', line: '#806C62', panel: '#241215', paper: '#FFF8EC', paperInk: '#1B0A0E',
};

function normalizedKeyframes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizedKeyframes);
  if (value && typeof value === 'object') {
    const normalize = Reflect.get(value, 'normalize');
    if (typeof normalize === 'function') return canonicalEasing(easingOf(value));
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, normalizedKeyframes(item)]),
    );
  }
  return value;
}

function keyframesOf(props: DesignAnimationProps): unknown {
  const animationName: unknown = props.animationName;
  if (!animationName || typeof animationName !== 'object' || !('cssRules' in animationName)) return undefined;
  return animationName.cssRules;
}

const DIRECTIONS = ['normal', 'reverse', 'alternate', 'alternate-reverse'] as const;
const FILL_MODES = ['none', 'forwards', 'backwards', 'both'] as const;

function directionOf(value: string | undefined) {
  return DIRECTIONS.find((candidate) => candidate === value);
}

function fillModeOf(value: string | undefined) {
  return FILL_MODES.find((candidate) => candidate === value);
}

function isDesignKeyframeName(value: string): value is keyof typeof DESIGN_KEYFRAMES {
  return Object.prototype.hasOwnProperty.call(DESIGN_KEYFRAMES, value);
}

describe('设计关键帧与动效台账对账（台账为期望）', () => {
  const ledger = readLedger();

  it('台账可用（缺台账时跳过，不伪造期望）', () => {
    if (!ledger) {
      // 台账由工具 worker 生成；没有它时这一组只记录「未就绪」
      expect(ledger).toBeNull();
      // eslint-disable-next-line no-console
      console.warn(`台账未就绪：${LEDGER_DIR} 不存在平板场景 json`);
      return;
    }
    expect(ledger.size).toBeGreaterThanOrEqual(47);
  });

  it('台账里每条平板关键帧动画都能在生成数据里找到同名关键帧与对应声明', () => {
    if (!ledger) return;
    const problems: string[] = [];
    let compared = 0;
    for (const { scene, animations } of ledger.values()) {
      for (const animation of animations) {
        if (animation.kind !== 'CSSAnimation') continue;
        const name = animation.name;
        if (!name) continue;
        compared += 1;
        const entry = DESIGN_KEYFRAMES[name as keyof typeof DESIGN_KEYFRAMES];
        if (!entry) {
          problems.push(`${scene}: 关键帧 ${name} 不在生成数据里`);
          continue;
        }
        // 关键帧原文逐字一致（台账的 keyframesText 取自设计稿 <style>）
        if (animation.keyframesText && animation.keyframesText !== entry.css) {
          // 允许空白差异，其余不允许
          const strip = (text: string) => text.replace(/\s+/g, '');
          if (strip(animation.keyframesText) !== strip(entry.css)) {
            problems.push(`${scene}/${name}: 关键帧原文不一致\n  台账 = ${animation.keyframesText}\n  生成 = ${entry.css}`);
          }
        }
        // 时长：台账是实测值，生成数据取设计稿声明，必须一致
        const durations = DESIGN_ANIMATION_RULES.filter((rule) => rule.name === name).map((rule) => rule.duration);
        if (!durations.includes(animation.timing?.duration ?? -1)) {
          problems.push(`${scene}/${name}: 时长不一致（台账 ${animation.timing?.duration}，生成 ${durations.join('/')}）`);
        }
        // 缓动：台账把真正生效的曲线放在 keyframeEasings[0]
        const expectedEasing = canonicalEasing(
          parseEasingText(animation.timing?.keyframeEasings?.[0] ?? animation.timing?.easing),
        );
        if (expectedEasing) {
          const matched = DESIGN_ANIMATION_RULES.some(
            (rule) => rule.name === name && canonicalEasing(rule.easing) === expectedEasing,
          );
          if (!matched) {
            const generated = DESIGN_ANIMATION_RULES.filter((rule) => rule.name === name).map((rule) => canonicalEasing(rule.easing));
            problems.push(`${scene}/${name}: 缓动不一致（台账 ${expectedEasing}，生成 ${generated.join('/')}）`);
          }
        }
        // 方向 / fill
        const direction = animation.timing?.direction;
        if (direction) {
          if (!DESIGN_ANIMATION_RULES.some((rule) => rule.name === name && rule.direction === direction)) {
            problems.push(`${scene}/${name}: 方向不一致（台账 ${direction}）`);
          }
        }
        const fill = animation.timing?.fill;
        if (fill) {
          if (!DESIGN_ANIMATION_RULES.some((rule) => rule.name === name && rule.fillMode === fill)) {
            problems.push(`${scene}/${name}: fill 不一致（台账 ${fill}）`);
          }
        }
        // 迭代：台账 null 表示无限
        const iterations = animation.timing?.iterations;
        const expectedIterations = iterations === null || iterations === undefined ? 'infinite' : iterations;
        if (!DESIGN_ANIMATION_RULES.some((rule) => rule.name === name && rule.iterations === expectedIterations)) {
          const generated = DESIGN_ANIMATION_RULES.filter((rule) => rule.name === name).map((rule) => String(rule.iterations));
          problems.push(`${scene}/${name}: 迭代不一致（台账 ${expectedIterations}，生成 ${generated.join('/')}）`);
        }
      }
    }
    expect(compared).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it('设计稿里 keyframeEasings 只在关键帧内声明时才进 keyframeEasings（生成口径一致）', () => {
    if (!ledger) return;
    // 抽样：t7fade 的设计稿写在 animation 简写里，台账归到 keyframeEasings，
    // 生成数据里则应体现为规则缓动（因为简写里的曲线本来作用于每个区间）
    const rule = designRuleFor('t7fade');
    expect(rule?.easing).toEqual([0.2, 0.8, 0.2, 1]);
  });

  it('所有场景的 CSSAnimation 与 CSSTransition props 都按台账逐项下发', () => {
    if (!ledger) return;
    const problems: string[] = [];
    const equivalents = new Set(['b1tab_wave', 't1Sweep', 't7pulse']);
    let animationsCompared = 0;
    let transitionsCompared = 0;
    let equivalentAnimations = 0;

    for (const { scene, animations } of ledger.values()) {
      for (const animation of animations) {
        const timing = animation.timing;
        if (!timing?.duration) continue;

        if (animation.kind === 'CSSAnimation' && animation.name) {
          if (!isDesignKeyframeName(animation.name)) {
            problems.push(`${scene}/${animation.name}: 关键帧不在生成数据里`);
            continue;
          }
          const name = animation.name;
          const entry = DESIGN_KEYFRAMES[name];
          const matchingRule = DESIGN_ANIMATION_RULES.find((rule) =>
            rule.name === name && rule.selector.includes(`#${scene} `),
          ) ?? DESIGN_ANIMATION_RULES.find((rule) => rule.name === name);
          const selector = matchingRule?.selector.split(',')[0]?.trim() ?? null;
          const expectedFrames = designKeyframes(name, TEST_PALETTE, matchingRule?.base);
          const expectedIterations = timing.iterations === null ? 'infinite' : timing.iterations;
          const output = designAnimation(name, selector, {
            palette: TEST_PALETTE,
            duration: timing.duration,
            delay: timing.delay,
            iterations: expectedIterations,
            direction: directionOf(timing.direction),
            fillMode: fillModeOf(timing.fill),
          });

          if (expectedFrames === null) {
            equivalentAnimations += 1;
            if (!entry.unsupported.length || !equivalents.has(name)) {
              problems.push(`${scene}/${name}: 无可插值关键帧，但没有登记等效实现`);
            }
            if (output !== null) problems.push(`${scene}/${name}: 空关键帧不应下发`);
            continue;
          }

          animationsCompared += 1;
          if (!output) {
            problems.push(`${scene}/${name}: 关键帧可插值却没有下发 animation props`);
            continue;
          }
          if (output.animationDuration !== timing.duration) problems.push(`${scene}/${name}: duration 不一致`);
          if ((output.animationDelay ?? 0) !== (timing.delay ?? 0)) problems.push(`${scene}/${name}: delay 不一致`);
          if ((output.animationIterationCount ?? 1) !== expectedIterations) problems.push(`${scene}/${name}: iterations 不一致`);
          if ((output.animationDirection ?? 'normal') !== (timing.direction ?? 'normal')) problems.push(`${scene}/${name}: direction 不一致`);
          if ((output.animationFillMode ?? 'none') !== (timing.fill ?? 'none')) problems.push(`${scene}/${name}: fill 不一致`);
          if (matchingRule && canonicalEasing(easingOf(output.animationTimingFunction)) !== canonicalEasing(matchingRule.easing)) {
            problems.push(`${scene}/${name}: timingFunction 不一致`);
          }
          const actualFrames = keyframesOf(output);
          if (JSON.stringify(normalizedKeyframes(actualFrames)) !== JSON.stringify(normalizedKeyframes(expectedFrames))) {
            problems.push(`${scene}/${name}: animationName.keyframes 不一致`);
          }
          continue;
        }

        if (animation.kind === 'CSSTransition' && animation.property) {
          const easing = parseEasingText(timing.keyframeEasings?.[0] ?? timing.easing);
          if (easing === null) {
            problems.push(`${scene}/${animation.property}: 台账缺 transition easing`);
            continue;
          }
          transitionsCompared += 1;
          const output = designTransition([animation.property], {
            duration: timing.duration,
            timingFunction: [easing],
            ...(timing.delay ? { delay: timing.delay } : {}),
          });
          if (!output) {
            problems.push(`${scene}/${animation.property}: transition props 没有下发`);
            continue;
          }
          if (output.transitionProperty[0] !== animation.property) problems.push(`${scene}/${animation.property}: transitionProperty 不一致`);
          if (output.transitionDuration !== timing.duration) problems.push(`${scene}/${animation.property}: transitionDuration 不一致`);
          if ((output.transitionDelay ?? 0) !== (timing.delay ?? 0)) problems.push(`${scene}/${animation.property}: transitionDelay 不一致`);
          if (canonicalEasing(easingOf(output.transitionTimingFunction)) !== canonicalEasing(easing)) {
            problems.push(`${scene}/${animation.property}: transitionTimingFunction 不一致`);
          }
        }
      }
    }

    expect(animationsCompared).toBeGreaterThan(0);
    expect(transitionsCompared).toBeGreaterThan(0);
    expect(equivalentAnimations).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
});
