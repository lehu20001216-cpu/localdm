import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { FONT } from '../theme/fonts';
import { V2_LAYERS } from '../v2/layers';

export const V3_LAYERS = V2_LAYERS;
export type V3LayerName = keyof typeof V3_LAYERS;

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

/** 第三版跨亮/熄灯共享常量，对应 .local/design/第三版/源/屏.css */
export const V3_SHARED = {
  mark: '#e6d35a',
  ink: '#17201c',
  paper: '#f6f6f1',
  cardBack: '#24382f',
  cardBackInk: '#dfe5dc',
  cardBackRule: 'rgba(236,238,230,0.28)',
  sticky: '#e9e2b4',
  stickyInk: '#17201c',
} as const;

export const V3_FONTS = {
  song: FONT.serif,
  hei: FONT.sans,
} as const;

export const MARK = V3_SHARED.mark;
export const INK = V3_SHARED.ink;
export const SONG = FONT.serif;
export const HEI = FONT.sans;

export const RAIL = 88;
export const RAIL_TALL = 96;
export const NOW = 64;

export type V3Mode = 'lit' | 'dim';
export type V3GlassMode = 'clear' | 'regular' | 'solid';

export interface V3Colors {
  mode: V3Mode;
  dark: boolean;
  /** 主底色 --bg */
  bg: string;
  /** 侧栏/底栏底色 --bg2 */
  bg2: string;
  /** 面板与弹窗不透明底色 --sf */
  sf: string;
  /** 正文主色 --fg */
  fg: string;
  /** 次级文字 --fg2 */
  fg2: string;
  /** 弱化文字 --fg3 */
  fg3: string;
  /** WCAG AA >= 4.5:1 次级可读文字色 */
  fg3Accessible: string;
  /** 细分隔线 --ln */
  ln: string;
  /** 强调边框 --ln2 */
  ln2: string;
  /** WCAG 1.4.11 >= 3:1 交互控件边框 */
  controlBorder: string;
  /** 主按钮底色 --btn */
  btn: string;
  /** 主按钮字色 --btnf */
  btnf: string;
  /** 荧光笔 --mark */
  mark: string;
  /** 荧光笔与纸面深墨字 --ink */
  ink: string;
  /** 纸面 --paper */
  paper: string;
  /** 阴影 --sh */
  sh: string;
  /** 弹层遮罩 --veil */
  veil: string;
  /** 磨砂胶囊渐变填充 */
  glassFill: readonly [string, string];
  /** 磨砂胶囊高光描边阴影 */
  glassShadow: string;
  /** 牌背 */
  cardBack: string;
  cardBackInk: string;
  cardBackRule: string;
  /** 便签 */
  sticky: string;
  stickyInk: string;
}

/** 亮灯（.lit）：开局前与浅色外观固定配色，严格遵循 INVARIANTS V5。 */
export const V3_LIT: V3Colors = {
  mode: 'lit',
  dark: false,
  bg: '#dfe4dd',
  bg2: '#d3dad2',
  sf: '#eef1eb',
  fg: '#17201c',
  fg2: '#4a5751',
  fg3: '#6b776f',
  fg3Accessible: '#4a5751',
  ln: 'rgba(23,32,28,0.14)',
  ln2: 'rgba(23,32,28,0.34)',
  controlBorder: '#57655e',
  btn: '#17201c',
  btnf: '#f3f5ef',
  mark: V3_SHARED.mark,
  ink: V3_SHARED.ink,
  paper: V3_SHARED.paper,
  sh: '0 18px 50px rgba(30,45,38,0.18)',
  veil: 'rgba(40,52,46,0.5)',
  glassFill: ['rgba(255,255,255,0.72)', 'rgba(238,241,235,0.52)'],
  glassShadow: 'inset 0 0 0 0.5px rgba(23,32,28,0.18), inset 0 1px 0 rgba(255,255,255,0.6), 0 8px 24px rgba(30,45,38,0.12)',
  cardBack: V3_SHARED.cardBack,
  cardBackInk: V3_SHARED.cardBackInk,
  cardBackRule: V3_SHARED.cardBackRule,
  sticky: V3_SHARED.sticky,
  stickyInk: V3_SHARED.stickyInk,
};

/** 熄灯（.dim）：开局后与深色外观固定配色，严格遵循 INVARIANTS V5。 */
export const V3_DIM: V3Colors = {
  mode: 'dim',
  dark: true,
  bg: '#1a2420',
  bg2: '#141c19',
  sf: '#26322d',
  fg: '#eceee6',
  fg2: '#b4beb6',
  fg3: '#8a968e',
  fg3Accessible: '#99a69d',
  ln: 'rgba(236,238,230,0.13)',
  ln2: 'rgba(236,238,230,0.32)',
  controlBorder: '#7d8c84',
  btn: '#eceee6',
  btnf: '#17201c',
  mark: V3_SHARED.mark,
  ink: V3_SHARED.ink,
  paper: V3_SHARED.paper,
  sh: '0 24px 60px rgba(0,0,0,0.45)',
  veil: 'rgba(10,15,13,0.62)',
  glassFill: ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.045)'],
  glassShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.2), inset 0 1px 0 rgba(255,255,255,0.12), 0 8px 26px rgba(0,0,0,0.2)',
  cardBack: V3_SHARED.cardBack,
  cardBackInk: V3_SHARED.cardBackInk,
  cardBackRule: V3_SHARED.cardBackRule,
  sticky: V3_SHARED.sticky,
  stickyInk: V3_SHARED.stickyInk,
};

/** 给 #rrggbb 加透明度。 */
export function v3Mix(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 根据模式返回固定第三版配色，不接受按原画动态覆盖（V5）。 */
export function resolveV3Colors(mode: V3Mode | boolean): V3Colors {
  if (typeof mode === 'boolean') return mode ? V3_DIM : V3_LIT;
  return mode === 'dim' ? V3_DIM : V3_LIT;
}

export interface V3Appearance {
  mode: V3Mode;
  dark: boolean;
  glass: V3GlassMode;
  reduced: boolean;
  c: V3Colors;
}

export interface V3SessionBridge {
  hasHandbook?: boolean;
  hasTruth?: boolean;
  viewingTruth?: boolean;
  onSelectTruth?: (truth: boolean) => void;
  countdownText?: string | null;
  onMic?: () => void;
}

const V3Context = createContext<V3Appearance | null>(null);
const V3SessionBridgeContext = createContext<V3SessionBridge | null>(null);

export function V3SessionBridgeProvider({
  value,
  children,
}: {
  value: V3SessionBridge;
  children: React.ReactNode;
}) {
  return (
    <V3SessionBridgeContext.Provider value={value}>
      {children}
    </V3SessionBridgeContext.Provider>
  );
}

export function useV3SessionBridge(): V3SessionBridge | null {
  return useContext(V3SessionBridgeContext);
}

export function V3Provider({
  mode,
  dim,
  glass = 'regular',
  reduced = false,
  children,
}: {
  mode?: V3Mode;
  dim?: boolean;
  glass?: V3GlassMode;
  reduced?: boolean;
  children: React.ReactNode;
}) {
  const resolvedMode: V3Mode = mode ?? (dim === false ? 'lit' : 'dim');
  const value = useMemo<V3Appearance>(() => {
    const c = resolveV3Colors(resolvedMode);
    return { mode: resolvedMode, dark: c.dark, glass, reduced, c };
  }, [resolvedMode, glass, reduced]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.style.colorScheme = value.dark ? 'dark' : 'light';
    document.documentElement.style.setProperty('--localdm-focus-ring', value.c.mark);
  }, [value.dark, value.c.mark]);

  return <V3Context.Provider value={value}>{children}</V3Context.Provider>;
}

export function useOptionalV3(): V3Appearance | null {
  return useContext(V3Context);
}

/** 颜色和局内各块的位置。main 是导航和顶栏以外、留给内容的那一块。 */
export function useV3() {
  const ctx = useContext(V3Context);
  const { width: w, height: h } = useWindowDimensions();
  const insets = useSafeAreaInsetsSafe();
  const tall = h > w;
  const appearance: V3Appearance = ctx ?? {
    mode: 'dim',
    dark: true,
    glass: 'regular',
    reduced: false,
    c: V3_DIM,
  };
  // 稿子自带 12 点状态栏和 8 点底部横条的余量，只补多出来的
  const top = Math.max(0, insets.top - 12);
  const bottom = Math.max(0, insets.bottom - 8);
  const left = Math.max(0, insets.left);
  const right = Math.max(0, insets.right);
  const rail = tall ? 0 : RAIL;
  const main = {
    left: rail + left,
    top: NOW + top,
    width: w - rail - left - right,
    height: h - NOW - top - bottom - (tall ? RAIL_TALL : 0),
  };
  return {
    ...appearance,
    dim: appearance.dark,
    w,
    h,
    tall,
    insets,
    top,
    bottom,
    left,
    right,
    main,
    dt: top,
    db: bottom,
    dl: left,
    dr: right,
  };
}

/** 主区里一张书页能放多大。 */
export function pageSize(main: { width: number; height: number }, two: boolean, ratio: number) {
  const width = Math.floor(Math.min(two ? (main.width - 76) / 2 : main.width - 116, (main.height - (two ? 41 : 18)) * ratio));
  return { width, height: Math.round(width / ratio) };
}
