import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { isWebReducedMotion } from './webFonts';

type ReanimatedModule = typeof import('react-native-reanimated');

function loadReanimated(): Partial<ReanimatedModule> | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native-reanimated') as Partial<ReanimatedModule>;
  } catch {
    return null;
  }
}

const Reanimated = loadReanimated();

const useReanimatedReducedMotion: () => boolean =
  typeof Reanimated?.useReducedMotion === 'function'
    ? Reanimated.useReducedMotion
    : () => false;

let userMotionEnabled = true;
const userMotionListeners = new Set<() => void>();

export function getUserMotionEnabled(): boolean {
  return userMotionEnabled;
}

export function setUserMotionEnabled(enabled: boolean): void {
  if (userMotionEnabled === enabled) return;
  userMotionEnabled = enabled;
  for (const listener of userMotionListeners) listener();
}

function subscribeUserMotion(listener: () => void): () => void {
  userMotionListeners.add(listener);
  return () => {
    userMotionListeners.delete(listener);
  };
}

/** 仅检测系统/浏览器的减弱动态效果偏好（不含应用内动效开关）。 */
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

/** 统一检测系统/浏览器的减弱动态效果偏好，或应用内已关闭动效开关。 */
export function useAppReducedMotion(): boolean {
  const systemReduced = useSystemReducedMotion();
  const motionOn = useSyncExternalStore(subscribeUserMotion, getUserMotionEnabled, getUserMotionEnabled);
  return systemReduced || !motionOn;
}

/** 兼容部分 Jest mock 未实现 cancelAnimation / withSequence / withDelay 的安全封装。 */
export function safeCancelAnimation<T>(sv: SharedValue<T>): void {
  if (typeof Reanimated?.cancelAnimation === 'function') {
    Reanimated.cancelAnimation(sv);
  }
}

export function safeWithSequence<T>(...animations: T[]): T {
  if (typeof Reanimated?.withSequence === 'function') {
    return (Reanimated.withSequence as (...args: T[]) => T)(...animations);
  }
  return animations[animations.length - 1]!;
}

export function safeWithDelay<T>(delayMs: number, nextAnimation: T): T {
  if (typeof Reanimated?.withDelay === 'function') {
    return (Reanimated.withDelay as (d: number, n: T) => T)(delayMs, nextAnimation);
  }
  return nextAnimation;
}
