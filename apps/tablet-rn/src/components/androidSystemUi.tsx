import React, { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';
import { NavigationBar } from 'expo-navigation-bar';
import { useKeepAwake } from 'expo-keep-awake';
import { AndroidBackRegistry } from '../data/androidBackRegistry';

const registry = new AndroidBackRegistry();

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
  useKeepAwake();
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => registry.dispatch());
    return () => sub.remove();
  }, []);
  return <NavigationBar hidden />;
}
