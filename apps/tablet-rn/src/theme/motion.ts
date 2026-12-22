import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import * as Reanimated from 'react-native-reanimated';
import { isWebReducedMotion } from './webFonts';

const useReanimatedReducedMotion: () => boolean =
  typeof Reanimated.useReducedMotion === 'function'
    ? Reanimated.useReducedMotion
    : () => false;

type MotionPrefBridge = {
  enabled: boolean;
  listeners: Set<() => void>;
};

function getMotionPrefBridge(): MotionPrefBridge {
  const g = globalThis as typeof globalThis & { __localdmMotionPref?: MotionPrefBridge };
  if (!g.__localdmMotionPref) {
    g.__localdmMotionPref = { enabled: true, listeners: new Set() };
  }
  return g.__localdmMotionPref;
}

export function getMotionEnabledPref(): boolean {
  return getMotionPrefBridge().enabled;
}

export function setMotionEnabledPref(enabled: boolean): void {
  const bridge = getMotionPrefBridge();
  if (bridge.enabled === enabled) return;
  bridge.enabled = enabled;
  for (const listener of bridge.listeners) listener();
}

function subscribeMotionPref(listener: () => void): () => void {
  const bridge = getMotionPrefBridge();
  bridge.listeners.add(listener);
  return () => {
    bridge.listeners.delete(listener);
  };
}

/** 检测系统/浏览器的减弱动态效果偏好（不含应用内开关）。 */
export function useSystemReducedMotion(): boolean {
  const reanimatedReduced = useReanimatedReducedMotion();
  const [webReduced, setWebReduced] = useState<boolean>(() => isWebReducedMotion());

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setWebReduced(mq.matches);
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    return undefined;
  }, []);

  return reanimatedReduced || webReduced;
}

/** 统一检测系统/浏览器或应用内设置的减弱动态效果偏好。 */
export function useAppReducedMotion(): boolean {
  const systemReduced = useSystemReducedMotion();
  const motionEnabled = useSyncExternalStore(
    subscribeMotionPref,
    getMotionEnabledPref,
    getMotionEnabledPref,
  );
  return systemReduced || !motionEnabled;
}

/** 兼容部分 Jest mock 未实现 cancelAnimation / withSequence / withDelay 的安全封装。 */
export function safeCancelAnimation<T>(sv: Reanimated.SharedValue<T>): void {
  if (typeof Reanimated.cancelAnimation === 'function') {
    Reanimated.cancelAnimation(sv);
  }
}

export function safeWithSequence<T>(...animations: T[]): T {
  if (typeof Reanimated.withSequence === 'function') {
    return (Reanimated.withSequence as (...args: T[]) => T)(...animations);
  }
  return animations[animations.length - 1]!;
}

export function safeWithDelay<T>(delayMs: number, nextAnimation: T): T {
  if (typeof Reanimated.withDelay === 'function') {
    return (Reanimated.withDelay as (d: number, n: T) => T)(delayMs, nextAnimation);
  }
  return nextAnimation;
}
