import React, { createContext, useContext, useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FONT } from '../theme/fonts';

/** 第三版固定两套配色：开局前亮灯，局内熄灯。数值照设计稿 源/屏.css。 */
const LIT = {
  bg: '#dfe4dd', bg2: '#d3dad2', sf: '#eef1eb', fg: '#17201c', fg2: '#4a5751', fg3: '#6b776f',
  ln: 'rgba(23,32,28,.14)', ln2: 'rgba(23,32,28,.34)', btn: '#17201c', btnf: '#f3f5ef',
};
const DIM: typeof LIT = {
  bg: '#1a2420', bg2: '#141c19', sf: '#26322d', fg: '#eceee6', fg2: '#b4beb6', fg3: '#8a968e',
  ln: 'rgba(236,238,230,.13)', ln2: 'rgba(236,238,230,.32)', btn: '#eceee6', btnf: '#17201c',
};
export const MARK = '#e6d35a';
export const INK = '#17201c';
export const SONG = FONT.serif;
export const HEI = FONT.sans;

const Look = createContext({ dim: true, reduced: false });
export function V3Provider({ dim, reduced, children }: { dim: boolean; reduced: boolean; children: React.ReactNode }) {
  return <Look.Provider value={useMemo(() => ({ dim, reduced }), [dim, reduced])}>{children}</Look.Provider>;
}

export const RAIL = 88;
export const RAIL_TALL = 96;
export const NOW = 64;

/** 颜色和局内各块的位置。main 是导航和顶栏以外、留给内容的那一块。 */
export function useV3() {
  const { dim, reduced } = useContext(Look);
  const { width: w, height: h } = useWindowDimensions();
  const { left, right, ...safe } = useSafeAreaInsets();
  const tall = h > w;
  // 稿子自带 12 点状态栏和 8 点底部横条的余量，只补多出来的
  const top = Math.max(0, safe.top - 12), bottom = Math.max(0, safe.bottom - 8);
  const rail = tall ? 0 : RAIL;
  const main = {
    left: rail + left, top: NOW + top, width: w - rail - left - right,
    height: h - NOW - top - bottom - (tall ? RAIL_TALL : 0),
  };
  return { c: dim ? DIM : LIT, dim, reduced, w, h, tall, top, bottom, left, right, main };
}

/** 主区里一张书页能放多大。 */
export function pageSize(main: { width: number; height: number }, two: boolean, ratio: number) {
  const width = Math.floor(Math.min(two ? (main.width - 76) / 2 : main.width - 116, (main.height - (two ? 41 : 18)) * ratio));
  return { width, height: Math.round(width / ratio) };
}
