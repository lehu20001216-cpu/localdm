import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { FONT } from '../theme/fonts';
import { DIM, INK, LIT, MARK, PAPER } from '../v3/colors';
import { RAIL, RAIL_TALL, V3Provider } from '../v3/theme';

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

/** 第二版组件换用第三版的固定配色，局内两版混用时看着是一套。 */
const NIGHT = {
  bg: DIM.bg, ink: DIM.fg, ink2: DIM.fg2, ink3: DIM.fg3,
  /** 装饰性分隔线与弹窗细边；交互控件边框请用 controlBorder（>= 3:1）。 */
  hair: DIM.ln,
  /** 交互控件边框与分页指示点专用（相对 bg/pop >= 3:1，满足 WCAG 1.4.11）。 */
  controlBorder: 'rgba(236,238,230,0.52)',
  soft: 'rgba(236,238,230,.08)',
  acc: MARK, on: INK, pop: DIM.sf, veil: '10,15,13', glow: DIM.sf, glowAlpha: 0.45,
  ctaHi: MARK, ctaLo: MARK, artAlpha: 0.82,
  capFill: ['rgba(255,255,255,.1)', 'rgba(255,255,255,.045)'] as [string, string],
  capShadow: 'inset 0 0 0 0.5px rgba(255,255,255,.2), inset 0 1px 0 rgba(255,255,255,.12), 0 8px 26px rgba(0,0,0,.22)',
  paper: PAPER, paperInk: INK,
  paperEye: '#eae2cc', paperEyeInk: INK,
  paperNightRead: '#2a302c', paperNightReadInk: '#d5d8cf',
  pen: V2_PEN_NIGHT as { readonly ink: string; readonly brass: string; readonly red: string },
  modelClaude: '#d96b5a',
  toggleOn: '#5f9e6e',
  coverPalettes: V2_COVER_PALETTES,
};
export type V2Colors = typeof NIGHT;
const DAY: V2Colors = {
  bg: LIT.bg, ink: LIT.fg, ink2: LIT.fg2, ink3: LIT.fg3,
  hair: LIT.ln, controlBorder: 'rgba(23,32,28,0.6)', soft: 'rgba(23,32,28,.07)',
  acc: LIT.btn, on: LIT.btnf, pop: LIT.sf, veil: '40,52,46', glow: LIT.sf, glowAlpha: 0.16,
  ctaHi: LIT.btn, ctaLo: LIT.btn, artAlpha: 1,
  capFill: ['rgba(255,255,255,.85)', 'rgba(255,255,255,.55)'],
  capShadow: 'inset 0 0 0 0.5px rgba(23,32,28,.16), 0 8px 24px rgba(23,32,28,.12)',
  paper: PAPER, paperInk: INK,
  paperEye: '#eae2cc', paperEyeInk: INK,
  paperNightRead: '#2a302c', paperNightReadInk: '#d5d8cf',
  pen: V2_PEN,
  modelClaude: '#c25646',
  toggleOn: '#3f7a4f',
  coverPalettes: V2_COVER_PALETTES,
};

/** 线索卡背：两种外观都用同一套，像同一副牌。 */
export const COVER = { hi: '#24382f', mid: '#24382f', lo: '#24382f', ink: '#dfe5dc', rule: 'rgba(236,238,230,.28)' };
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
export const resolveV2Colors = (dark: boolean): V2Colors => dark ? NIGHT : DAY;

const Appearance = createContext<(V2Appearance & { c: V2Colors; rail: boolean }) | null>(null);
export function V2Provider({ dark, glass, reduced, rail = false, children }: V2Appearance & {
  /** 局内：左边或底下有第三版导航，可用宽高要扣掉它 */
  rail?: boolean; children: React.ReactNode;
}) {
  const value = useMemo(() => ({ dark, glass, reduced, rail, c: resolveV2Colors(dark) }), [dark, glass, reduced, rail]);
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
  return <V3Provider dim={dark} reduced={reduced}><Appearance.Provider value={value}>{children}</Appearance.Provider></V3Provider>;
}

/** 颜色、外观和画布尺寸。s 是相对设计稿画布（1194×834 / 834×1194）的缩放，只用在大字和卡片上。 */
export function useV2() {
  const look = useContext(Appearance);
  if (!look) throw new Error('第二版界面要包在 V2Provider 里');
  const win = useWindowDimensions();
  const insets = useSafeAreaInsetsSafe();
  const tall = win.height > win.width;
  const side = look.rail && !tall;
  const w = side ? win.width - RAIL - insets.left : win.width;
  // 竖屏底部原来就按 64 留了位置，只扣导航多出来的
  const h = look.rail && tall ? win.height - (RAIL_TALL - 64) : win.height;
  const fit = tall ? Math.min(w / 834, h / 1194) : Math.min(w / 1194, h / 834);
  return {
    ...look, w, h, tall, insets,
    s: Math.max(0.6, Math.min(1.25, fit)),
    /** 状态栏和底部横条比设计稿多占的高度 */
    dt: Math.max(0, insets.top - 12),
    db: Math.max(0, insets.bottom - 8),
    dl: side ? 0 : Math.max(0, insets.left),
    dr: Math.max(0, insets.right),
  };
}
