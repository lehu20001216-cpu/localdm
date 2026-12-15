import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { V2Provider } from '../v2/theme';

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;

function isCompleteV2Palette(palette: ReturnType<typeof useTheme> | undefined): boolean {
  if (!palette) return false;
  return (
    HEX6_RE.test(palette.bg) &&
    HEX6_RE.test(palette.ink) &&
    HEX6_RE.test(palette.ink2) &&
    HEX6_RE.test(palette.ink3) &&
    HEX6_RE.test(palette.brass) &&
    HEX6_RE.test(palette.on) &&
    HEX6_RE.test(palette.panel) &&
    HEX6_RE.test(palette.glow)
  );
}

// 第二版沿用同一局已验证的日夜语义色，不在组件里获取封面或推断颜色。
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
  const safePalette = isCompleteV2Palette(palette) ? palette : undefined;
  return (
    <V2Provider dark={dark} palette={safePalette} glass={solid ? 'solid' : app.glassStyle} reduced={reduced}>
      {children}
    </V2Provider>
  );
}
