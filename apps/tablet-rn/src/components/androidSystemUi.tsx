import React, { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';
import { AndroidBars } from './AndroidBars';
import { AndroidBackRegistry } from '../data/androidBackRegistry';

const registry = new AndroidBackRegistry();

function useOptionalKeepAwake(): void {
  let hook: (() => void) | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-keep-awake');
    if (typeof mod?.useKeepAwake === 'function') hook = mod.useKeepAwake;
  } catch {
    hook = null;
  }
  if (hook) hook();
}

export function useAndroidBack(priority: number, enabled: boolean, handler: () => boolean): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (Platform.OS !== 'android' || !enabled) return;
    return registry.add(priority, () => latest.current());
  }, [priority, enabled]);
}

/** 仅安卓挂载；原 iPad Shell 常亮逻辑不变。 */
export function AndroidSystemUi() {
  useOptionalKeepAwake();
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => registry.dispatch());
    return () => sub.remove();
  }, []);
  return <AndroidBars />;
}
