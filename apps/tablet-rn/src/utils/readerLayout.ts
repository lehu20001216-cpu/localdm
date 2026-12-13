// Existing role IDs stay positive. Each manual uses a separate negative sequence.
export function readerInkPage(kind: 'role' | 'handbook' | 'truth', page: number): number {
  return kind === 'role' ? page : kind === 'truth' ? -2 * page : 1 - 2 * page;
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
