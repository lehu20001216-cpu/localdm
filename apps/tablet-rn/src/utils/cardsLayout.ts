import { cardFrontAspectRatio, type ClueCard, type ClueGroupMeta } from '../data/models';
import { isDirtyGroupLabel, resolveClueGroupLabel } from './clueIndex';

export const WALL_CARD_GAP = 20;
export const WALL_SIDE_SCALE = 0.78;
export const WALL_SIDE_SCALE_PORTRAIT = 0.8;

export interface WallCardSize {
  w: number;
  h: number;
}

export interface WallLayoutResult {
  sizes: WallCardSize[];
  w: number[];
  h: number[];
  P: number[];
  cardGap: number;
  sideScale: number;
}

/**
 * 计算线索墙每张卡的真实尺寸与前缀位置表。
 * 卡宽 = cardH * 真实宽高比；过宽时按舞台宽度封顶并等比缩小高度。
 * 相邻卡间距恒为正数 cardGap，确保任意横竖混排下不重叠。
 */
export function computeWallLayout(
  cards: readonly ClueCard[],
  cardH: number,
  stageW: number,
  sideScale: number,
  cardGap: number = WALL_CARD_GAP,
): WallLayoutResult {
  const maxCardW = stageW > 0 ? Math.max(160, stageW * 0.72) : Number.POSITIVE_INFINITY;
  const sizes: WallCardSize[] = cards.map((card) => {
    const ratio = Math.max(0.3, Math.min(3.5, cardFrontAspectRatio(card) ?? 1.5));
    const rawW = cardH * ratio;
    if (rawW > maxCardW) {
      const w = maxCardW;
      const h = w / ratio;
      return { w, h };
    }
    return { w: rawW, h: cardH };
  });
  const w = sizes.map((s) => s.w);
  const h = sizes.map((s) => s.h);
  const P = [0];
  for (const width of w) {
    P.push(P[P.length - 1]! + sideScale * width + cardGap);
  }
  return { sizes, w, h, P, cardGap, sideScale };
}

/**
 * 相邻两张卡中心的真实距离（以 from 为中心时，to 相对 from 的中心距）。
 */
export function wallStepDistance(
  w: readonly number[],
  fromIdx: number,
  toIdx: number,
  sideScale: number,
  cardGap: number,
): number {
  const wf = w[fromIdx];
  const wt = w[toIdx];
  if (wf === undefined || wt === undefined) {
    return 300;
  }
  return wf / 2 + cardGap + (sideScale * wt) / 2;
}

/**
 * 第 j 张卡中心相对舞台中心的 x：在「以 c 为中心」的静止布局之间随 p 线性插值。
 */
export function computeWallCardX(
  p: number,
  j: number,
  w: readonly number[],
  P: readonly number[],
  sideScale: number,
  cardGap: number,
): number {
  'worklet';
  const last = w.length - 1;
  if (last < 0) return 0;
  const dist = (c: number) => {
    if (j === c) return 0;
    if (j > c) return w[c]! / 2 + cardGap + (P[j]! - P[c + 1]!) + (sideScale * w[j]!) / 2;
    return -(w[c]! / 2 + cardGap + (P[c]! - P[j + 1]!) + (sideScale * w[j]!) / 2);
  };
  if (p <= 0) {
    const step = last >= 1 ? w[0]! / 2 + cardGap + (sideScale * w[1]!) / 2 : w[0]! + cardGap;
    return dist(0) - p * step;
  }
  if (p >= last) {
    const step =
      last >= 1 ? w[last]! / 2 + cardGap + (sideScale * w[last - 1]!) / 2 : w[last]! + cardGap;
    return dist(last) - (p - last) * step;
  }
  const c0 = Math.min(last, Math.max(0, Math.floor(p)));
  const c1 = Math.min(last, c0 + 1);
  const t = p - c0;
  return dist(c0) * (1 - t) + dist(c1) * t;
}

export interface JustifiedGridItem<T extends ClueCard = ClueCard> {
  card: T;
  width: number;
  height: number;
  aspectRatio: number;
}

export interface JustifiedGridRow<T extends ClueCard = ClueCard> {
  height: number;
  items: JustifiedGridItem<T>[];
}

/**
 * 等高行排版（justified rows）纯函数：
 * 同一行等高，每张卡按真实宽高比占宽；非最后一行尽量撑满容器宽度，最后一行不强行拉伸。
 */
export function layoutJustifiedGridRows<T extends ClueCard>(
  cards: readonly T[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number,
): JustifiedGridRow<T>[] {
  if (containerWidth <= 0 || targetRowHeight <= 0 || cards.length === 0) {
    return [];
  }

  const rows: JustifiedGridRow<T>[] = [];
  let current: Array<{ card: T; aspectRatio: number }> = [];
  let rowAspectSum = 0;

  const flushJustified = (items: Array<{ card: T; aspectRatio: number }>, aspectSum: number) => {
    const availW = Math.max(1, containerWidth - gap * (items.length - 1));
    const rowH = Math.max(72, availW / aspectSum);
    rows.push({
      height: rowH,
      items: items.map((entry) => ({
        card: entry.card,
        aspectRatio: entry.aspectRatio,
        width: rowH * entry.aspectRatio,
        height: rowH,
      })),
    });
  };

  for (const card of cards) {
    const ratio = Math.max(0.3, Math.min(3.5, cardFrontAspectRatio(card) ?? 1.5));
    const idealW = targetRowHeight * ratio;
    const currentNaturalW = rowAspectSum * targetRowHeight + Math.max(0, current.length - 1) * gap;

    if (current.length > 0 && currentNaturalW + gap + idealW > containerWidth) {
      const availWithout = Math.max(1, containerWidth - gap * (current.length - 1));
      const hWithout = availWithout / rowAspectSum;
      const availWith = Math.max(1, containerWidth - gap * current.length);
      const hWith = availWith / (rowAspectSum + ratio);

      // 比较「封口当前行」与「硬塞进这一张」哪个更接近目标行高
      if (Math.abs(hWithout - targetRowHeight) <= Math.abs(hWith - targetRowHeight)) {
        flushJustified(current, rowAspectSum);
        current = [{ card, aspectRatio: ratio }];
        rowAspectSum = ratio;
      } else {
        current.push({ card, aspectRatio: ratio });
        rowAspectSum += ratio;
        flushJustified(current, rowAspectSum);
        current = [];
        rowAspectSum = 0;
      }
      continue;
    }

    current.push({ card, aspectRatio: ratio });
    rowAspectSum += ratio;

    // 单张超宽卡占满一整行时立即封口
    if (current.length === 1 && idealW >= containerWidth) {
      flushJustified(current, rowAspectSum);
      current = [];
      rowAspectSum = 0;
    }
  }

  // 最后一行不强行拉伸，仅在单卡超出容器宽度时等比缩小
  if (current.length > 0) {
    const naturalTotalW = rowAspectSum * targetRowHeight + gap * (current.length - 1);
    const rowH =
      naturalTotalW > containerWidth
        ? Math.max(72, (containerWidth - gap * (current.length - 1)) / rowAspectSum)
        : targetRowHeight;
    rows.push({
      height: rowH,
      items: current.map((entry) => ({
        card: entry.card,
        aspectRatio: entry.aspectRatio,
        width: rowH * entry.aspectRatio,
        height: rowH,
      })),
    });
  }

  return rows;
}

export interface GridGroupSection<T extends ClueCard = ClueCard> {
  groupName: string;
  visibleCount: number;
  rows: JustifiedGridRow<T>[];
}

export interface GroupedGridOffsetMetrics {
  topPadding: number;
  headerHeight: number;
  headerMarginBottom: number;
  rowGap: number;
  sectionGap: number;
}

/**
 * 按真实分组顺序为网格总览分组排版：
 * 各组独立调用 `layoutJustifiedGridRows`，不跨组混排，并过滤掉不可用卡片与空分组。
 */
export function layoutGroupedGridSections<T extends ClueCard>(
  cards: readonly T[],
  groupOrder: readonly string[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number,
): GridGroupSection<T>[] {
  if (containerWidth <= 0 || targetRowHeight <= 0 || cards.length === 0) {
    return [];
  }

  const byGroup = new Map<string, T[]>();
  for (const card of cards) {
    if (!card.isAvailable) continue;
    const list = byGroup.get(card.groupName) ?? [];
    list.push(card);
    byGroup.set(card.groupName, list);
  }

  const orderedNames: string[] = [];
  const seen = new Set<string>();
  for (const name of groupOrder) {
    if (!seen.has(name) && byGroup.has(name)) {
      seen.add(name);
      orderedNames.push(name);
    }
  }
  for (const name of byGroup.keys()) {
    if (!seen.has(name)) {
      seen.add(name);
      orderedNames.push(name);
    }
  }

  const sections: GridGroupSection<T>[] = [];
  for (const groupName of orderedNames) {
    const groupCards = byGroup.get(groupName);
    if (!groupCards || groupCards.length === 0) continue;
    const rows = layoutJustifiedGridRows(groupCards, containerWidth, targetRowHeight, gap);
    if (rows.length === 0) continue;
    sections.push({
      groupName,
      visibleCount: groupCards.length,
      rows,
    });
  }
  return sections;
}

/**
 * 计算分组网格中每张卡片的垂直滚动定位点（计入分组标题、行间距与组间距）。
 * 首行定位到该组标题顶部，其余行定位到对应行顶部。
 */
export function computeGroupedGridCardOffsets<T extends ClueCard>(
  sections: readonly GridGroupSection<T>[],
  metrics: GroupedGridOffsetMetrics,
): Map<string, number> {
  const offsets = new Map<string, number>();
  let y = Math.max(0, metrics.topPadding);
  const headerTotal = Math.max(0, metrics.headerHeight) + Math.max(0, metrics.headerMarginBottom);

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const section = sections[sIdx]!;
    const sectionTop = y;
    let rowY = sectionTop + headerTotal;

    for (let rIdx = 0; rIdx < section.rows.length; rIdx++) {
      const row = section.rows[rIdx]!;
      const targetOffset = rIdx === 0 ? sectionTop : rowY;
      for (const item of row.items) {
        offsets.set(item.card.cardId, targetOffset);
      }
      rowY += row.height;
      if (rIdx < section.rows.length - 1) {
        rowY += Math.max(0, metrics.rowGap);
      }
    }

    y = rowY;
    if (sIdx < sections.length - 1) {
      y += Math.max(0, metrics.sectionGap);
    }
  }

  return offsets;
}

/**
 * 格式化线索卡展示名称：「组名 卡名」，若卡名已含组名则只显示卡名。
 */
export function formatCardDisplayTitle(
  card: Pick<ClueCard, 'groupName' | 'displayName' | 'groupDisplayName'>,
  clueGroups?: ReadonlyMap<string, ClueGroupMeta> | readonly ClueGroupMeta[],
): string {
  const rawGroup = card.groupName?.trim() ?? '';
  const hasCardDisplay = typeof card.groupDisplayName === 'string' && card.groupDisplayName.trim().length > 0;
  const hasMetaDisplay = Boolean(
    rawGroup &&
    clueGroups &&
    (Array.isArray(clueGroups)
      ? clueGroups.find((g) => g.rawKey === rawGroup)?.displayName?.trim()
      : (clueGroups as ReadonlyMap<string, ClueGroupMeta>).get(rawGroup)?.displayName?.trim()),
  );
  const group = rawGroup
    ? hasCardDisplay || hasMetaDisplay || isDirtyGroupLabel(rawGroup)
      ? resolveClueGroupLabel(rawGroup, clueGroups, card.groupDisplayName)
      : rawGroup
    : (card.groupDisplayName?.trim() ?? '');
  const name = card.displayName?.trim() ?? '';
  if (!group) return name;
  if (!name) return group;
  if (name.includes(group)) return name;
  return `${group} ${name}`;
}

/**
 * 线索卡统一圆角：按卡宽约 8% 取整，最小 4px，避免原图圆角较大时四角露白。
 */
export function clueCardBorderRadius(cardWidth: number): number {
  if (!Number.isFinite(cardWidth) || cardWidth <= 0) return 6;
  return Math.max(4, Math.round(cardWidth * 0.08));
}

/**
 * 选角页横屏非 released 状态下的角色卡尺寸：
 * 按每行张数（最多 6 张）与可用宽度 clamp 到 [156, 196]，等比算高度，
 * 并保证 cardRowTop + cardHeight 到底部认领条顶边至少留 40px（最低缩到 156）。
 */
export function computeLandscapeRoleCardSize(
  winW: number,
  winH: number,
  roleCount: number,
  cardRowTop = 220,
  claimBarBottom = 40,
  claimBarHeight = 96,
): { cardWidth: number; cardHeight: number } {
  const n = Math.max(1, Math.min(6, roleCount));
  const rawW = (winW - 48 - (n - 1) * 22) / n;
  let cardWidth = Math.max(156, Math.min(196, Math.floor(rawW)));
  let cardHeight = Math.round(cardWidth * (232 / 156));
  const maxCardHeight = winH - claimBarBottom - claimBarHeight - cardRowTop - 40;
  if (cardHeight > maxCardHeight) {
    const shrunkW = Math.floor(maxCardHeight * (156 / 232));
    cardWidth = Math.max(156, Math.min(cardWidth, shrunkW));
    cardHeight = Math.round(cardWidth * (232 / 156));
  }
  return { cardWidth, cardHeight };
}
