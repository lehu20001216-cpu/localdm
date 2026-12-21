import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { V2Provider } from '../v2/theme';

/** 第二、三版界面共用的外观：亮灯熄灯跟主题走，系统开了「降低透明度」就用实色。 */
export function V2Screen({ children }: { children: React.ReactNode }) {
  const app = useAppState();
  const { isDark } = useTheme();
  const reduced = useAppReducedMotion();
  const [solid, setSolid] = useState(() =>
    Platform.OS === 'ios' && typeof AccessibilityInfo?.isReduceTransparencyEnabled === 'function');
  useEffect(() => {
    let current = true;
    let changed = false;
    const sub = AccessibilityInfo?.addEventListener?.('reduceTransparencyChanged', (value) => {
      changed = true;
      if (current) setSolid(value);
    });
    void AccessibilityInfo?.isReduceTransparencyEnabled?.().then((value) => {
      if (current && !changed) setSolid(value);
    }).catch(() => {});
    return () => { current = false; sub?.remove?.(); };
  }, []);
  return (
    <V2Provider dark={isDark} glass={solid ? 'solid' : app.glassStyle} reduced={reduced} rail={app.stage === 'inGame'}>
      {children}
    </V2Provider>
  );
}
