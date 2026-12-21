import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { V2Provider } from '../v2/theme';
import { V3SessionBridgeProvider, type V3SessionBridge } from '../v3/theme';
import { playSfx } from '../utils/sfx';

// 第三版固定配色（INVARIANTS V5）：开局前亮灯、开局后熄灯，不再按原画动态取色。
export function V2Screen({ children }: { children: React.ReactNode }) {
  const app = useAppState();
  const palette = useTheme();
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
  // 正式设置的日夜开关写 themePref（含跟随系统）；night 是阅读图片滤镜。
  const dark = app.themePref ? palette.isDark : app.night !== 'off';
  const hasHandbook = app.handbookPageCount > 0;
  const hasTruth = app.truthUnlocked && app.truthPageCount > 0;
  const viewingTruth = app.viewingTruthInHandbook;
  const sessionBridge = useMemo<V3SessionBridge>(() => ({
    hasHandbook,
    hasTruth,
    viewingTruth,
    onSelectTruth: (truth: boolean) => {
      playSfx('tap');
      app.setViewingTruthInHandbook(truth);
    },
    onMic: () => {
      playSfx('tap');
      if (app.section !== 'talk' && app.section !== 'whisper') {
        app.select('talk');
      }
    },
  }), [app, hasHandbook, hasTruth, viewingTruth]);

  return (
    <V3SessionBridgeProvider value={sessionBridge}>
      <V2Provider dark={dark} glass={solid ? 'solid' : app.glassStyle} reduced={reduced}>
        {children}
      </V2Provider>
    </V3SessionBridgeProvider>
  );
}
