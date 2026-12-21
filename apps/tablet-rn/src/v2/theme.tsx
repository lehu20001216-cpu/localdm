import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { FONT } from '../theme/fonts';
import type { Palette } from '../theme/tokens';
import { V3_DIM, V3_LIT, V3Provider } from '../v3/theme';

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };
type InsetsHook = () => { top: number; right: number; bottom: number; left: number };
let safeAreaInsetsHook: InsetsHook | null | undefined;
function useSafeAreaInsetsSafe() {
  if (safeAreaInsetsHook === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('react-native-safe-area-context') as { useSafeAreaInsets?: InsetsHook };
      safeAreaInsetsHook = typeof mod?.useSafeAreaInsets === 'function' ? mod.useSafeAreaInsets : null;
    } catch {
      safeAreaInsetsHook = null;
    }
  }
  return safeAreaInsetsHook ? safeAreaInsetsHook() : ZERO_INSETS;
}

export const V2_PEN = {
  ink: '#121715',
  brass: '#C49545',
  red: '#C0392B',
} as const;

const V2_PEN_NIGHT = {
  ink: '#d9c5b2',
  brass: V2_PEN.brass,
  red: V2_PEN.red,
} as const;

export const V2_COVER_PALETTES: ReadonlyArray<readonly [string, string]> = [
  ['#294957', '#0E1B22'],
  ['#6B2332', '#280B12'],
  ['#483358', '#1B1224'],
  ['#3B4A38', '#141C13'],
  ['#614223', '#26180B'],
  ['#3F6474', '#1B2C34'],
];

/** 第三版固定配色（INVARIANTS V5）：熄灯 .dim / 亮灯 .lit，不再按原画动态取色。 */
const NIGHT = {
  bg: V3_DIM.bg,
  ink: V3_DIM.fg,
  ink2: V3_DIM.fg2,
  ink3: V3_DIM.fg3Accessible,
  /** 装饰性分隔线与弹窗细边；交互控件边框请用 controlBorder（>= 3:1）。 */
  hair: V3_DIM.ln,
  /** 交互控件边框与分页指示点专用（相对 bg/pop >= 3:1，满足 WCAG 1.4.11）。 */
  controlBorder: V3_DIM.controlBorder,
  soft: 'rgba(236,238,230,0.08)',
  acc: V3_DIM.mark,
  on: V3_DIM.ink,
  pop: V3_DIM.sf,
  veil: '10,15,13',
  glow: '#26322d',
  glowAlpha: 0.45,
  ctaHi: '#efe07c',
  ctaLo: '#cdb946',
  artAlpha: 0.82,
  capFill: [V3_DIM.glassFill[0], V3_DIM.glassFill[1]] as [string, string],
  capShadow: V3_DIM.glassShadow,
  paper: V3_DIM.paper,
  paperInk: V3_DIM.ink,
  paperEye: '#eae2cc',
  paperEyeInk: V3_DIM.ink,
  paperNightRead: '#2a302c',
  paperNightReadInk: '#d5d8cf',
  pen: V2_PEN_NIGHT as { readonly ink: string; readonly brass: string; readonly red: string },
  modelClaude: '#d96b5a',
  toggleOn: '#5f9e6e',
  coverPalettes: V2_COVER_PALETTES,
};
export type V2Colors = typeof NIGHT;
const DAY: V2Colors = {
  bg: V3_LIT.bg,
  ink: V3_LIT.fg,
  ink2: V3_LIT.fg2,
  ink3: V3_LIT.fg3Accessible,
  hair: V3_LIT.ln,
  controlBorder: V3_LIT.controlBorder,
  soft: 'rgba(23,32,28,0.07)',
  acc: V3_LIT.btn,
  on: V3_LIT.btnf,
  pop: V3_LIT.sf,
  veil: '40,52,46',
  glow: '#eef1eb',
  glowAlpha: 0.16,
  ctaHi: '#2a3832',
  ctaLo: '#17201c',
  artAlpha: 1,
  capFill: [V3_LIT.glassFill[0], V3_LIT.glassFill[1]],
  capShadow: V3_LIT.glassShadow,
  paper: V3_LIT.paper,
  paperInk: V3_LIT.ink,
  paperEye: '#eae2cc',
  paperEyeInk: V3_LIT.ink,
  paperNightRead: '#2a302c',
  paperNightReadInk: '#d5d8cf',
  pen: V2_PEN,
  modelClaude: '#c25646',
  toggleOn: '#3f7a4f',
  coverPalettes: V2_COVER_PALETTES,
};

/** 线索卡背：两种外观都用同一套，像同一副牌。 */
export const COVER = { hi: '#3a4e44', mid: '#24382f', lo: '#17201c', ink: '#dfe5dc', rule: 'rgba(236,238,230,.28)' };
export const SHADOW = {
  card: '0 22px 44px rgba(0,0,0,.45)',
  zoom: '0 40px 90px rgba(0,0,0,.6)',
  dialog: '0 40px 110px rgba(0,0,0,.55)',
  toast: '0 12px 40px rgba(0,0,0,.4), inset 0 0 0 0.5px rgba(255,255,255,.2)',
  dot: '0 0 0 2px rgba(0,0,0,.35)',
};

export const SONG = FONT.serif;
/** 给 #rrggbb 加透明度。 */
export const mix = (hex: string, alpha: number) =>
  `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${alpha})`;

/** 遮罩用的黑，a 是保留多少。 */
export const fade = (a: number) => mix('#000000', a);

export interface V2Appearance {
  dark: boolean;
  /** 沿用应用里「玻璃：清透 / 常规 / 实色」的选择；系统开了「降低透明度」时传 solid */
  glass: 'clear' | 'regular' | 'solid';
  reduced: boolean;
}
/** 第三版固定配色（INVARIANTS V5）：忽略按原画动态取色，始终返回固定 .dim / .lit 语义色。 */
export function resolveV2Colors(dark: boolean, _palette?: Palette): V2Colors {
  void _palette;
  return dark ? NIGHT : DAY;
}

const Appearance = createContext<(V2Appearance & { c: V2Colors }) | null>(null);
export function V2Provider({ dark, glass, reduced, palette, children }: V2Appearance & { palette?: Palette; children: React.ReactNode }) {
  const value = useMemo(() => ({ dark, glass, reduced, c: resolveV2Colors(dark, palette) }), [dark, glass, reduced, palette]);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    document.documentElement.style.setProperty('--localdm-focus-ring', value.c.acc);
    const styleId = 'localdm-v2-focus-style';
    if (!document.getElementById(styleId) && document.head) {
      const styleEl = document.createElement('style');
      styleEl.id = styleId;
      styleEl.textContent =
        'button:focus:not(:focus-visible),[role="button"]:focus:not(:focus-visible),[role="tab"]:focus:not(:focus-visible){outline:none!important;}' +
        'button:focus-visible,[role="button"]:focus-visible,[role="tab"]:focus-visible{outline:2px solid var(--localdm-focus-ring,#e6d35a)!important;outline-offset:-2px;}';
      document.head.appendChild(styleEl);
    }
  }, [dark, value.c.acc]);
  return (
    <V3Provider mode={dark ? 'dim' : 'lit'} glass={glass} reduced={reduced}>
      <Appearance.Provider value={value}>{children}</Appearance.Provider>
    </V3Provider>
  );
}

/** 颜色、外观和画布尺寸。s 是相对设计稿画布（1194×834 / 834×1194）的缩放，只用在大字和卡片上。 */
export function useV2() {
  const look = useContext(Appearance);
  if (!look) throw new Error('第二版界面要包在 V2Provider 里');
  const { width: w, height: h } = useWindowDimensions();
  const insets = useSafeAreaInsetsSafe();
  const tall = h > w;
  const fit = tall ? Math.min(w / 834, h / 1194) : Math.min(w / 1194, h / 834);
  return {
    ...look, w, h, tall, insets,
    s: Math.max(0.6, Math.min(1.25, fit)),
    /** 状态栏和底部横条比设计稿多占的高度 */
    dt: Math.max(0, insets.top - 12),
    db: Math.max(0, insets.bottom - 8),
    dl: Math.max(0, insets.left),
    dr: Math.max(0, insets.right),
  };
}
