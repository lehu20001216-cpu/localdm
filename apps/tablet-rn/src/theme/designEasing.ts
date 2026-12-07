import { Easing } from 'react-native-reanimated';
import { MOTION } from './designSpec.generated';
import type { MotionName, SpecEasing } from './designSpec.generated';

/**
 * 设计动效的唯一出口：把 `designSpec.generated.ts` 里的时长/曲线换成 Reanimated 能用的形态。
 *
 * 单独成模块的原因：`design.ts` 只放纯数据，图标、颜色这类被单测大量引用的模块
 * 不应该因为拿一个颜色就把 react-native-reanimated 拉进进程。
 */

/** 语义名对应的缓动函数。`linear` 就是线性，其余按设计稿的贝塞尔四数。 */
export function easing(name: MotionName) {
  return easingOf(MOTION[name].easing);
}

export function easingOf(value: SpecEasing) {
  if (value === 'linear') return Easing.linear;
  return Easing.bezier(value[0], value[1], value[2], value[3]);
}

/**
 * 设计稿里只用过一次、语义名表（`parity/spec/tablet-map.json`）没有收录的过渡原文。
 * 只放「原文里写明了 duration + 曲线」的那几条；不在这里新造曲线。
 */
export const DESIGN_TRANSITION_EXTRA = {
  /** 设计稿 `#t2s4 .avail { transition: width .75s cubic-bezier(.3,1.2,.4,1) }` */
  capAvailWidth: { duration: 750, timingFunction: [0.3, 1.2, 0.4, 1] as const },
  /** 设计稿 `#t2s4 .saving .sbar i { transition: width .25s linear }` */
  savingStepWidth: { duration: 250, timingFunction: 'linear' as const },
  /** 设计稿 `#t1s4 .cover { transition: opacity .55s, transform .68s cubic-bezier(.2,.8,.2,1) }` */
  t1s4Cover: { duration: [550, 680] as const, timingFunction: ['ease', [0.2, 0.8, 0.2, 1]] as const },
  /** 设计稿 `#t1s4 .cover .cname { transition: transform .76s cubic-bezier(.2,.8,.2,1) }` */
  t1s4CoverTitle: { duration: 760, timingFunction: [[0.2, 0.8, 0.2, 1]] as const },
  /** 设计稿 `#t3xs1 .dot-cap { transition: left .55s, width .55s cubic-bezier(.3,1.4,.45,1) }` */
  t3xs1DotCap: {
    duration: [550, 550] as const,
    timingFunction: [[0.3, 1.4, 0.45, 1], [0.3, 1.4, 0.45, 1]] as const,
  },
} as const;

/** 设计稿缓动的原始形态（四数贝塞尔或关键字），给 CSS transition / CSS 关键帧那类
 * 需要用「设计稿原文」而不是 Reanimated Easing 对象的场合。 */
export function easingSpec(name: MotionName): SpecEasing {
  return MOTION[name].easing;
}

/** `withTiming` 的配置对象，语义名一次带上时长与曲线。 */
export function timing(name: MotionName, extra?: Record<string, unknown>) {
  return { duration: MOTION[name].duration, easing: easing(name), ...(extra || {}) };
}

/** 贝塞尔四数原始参数（给 rAF / 逐帧插值这类要自己算曲线的场合用）。linear 返回 null。 */
export function bezierParams(name: MotionName) {
  const value = MOTION[name].easing;
  return value === 'linear' ? null : value;
}

/** 设计稿缓动词汇：每个名字都指向 spec 里真实存在的一条缓动，不另造曲线。 */
export const EASE = {
  linear: Easing.linear,
  settle: easing('common.sheetRise'),
  spring: easing('common.spring'),
  press: easing('common.pressScale'),
  snap: easing('common.snap'),
  tab: easing('common.expand'),
  pop: easing('sM.codePop'),
  rise: easing('common.msgRise'),
  riseSoft: easing('common.actRise'),
  tight: easing('common.cardRise'),
  slide: easing('sK.slotShift'),
  soft: easing('common.deck'),
  drop: easing('common.drop'),
  land: easing('common.landSoft'),
  burst: easing('common.burst'),
  fill: easing('common.fillRise'),
  inOut: easing('common.stackOut'),
  flip3d: easing('common.flip3d'),
  goBack: easing('common.return'),
  overshoot: easing('common.overshoot550'),
  overshoot2: easing('common.overshoot2380'),
} as const;

