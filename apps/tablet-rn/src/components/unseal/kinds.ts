export const KINDS = ['fire', 'ice', 'meteor', 'wax', 'ink', 'bolt'] as const;
export type UnsealKind = (typeof KINDS)[number];

// 进度环主色与光晕色（与设计演示 COL / GLOW 一致；墨用深色环 + 金色光晕）
export const RING_COL: Record<UnsealKind, string> = {
  fire: '#FF8A3D',
  ice: '#9EE6FF',
  meteor: '#B79CFF',
  wax: '#E8C26A',
  ink: '#120a0c',
  bolt: '#E6F3FF',
};
export const RING_GLOW: Record<UnsealKind, string> = {
  fire: '#ff5a1f',
  ice: '#4fc3ff',
  meteor: '#8d6bff',
  wax: '#d9a441',
  ink: '#D9B26F',
  bolt: '#5ab0ff',
};
// 蓄力光点颜色（墨的黑点看不见，用金色）
export const CHARGE_COL: Record<UnsealKind, string> = { ...RING_COL, ink: '#D9B26F' };

export const pickKind = (): UnsealKind => KINDS[Math.floor(Math.random() * KINDS.length)] ?? 'fire';

// 顺序与 KINDS 一致：命中时刻 ms、震屏幅度 px、震屏时长 ms
const SHAKE: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [490, 5, 260],
  [380, 9, 340],
  [300, 6, 300],
  [0, 0, 0],
  [260, 8, 320],
];

/** 特效时钟 tm(ms) 下页面应有的震屏位移；tm<0 表示没在播放 */
export function shakeAt(tm: number, kindIdx: number): { x: number; y: number } {
  'worklet';
  const s = SHAKE[kindIdx];
  if (tm < 0 || !s || s[2] === 0) return { x: 0, y: 0 };
  const u = (tm - s[0]) / s[2];
  if (u < 0 || u > 1) return { x: 0, y: 0 };
  const d = 1 - u;
  return { x: -s[1] * d * Math.cos(u * Math.PI * 3), y: s[1] * 0.7 * d * Math.sin(u * Math.PI * 3 + 1) };
}
