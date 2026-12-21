import React, { createContext, useContext, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FONT } from '../theme/fonts';
import { DIM, LIT } from './colors';

export { INK, MARK, PAPER } from './colors';

export const SONG = FONT.serif;
export const HEI = FONT.sans;

const Look = createContext({ dim: true, reduced: false });
export function V3Provider({ dim, reduced, children }: { dim: boolean; reduced: boolean; children: React.ReactNode }) {
  return <Look.Provider value={useMemo(() => ({ dim, reduced }), [dim, reduced])}>{children}</Look.Provider>;
}

export const RAIL = 88;
export const RAIL_TALL = 96;
export const NOW = 64;
/** 分屏很窄时顶栏排两行：上面是现在该干什么，下面是换页和工具 */
const NOW_NARROW = 112;

/** 颜色和局内各块的位置。main 是导航和顶栏以外、留给内容的那一块。 */
export function useV3() {
  const { dim, reduced } = useContext(Look);
  const { width: w, height: h } = useWindowDimensions();
  const { left, right, ...safe } = useSafeAreaInsets();
  const tall = h > w;
  // 稿子自带 12 点状态栏和 8 点底部横条的余量，只补多出来的
  const top = Math.max(0, safe.top - 12), bottom = Math.max(0, safe.bottom - 8);
  const rail = tall ? 0 : RAIL;
  const now = w < 600 ? NOW_NARROW : NOW;
  const main = {
    left: rail + left, top: now + top, width: w - rail - left - right,
    height: h - now - top - bottom - (tall ? RAIL_TALL : 0),
  };
  return { c: dim ? DIM : LIT, dim, reduced, w, h, tall, top, bottom, left, right, now, main };
}

/** 主区里一张书页能放多大。 */
export function pageSize(main: { width: number; height: number }, two: boolean, ratio: number) {
  const width = Math.floor(Math.min(two ? (main.width - 76) / 2 : main.width - 116, (main.height - (two ? 41 : 18)) * ratio));
  return { width, height: Math.round(width / ratio) };
}
