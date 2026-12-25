import type { ImageSource } from 'expo-image';
import { groupPath } from '../utils/clueIndex';

export interface Owner { id: string; name: string; face: ImageSource | null; mine: boolean }
export interface Clue {
  id: string;
  group: string;
  /** 组里第几张，从 1 数 */
  order: number;
  /** 正面宽高比；没有背面时 backRatio 和它一样 */
  ratio: number;
  backRatio: number;
  hasBack: boolean;
  /** 单面卡：false 是合着，true 是翻开。双面卡：false 正面，true 背面 */
  showBack: boolean;
  /** 翻开看过图面 */
  opened: boolean;
  /** 自己标的「看过」 */
  seen: boolean;
  /** 刚发来，还没看 */
  fresh: boolean;
  bookmarked?: boolean;
  /** 专属线索是谁的，公共的不传 */
  owner?: Owner | null;
}
export type Side = 'front' | 'back' | 'cover';
export type ClueImage = (id: string, side: 'front' | 'back', size: 'thumb' | 'full') => ImageSource | null;

/** 合着的单面卡没有图可给，也不能去请求正面图。 */
export const sideOf = (clue: Clue, turned: boolean): Side => clue.hasBack ? (turned ? 'back' : 'front') : turned ? 'front' : 'cover';
export const ratioOf = (clue: Clue) => clue.hasBack && clue.showBack ? clue.backRatio : clue.ratio;
export const ownerText = (owner: Owner) => owner.mine ? '你的' : `${owner.name}的`;

// ---------- 找线索 ----------
export interface ClueFilter { read: 'new' | 'opened' | null; marked: boolean; mine: boolean; round: string | null; person: string | null; query: string }
export const NO_FILTER: ClueFilter = { read: null, marked: false, mine: false, round: null, person: null, query: '' };
export const found = (clue: Clue, f: ClueFilter, matches: (clue: Clue, query: string) => boolean) => {
  const path = f.round || f.person ? groupPath(clue.group) : null;
  return (!f.read || clue.opened === (f.read === 'opened')) && (!f.marked || !!clue.bookmarked) && (!f.mine || !!clue.owner?.mine)
    && (!f.round || path!.round === f.round) && (!f.person || clue.owner?.name === f.person || path!.person === f.person)
    && (!f.query.trim() || matches(clue, f.query.trim()));
};

// ---------- 全部铺开 ----------
export interface Section { key: string; group: string; owner?: Owner; clues: Clue[] }
/** 每组一段。整组都有主人、而且一个人不止一张时按人分开，自己的排最前。 */
export function sections(clues: readonly Clue[], groups: readonly string[]): Section[] {
  return groups.flatMap<Section>(group => {
    const inside = clues.filter(clue => clue.group === group);
    if (!inside.length) return [];
    const sorted = [...inside.filter(clue => clue.owner?.mine), ...inside.filter(clue => !clue.owner?.mine)];
    const owners = new Map(sorted.flatMap(clue => clue.owner ? [[clue.owner.id, clue.owner] as const] : []));
    if (owners.size === 0 || owners.size === inside.length || inside.some(clue => !clue.owner)) return [{ key: group, group, clues: sorted }];
    return [...owners.values()].map(owner => ({ key: `${group}|${owner.id}`, group, owner, clues: sorted.filter(clue => clue.owner!.id === owner.id) }));
  });
}

/** 扫描件的宽高总差着一点，排成一片就参差不齐。差不到 5% 的算同一种，按中间那张来；只给缩略图用。 */
export function evenRatios(clues: readonly Clue[]): Clue[] {
  const all = [...new Set(clues.flatMap(clue => [clue.ratio, clue.backRatio]))].sort((a, b) => a - b), even = new Map<number, number>();
  for (let i = 0; i < all.length;) {
    const like = all.slice(i).filter(r => r <= all[i]! * 1.05);
    for (const r of like) even.set(r, like[like.length >> 1]!);
    i += like.length;
  }
  return clues.map(clue => ({ ...clue, ratio: even.get(clue.ratio)!, backRatio: even.get(clue.backRatio)! }));
}

// ---------- 摊开一叠 ----------
export interface FanLayout {
  height: number;
  /** 每张卡的中心，以整块的正中为原点。y 是所在那一行 */
  spots: { x: number; y: number; w: number; /** 左边露出来多宽 */ shown: number }[];
  /** 放不下时能往左拨多远 */
  max: number;
  /** 互相压着；不压着时只略歪一点 */
  overlap: boolean;
}
/** 横屏一行，竖屏两行。先靠压得更紧来放下，压到只露四成还放不下（六个人一人一张刚好放得下）才改成左右拨。 */
export function fan(ratios: readonly number[], box: { width: number; height: number }, tall: boolean): FanLayout {
  const half = tall && ratios.length > 2 ? Math.ceil(ratios.length / 2) : ratios.length;
  const rows = [ratios.slice(0, half), ratios.slice(half)].filter(row => row.length);
  const height = Math.min(460, box.height * (tall ? 0.92 / rows.length : 0.76), ...ratios.map(r => box.width * (tall ? 0.8 : 0.5) / r));
  // 两头的卡是斜的，左右各留一点，角才不会被屏幕边切掉
  const wide = box.width - 48;
  const loose = tall ? 1.1 : 0.71;
  const room = rows.map(row => {
    const steps = row.slice(1).reduce((sum, r, i) => sum + (r + row[i]!) / 2 * height, 0);
    return { steps, ends: (row[0]! + row.at(-1)!) / 2 * height };
  });
  const fit = Math.min(loose, ...room.map(({ steps, ends }) => steps ? (wide - ends) / steps : loose));
  const step = fit < 0.4 ? 0.62 : fit;
  const lengths = room.map(({ steps, ends }) => ends + steps * step);
  const max = Math.max(0, ...lengths.map(length => length - wide));
  const spots = rows.flatMap((row, q) => {
    let x = -(max ? wide : lengths[q]!) / 2;
    return row.map((r, i) => {
      x += i ? (r + row[i - 1]!) / 2 * height * step : r * height / 2;
      const next = row[i + 1];
      const shown = next ? (r + next) / 2 * height * step + (r - next) / 2 * height : r * height;
      return { x, y: (q - (rows.length - 1) / 2) * box.height / rows.length, w: r * height, shown: Math.min(r * height, shown) };
    });
  });
  return { height, spots, max, overlap: step < 1 };
}
