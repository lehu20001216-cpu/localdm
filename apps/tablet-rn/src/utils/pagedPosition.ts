import { useLayoutEffect, useRef } from 'react';
import { useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { timing } from '../theme/designEasing';

/** 翻页松手弹簧。velocity 单位是「页/秒」，接住手指的速度，松手不顿。 */
export function swipeSpring(velocity = 0) {
  'worklet';
  return { damping: 30, stiffness: 300, mass: 0.85, velocity: Math.max(-6, Math.min(6, velocity)) };
}

/** 拖过界后的阻尼。 */
export function rubberPosition(raw: number, lo: number, hi: number): number {
  'worklet';
  return raw < lo ? lo + (raw - lo) * 0.3 : raw > hi ? hi + (raw - hi) * 0.3 : raw;
}

/** 松手该去哪一页：往回甩就留在原页。 */
export function swipeTarget(
  from: number, translation: number, velocity: number, threshold: number, lo: number, hi: number,
): number {
  'worklet';
  const dir = velocity < -500
    ? (translation < 0 ? 1 : 0)
    : velocity > 500
      ? (translation > 0 ? -1 : 0)
      : translation < -threshold ? 1 : translation > threshold ? -1 : 0;
  return Math.max(lo, Math.min(hi, from + dir));
}

/**
 * 全程只有一个连续的「当前页」位置，各页按（页码 - 位置）排开。
 * 手势松手时在界面线程直接滑到目标页，并调用 settle(目标页)，
 * 随后页码状态更新时不再重播动画。其余途径换页照常滑过去。
 */
export function usePagedPosition(
  index: number,
  scope: string,
  instant = false,
): { position: SharedValue<number>; settle: (target: number | null) => void } {
  const position = useSharedValue(index);
  const settling = useRef<number | null>(null);
  const prev = useRef({ index, scope });
  const settle = useRef((target: number | null) => { settling.current = target; }).current;
  useLayoutEffect(() => {
    const sameScope = prev.current.scope === scope;
    if (sameScope && prev.current.index === index) return;
    prev.current = { index, scope };
    const alreadyMoving = sameScope && settling.current === index;
    settling.current = null;
    if (alreadyMoving) return;
    position.value = !sameScope || instant || Math.abs(position.value - index) > 2
      ? index
      : withTiming(index, timing('common.settle200'));
  }, [index, scope, instant, position]);
  return { position, settle };
}
