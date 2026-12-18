// Existing role IDs stay positive. Each manual uses a separate negative sequence.
export function readerInkPage(kind: 'role' | 'handbook' | 'truth', page: number): number {
  return kind === 'role' ? page : kind === 'truth' ? -2 * page : 1 - 2 * page;
}

export function parseNativeInkPageKey(pageKey: string): number | null {
  const match = /^(role|handbook|truth)_(\d+)$/.exec(pageKey.trim());
  if (!match) return null;
  const page = Number.parseInt(match[2]!, 10);
  if (!Number.isSafeInteger(page) || page <= 0) return null;
  return readerInkPage(match[1] as 'role' | 'handbook' | 'truth', page);
}

export interface JumpGridLayout {
  dialogMaxWidth: number;
  contentWidth: number;
  cols: number;
  gap: number;
  cellWidth: number;
  cellHeight: number;
  rowCount: number;
  totalContentHeight: number;
  scrollHeight: number;
}

export function computeJumpGridLayout({
  winWidth,
  winHeight,
  insetTop = 0,
  insetBottom = 0,
  insetLeft = 0,
  insetRight = 0,
  totalItems,
  measuredContentWidth,
}: {
  winWidth: number;
  winHeight: number;
  insetTop?: number;
  insetBottom?: number;
  insetLeft?: number;
  insetRight?: number;
  totalItems: number;
  measuredContentWidth?: number | null;
}): JumpGridLayout {
  const isPortrait = winWidth < winHeight;
  const safeW = Math.max(320, winWidth - insetLeft - insetRight);
  const safeH = Math.max(320, winHeight - insetTop - insetBottom);
  const dialogMaxWidth = Math.min(isPortrait ? 640 : 840, Math.max(288, safeW - 48));
  const fallbackContentW = Math.max(220, dialogMaxWidth - 52);
  const contentWidth =
    typeof measuredContentWidth === 'number' && measuredContentWidth >= 180
      ? Math.floor(measuredContentWidth)
      : fallbackContentW;

  const cols = isPortrait
    ? contentWidth >= 460
      ? 4
      : 3
    : contentWidth >= 600
      ? 6
      : contentWidth >= 420
        ? 5
        : 4;
  const gap = cols >= 6 ? 14 : contentWidth >= 420 ? 12 : 10;
  const cellWidth = Math.max(64, Math.floor((contentWidth - gap * (cols - 1)) / cols));
  const cellHeight = Math.max(90, Math.round((cellWidth * 7) / 5));

  const count = Math.max(0, Math.floor(totalItems));
  const rowCount = count === 0 ? 0 : Math.ceil(count / cols);
  const totalContentHeight =
    rowCount === 0 ? 0 : rowCount * cellHeight + Math.max(0, rowCount - 1) * gap + 4;
  const maxScrollHeight = Math.max(220, Math.min(isPortrait ? 620 : 500, safeH - 196));
  const scrollHeight = Math.max(Math.min(maxScrollHeight, Math.max(cellHeight + 4, totalContentHeight)), Math.min(maxScrollHeight, 120));

  return {
    dialogMaxWidth,
    contentWidth,
    cols,
    gap,
    cellWidth,
    cellHeight,
    rowCount,
    totalContentHeight,
    scrollHeight,
  };
}

export function computeJumpAutoScrollY(
  layout: JumpGridLayout,
  activeIndex: number,
): number {
  if (layout.rowCount <= 0 || layout.totalContentHeight <= layout.scrollHeight) return 0;
  const clampedIdx = Math.max(0, activeIndex);
  const row = Math.floor(clampedIdx / layout.cols);
  const rowTop = row * (layout.cellHeight + layout.gap);
  const rowBottom = rowTop + layout.cellHeight;
  const centered = Math.round((rowTop + rowBottom) / 2 - layout.scrollHeight / 2);
  const maxScroll = Math.max(0, layout.totalContentHeight - layout.scrollHeight);
  return Math.max(0, Math.min(maxScroll, centered));
}

const coverPositionByScope = new Map<string, boolean>();

export function resolveInitialCoverState(
  scopeKey: string,
  hasCover: boolean,
  currentPage: number,
  openedPages: number,
): boolean {
  if (!hasCover || !scopeKey) return false;
  if (currentPage > 1) {
    coverPositionByScope.set(scopeKey, false);
    return false;
  }
  const existing = coverPositionByScope.get(scopeKey);
  if (existing !== undefined) return existing;
  const initial = openedPages === 0 && currentPage <= 1;
  coverPositionByScope.set(scopeKey, initial);
  return initial;
}

export function setCoverPosition(scopeKey: string, onCover: boolean): void {
  if (!scopeKey) return;
  coverPositionByScope.set(scopeKey, onCover);
}

export function clearCoverPositionsForTest(): void {
  coverPositionByScope.clear();
}

export const READER_PAGE_RATIO = 461 / 652;
export const READER_DOTS_BOTTOM_OFFSET = 66;
export const READER_DOTS_HEIGHT = 40;
export const READER_STAGE_BOTTOM_OFFSET = 118;
export const READER_STAGE_UNSEAL_BOTTOM_OFFSET = 114;
export const READER_STAGE_UNSEAL_HEIGHT = 42;
export const READER_STAGE_UNSEAL_EXTRA_BOTTOM = 52;
export const READER_PEN_RIGHT_OFFSET = 30;
export const READER_PEN_WIDTH = 56;
export const READER_PEN_GAP = 16;

export interface ReaderStageLayoutInput {
  width: number;
  height: number;
  dt?: number;
  db?: number;
  dl?: number;
  dr?: number;
  layout?: 'orig' | 'one' | 'two' | 'fit';
  penBarOpen?: boolean;
  hasTopStatusPill?: boolean;
  /** 是否显示角色本阶段一键拆封栏（开启时在页码点上方额外预留安全区，避免遮挡剧本页底部） */
  hasStageUnsealBar?: boolean;
  /** 额外底部安全预留像素（与 hasStageUnsealBar 叠加或独立传入） */
  extraBottomReserve?: number;
  scale?: number;
  /** 可选页面真实宽高比（width / height），传入后页面容器严格按该比例适配安全舞台，避免留白或裁边 */
  pageAspectRatio?: number | null;
}

export interface ReaderStageLayout {
  stageTop: number;
  stageBottomReserve: number;
  availableWidth: number;
  availableHeight: number;
  penLeft: number;
  pageWidth: number;
  pageHeight: number;
  pageTop: number;
  spreadScale: number;
  fitWidth: number;
  fitHeight: number;
  fitViewHeight: number;
}

/**
 * 将给定真实宽高比（width / height）的页面严格等比贴合在 (maxWidth, maxHeight) 安全区域内，
 * 确保容器与图片边缘一一对齐，无多余留白边或裁切错位。
 */
export function computeFittedPageDimensions(
  maxWidth: number,
  maxHeight: number,
  aspectRatio: number,
): { width: number; height: number } {
  const safeMaxW = Math.max(100, Math.floor(maxWidth));
  const safeMaxH = Math.max(100, Math.floor(maxHeight));
  const ratio = aspectRatio > 0 && Number.isFinite(aspectRatio) ? aspectRatio : READER_PAGE_RATIO;
  if (safeMaxW / safeMaxH > ratio) {
    const height = safeMaxH;
    const width = Math.max(100, Math.min(safeMaxW, Math.round(height * ratio)));
    return { width, height };
  }
  const width = safeMaxW;
  const height = Math.max(100, Math.min(safeMaxH, Math.round(width / ratio)));
  return { width, height };
}

/**
 * 统一计算角色本与手册阅读舞台的安全几何区域：
 * - 顶部避让 Frame 顶栏（bottom = 64 + dt）及悬浮状态胶囊（bottom = 118 + dt）
 * - 底部避让 PageDots（top = h - (106 + db)）与 Frame 底部导航栏（top = h - (64 + db)）
 * - 横向避让左右安全区与开启态悬浮画笔工具栏 PenToolbar（left = w - (86 + dr)）
 */
export function computeReaderStageLayout({
  width,
  height,
  dt = 0,
  db = 0,
  dl = 0,
  dr = 0,
  layout = 'one',
  penBarOpen = false,
  hasTopStatusPill = false,
  hasStageUnsealBar = false,
  extraBottomReserve = 0,
  scale,
  pageAspectRatio,
}: ReaderStageLayoutInput): ReaderStageLayout {
  const safeW = Math.max(320, width);
  const safeH = Math.max(320, height);
  const tall = safeH > safeW;
  const s =
    scale ??
    Math.max(
      0.6,
      Math.min(1.25, tall ? Math.min(safeW / 834, safeH / 1194) : Math.min(safeW / 1194, safeH / 834)),
    );

  const stageTop = (hasTopStatusPill ? 126 : 74) + dt;
  const stageUnsealReserve = hasStageUnsealBar ? READER_STAGE_UNSEAL_EXTRA_BOTTOM : 0;
  const normalizedExtraBottom =
    typeof extraBottomReserve === 'number' && Number.isFinite(extraBottomReserve)
      ? Math.max(0, extraBottomReserve)
      : 0;
  const stageBottomReserve =
    READER_STAGE_BOTTOM_OFFSET + stageUnsealReserve + normalizedExtraBottom + db;
  const availableHeight = Math.max(180, safeH - stageTop - stageBottomReserve);

  const penLeft = safeW - (READER_PEN_RIGHT_OFFSET + READER_PEN_WIDTH + dr);
  const minSidePadLeft = 24 + dl;
  const minSidePadRight = penBarOpen
    ? READER_PEN_RIGHT_OFFSET + READER_PEN_WIDTH + READER_PEN_GAP + dr
    : 24 + dr;
  const centeredSidePad = Math.max(minSidePadLeft, minSidePadRight);
  const availableWidth = Math.max(180, safeW - centeredSidePad * 2);

  const maxLeafWidth = layout === 'two' ? availableWidth / 2 : availableWidth;
  const hasExplicitAspect =
    typeof pageAspectRatio === 'number' && Number.isFinite(pageAspectRatio) && pageAspectRatio > 0;

  let pageWidth: number;
  let pageHeight: number;
  if (hasExplicitAspect) {
    const fitted = computeFittedPageDimensions(maxLeafWidth, availableHeight, pageAspectRatio);
    pageWidth = fitted.width;
    pageHeight = fitted.height;
  } else {
    const baseW = Math.round((tall ? 690 : 461) * s);
    const baseH = Math.round((tall ? 976 : 652) * s);
    const fitScale = Math.min(1, availableHeight / baseH, maxLeafWidth / baseW);
    pageWidth = Math.max(100, Math.floor(baseW * fitScale));
    pageHeight = Math.max(140, Math.floor(baseH * fitScale));
  }
  const pageTop = stageTop + Math.max(0, Math.floor((availableHeight - pageHeight) / 2));

  const effectiveRatio = hasExplicitAspect ? pageAspectRatio : READER_PAGE_RATIO;
  const fitWidth = Math.max(180, Math.min(940, Math.round(safeW * 0.92), availableWidth));
  const fitHeight = Math.max(pageHeight, Math.round(fitWidth / effectiveRatio));
  const fitViewHeight = availableHeight;

  return {
    stageTop,
    stageBottomReserve,
    availableWidth,
    availableHeight,
    penLeft,
    pageWidth,
    pageHeight,
    pageTop,
    spreadScale: 1,
    fitWidth,
    fitHeight,
    fitViewHeight,
  };
}

