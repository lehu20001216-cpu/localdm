import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { FONT } from '../theme/fonts';
import type { Palette } from '../theme/tokens';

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

/** 第二版设计稿的颜色，只给 src/v2 用，不改全局主题。 */
const NIGHT = {
  bg: '#090c0b', ink: '#f4ece1', ink2: '#bdb0a5', ink3: '#a3958c',
  /** 装饰性分隔线与弹窗细边；交互控件边框请用 controlBorder（>= 3:1）。 */
  hair: 'rgba(244,236,225,.14)',
  /** 交互控件边框与分页指示点专用（相对 bg/pop >= 3:1，满足 WCAG 1.4.11）。 */
  controlBorder: 'rgba(244,236,225,0.52)',
  soft: 'rgba(244,236,225,.08)',
  acc: '#edd19a', on: '#1c150a', pop: '#131816', veil: '9,12,11', glow: '#46564f', glowAlpha: 0.72,
  ctaHi: '#f2deb6', ctaLo: '#bea77b', artAlpha: 0.82,
  capFill: ['rgba(255,255,255,.1)', 'rgba(255,255,255,.045)'] as [string, string],
  capShadow: 'inset 0 0 0 0.5px rgba(255,255,255,.2), inset 0 1px 0 rgba(255,255,255,.12), 0 8px 26px rgba(0,0,0,.22)',
  paper: '#e8dfcf', paperInk: '#3b2a22',
  paperEye: '#d6bf9e', paperEyeInk: '#3b2a22',
  paperNightRead: '#22160c', paperNightReadInk: '#d9c5b2',
  pen: V2_PEN_NIGHT as { readonly ink: string; readonly brass: string; readonly red: string },
  modelClaude: '#d96b5a',
  toggleOn: '#5f9e6e',
  coverPalettes: V2_COVER_PALETTES,
};
export type V2Colors = typeof NIGHT;
const DAY: V2Colors = {
  bg: '#ebe8e1', ink: '#241815', ink2: '#63534b', ink3: '#736359',
  hair: 'rgba(36,24,21,.16)', controlBorder: 'rgba(36,24,21,0.52)', soft: 'rgba(36,24,21,.07)',
  acc: '#7c5a1c', on: '#fffaf0', pop: '#faf8f3', veil: '235,232,225', glow: '#46564f', glowAlpha: 0.15,
  ctaHi: '#a0885c', ctaLo: '#634816', artAlpha: 1,
  capFill: ['rgba(255,255,255,.85)', 'rgba(255,255,255,.55)'],
  capShadow: 'inset 0 0 0 0.5px rgba(90,50,30,.16), 0 8px 24px rgba(80,45,25,.12)',
  paper: '#fffdf8', paperInk: '#3b2a22',
  paperEye: '#d6bf9e', paperEyeInk: '#3b2a22',
  paperNightRead: '#22160c', paperNightReadInk: '#d9c5b2',
  pen: V2_PEN,
  modelClaude: '#c25646',
  toggleOn: '#3f7a4f',
  coverPalettes: V2_COVER_PALETTES,
};

/** 线索卡背：两种外观都用同一套，像同一副牌。 */
export const COVER = { hi: '#4b5a53', mid: '#1d2522', lo: '#121715', ink: '#e8e4da', rule: 'rgba(232,228,218,.28)' };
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
/** 仅接收 ThemeProvider 已校验的语义颜色。公开封面不下发图片，换局时随原主题同步回退。 */
export function resolveV2Colors(dark: boolean, palette?: Palette): V2Colors {
  const base = dark ? NIGHT : DAY;
  if (!palette || palette.isDark !== dark) return base;
  const { bg, ink, ink2, ink3, brass: acc, on, panel: pop, glow, paper, paperInk } = palette;
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  // 过渡端只向远离按钮文字的亮度方向偏移，最小对比度仍由已校验的按钮底色保证。
  const luminance = (hex: string) => rgb(hex).reduce((sum, channel, i) => {
    const v = channel / 255;
    const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i]!;
  }, 0);
  const lighter = luminance(acc) > luminance(on);
  const end = '#' + rgb(acc).map(v =>
    Math.round(lighter ? v + (255 - v) * 0.22 : v * 0.82).toString(16).padStart(2, '0')
  ).join('');
  return {
    ...base, bg, ink, ink2, ink3, acc, on, pop, glow, veil: rgb(bg).join(','),
    paper: paper || base.paper,
    paperInk: paperInk || base.paperInk,
    paperEyeInk: paperInk || base.paperEyeInk,
    hair: mix(ink, dark ? 0.14 : 0.16), controlBorder: mix(ink, 0.52), soft: mix(ink, dark ? 0.08 : 0.07),
    ctaHi: lighter ? end : acc, ctaLo: lighter ? acc : end,
  };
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
        'button:focus-visible,[role="button"]:focus-visible,[role="tab"]:focus-visible{outline:2px solid var(--localdm-focus-ring,#edd19a)!important;outline-offset:-2px;}';
      document.head.appendChild(styleEl);
    }
  }, [dark, value.c.acc]);
  return <Appearance.Provider value={value}>{children}</Appearance.Provider>;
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
