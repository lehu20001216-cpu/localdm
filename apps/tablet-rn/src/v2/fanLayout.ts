/** 线索扇形的排布公式，逐式对应设计稿的 fan / fanL / fpos；画布常量换成实际可用宽高。 */
export interface FanSlot { x: number; y: number; rotate: number }

/** 不超过 8 张一次排完，更多的左右拨着看。 */
export const FAN_STATIC_MAX = 8;
const OVERLAP = 0.75;

export interface FanSize {
  /** 一行卡可占的宽（设计稿横屏 1050、竖屏 770） */
  width: number;
  /** 整把扇子可占的高（设计稿横屏 560、竖屏 900） */
  height: number;
  /** 单张卡的最大高（设计稿横屏 430、竖屏 470） */
  maxCard: number;
}

/** 一行放得下就一把，分两把能明显放大时才分。 */
export function staticFan(ratios: readonly number[], size: FanSize): { cardHeight: number; slots: FanSlot[] } {
  if (!ratios.length) return { cardHeight: 0, slots: [] };
  const fit = (rows: readonly (readonly number[])[]) => Math.min(
    size.maxCard,
    (size.height / rows.length) * 0.86,
    ...rows.map(row => size.width / (row.reduce((sum, r) => sum + r * OVERLAP, 0) + 0.2)),
  );
  const half = Math.ceil(ratios.length / 2);
  const one = [ratios];
  const two = [ratios.slice(0, half), ratios.slice(half)].filter(row => row.length);
  const rows = fit(two) > fit(one) * 1.12 ? two : one;
  const h = fit(rows);
  const slots = rows.flatMap((row, q) => {
    let x = -row.reduce((sum, r) => sum + r * OVERLAP * h, 0) / 2;
    return row.map(r => {
      const w = r * OVERLAP * h;
      const cx = x + w / 2;
      const u = cx / (size.width / 2);
      x += w;
      return { x: cx, y: (q - (rows.length - 1) / 2) * h * 1.14 + u * u * 46 - 22, rotate: u * 8 };
    });
  });
  return { cardHeight: h, slots };
}

/** centers 是每张卡在整条带子上的中心，max 是拨到头的位置。 */
export function slidingFan(ratios: readonly number[], cardHeight: number, width: number): { centers: number[]; max: number } {
  let x = 0;
  const centers = ratios.map(r => {
    const w = r * cardHeight * 0.72;
    const center = x + w / 2;
    x += w;
    return center;
  });
  return { centers, max: Math.max(0, x - width + 40) };
}

export function slidingSlot(center: number, offset: number, width: number): FanSlot {
  'worklet';
  const x = center - offset - width / 2 + 20;
  const u = x / (width / 2);
  return { x, y: Math.min(u * u, 2.4) * 46 - 16, rotate: Math.max(-1.6, Math.min(1.6, u)) * 8 };
}

/** 铺开的小卡只留一列；上下保留内框和标记的空间，按完整字符截取。 */
export function gridCoverTitle(name: string, height: number, pitch: number): string {
  const chars = [...name.trim().replace(/\s+/g, ' ')];
  const capacity = Math.max(2, Math.floor(height * 0.72 / pitch));
  return chars.length <= capacity ? chars.join('') : chars.slice(0, capacity - 1).join('') + '…';
}

/** 竖排分列：先按换行拆，过长的再均分，标点不放列首。 */
export function verticalColumns(text: string, max: number): string[] {
  return text.split('\n').flatMap(part => {
    const chars = [...part.trim()];
    if (!chars.length) return [];
    const per = Math.ceil(chars.length / Math.ceil(chars.length / Math.max(1, max)));
    const out: string[] = [];
    for (let i = 0; i < chars.length;) {
      let end = Math.min(chars.length, i + per);
      while (end < chars.length && '，。、；：！？」』）'.includes(chars[end]!)) end += 1;
      out.push(chars.slice(i, end).join(''));
      i = end;
    }
    return out;
  });
}

const DIGITS = '零一二三四五六七八九十';
export function chineseNumber(n: number): string {
  if (n < 0 || n > 99) return String(n);
  if (n < 11) return DIGITS[n]!;
  if (n < 20) return '十' + DIGITS[n - 10];
  return DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? DIGITS[n % 10] : '');
}
