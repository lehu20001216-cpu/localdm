import { COLUMN_COUNT } from '../core';

export const SPIDER_BOARD_MARGIN = 16;
export const SPIDER_DEFAULT_FACEDOWN_GAP = 12;
export const SPIDER_MIN_FACEDOWN_GAP = 6;
export const SPIDER_DEFAULT_FACEUP_GAP = 30;
export const SPIDER_MIN_FACEUP_GAP = 22;
export const SPIDER_SCROLL_DRAG_HOLD_MS = 200;

export interface SpiderColumnMetrics {
  faceDownGap: number;
  faceUpGap: number;
  totalHeight: number;
  overflows: boolean;
}

export interface SpiderLayoutInput {
  viewportWidth: number;
  viewportHeight: number;
  columns: readonly (readonly number[])[];
  faceUp: readonly boolean[];
}

export interface SpiderLayout {
  cardWidth: number;
  cardHeight: number;
  columnGap: number;
  boardMargin: number;
  totalBoardWidth: number;
  needsHorizontalScroll: boolean;
  availableTableHeight: number;
  columnMetrics: readonly SpiderColumnMetrics[];
  maxColumnHeight: number;
  needsVerticalScroll: boolean;
  /** 当盘面需要纵向滚动时，拖拽起手需长按 200ms 防止与滚动手势冲突。 */
  dragHoldMs: number;
}

/** 顶上标题和提示两行，加底下牌堆那一排 */
const HEADER_AND_TOOLBAR_HEIGHT = 194;

/**
 * 按 PLAN-v2.md §5.4 压缩单列高度：
 * 1. 先压缩暗牌间距（最低 6pt）；
 * 2. 再压缩明牌间距（最低 22pt）；
 * 3. 若仍超过可用高度，标记 overflows=true，允许盘面纵向滚动。
 */
export function computeColumnMetrics(
  faceDownCount: number,
  faceUpCount: number,
  cardHeight: number,
  availableHeight: number,
): SpiderColumnMetrics {
  const totalCards = faceDownCount + faceUpCount;
  if (totalCards <= 1) {
    return {
      faceDownGap: SPIDER_DEFAULT_FACEDOWN_GAP,
      faceUpGap: SPIDER_DEFAULT_FACEUP_GAP,
      totalHeight: cardHeight,
      overflows: cardHeight > availableHeight,
    };
  }

  // 最后一张牌占完整 cardHeight，其余牌占各自间隔
  // 若有明牌，则暗牌全部贡献 faceDownGap，明牌除最后一张外贡献 (faceUpCount - 1) 个 faceUpGap
  const fdSlots = faceUpCount > 0 ? faceDownCount : Math.max(0, faceDownCount - 1);
  const fuSlots = Math.max(0, faceUpCount - 1);

  let faceDownGap = SPIDER_DEFAULT_FACEDOWN_GAP;
  let faceUpGap = SPIDER_DEFAULT_FACEUP_GAP;

  const heightFor = (fd: number, fu: number) => fdSlots * fd + fuSlots * fu + cardHeight;

  if (heightFor(faceDownGap, faceUpGap) > availableHeight && fdSlots > 0) {
    const excess = heightFor(faceDownGap, faceUpGap) - availableHeight;
    const reduced = Math.floor(faceDownGap - excess / fdSlots);
    faceDownGap = Math.max(SPIDER_MIN_FACEDOWN_GAP, Math.min(SPIDER_DEFAULT_FACEDOWN_GAP, reduced));
  }

  if (heightFor(faceDownGap, faceUpGap) > availableHeight && fuSlots > 0) {
    const excess = heightFor(faceDownGap, faceUpGap) - availableHeight;
    const reduced = Math.floor(faceUpGap - excess / fuSlots);
    faceUpGap = Math.max(SPIDER_MIN_FACEUP_GAP, Math.min(SPIDER_DEFAULT_FACEUP_GAP, reduced));
  }

  const totalHeight = heightFor(faceDownGap, faceUpGap);
  return {
    faceDownGap,
    faceUpGap,
    totalHeight,
    overflows: totalHeight > availableHeight,
  };
}

export function computeSpiderLayout(input: SpiderLayoutInput): SpiderLayout {
  const safeW = Number.isFinite(input.viewportWidth) && input.viewportWidth > 0 ? input.viewportWidth : 1024;
  const safeH = Number.isFinite(input.viewportHeight) && input.viewportHeight > 0 ? input.viewportHeight : 768;

  const isNarrow = safeW < 640;
  const boardMargin = isNarrow ? 8 : SPIDER_BOARD_MARGIN;
  const columnGap = safeW >= 900 ? 8 : isNarrow ? 3 : 5;
  const usableWidth = Math.max(240, safeW - boardMargin * 2);
  const rawCardWidth = Math.floor((usableWidth - columnGap * (COLUMN_COUNT - 1)) / COLUMN_COUNT);
  const minCardWidth = isNarrow ? 34 : 46;
  const cardWidth = Math.max(minCardWidth, Math.min(104, rawCardWidth));
  const cardHeight = Math.round(cardWidth * 1.38);
  const totalBoardWidth = cardWidth * COLUMN_COUNT + columnGap * (COLUMN_COUNT - 1);
  const needsHorizontalScroll = totalBoardWidth > usableWidth;

  const availableTableHeight = Math.max(220, safeH - HEADER_AND_TOOLBAR_HEIGHT - boardMargin * 2);

  const columnMetrics: SpiderColumnMetrics[] = [];
  let maxColumnHeight = cardHeight;
  let needsVerticalScroll = false;

  for (let colIdx = 0; colIdx < COLUMN_COUNT; colIdx += 1) {
    const col = input.columns[colIdx] ?? [];
    let fd = 0;
    let fu = 0;
    for (let i = 0; i < col.length; i += 1) {
      const id = col[i];
      if (id !== undefined && input.faceUp[id]) {
        fu += 1;
      } else {
        fd += 1;
      }
    }
    const m = computeColumnMetrics(fd, fu, cardHeight, availableTableHeight);
    columnMetrics.push(m);
    if (m.totalHeight > maxColumnHeight) {
      maxColumnHeight = m.totalHeight;
    }
    if (m.overflows) {
      needsVerticalScroll = true;
    }
  }

  return {
    cardWidth,
    cardHeight,
    columnGap,
    boardMargin,
    totalBoardWidth,
    needsHorizontalScroll,
    availableTableHeight,
    columnMetrics,
    maxColumnHeight,
    needsVerticalScroll,
    dragHoldMs: needsVerticalScroll ? SPIDER_SCROLL_DRAG_HOLD_MS : 0,
  };
}
