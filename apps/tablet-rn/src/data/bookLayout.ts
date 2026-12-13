export function bookPair(page: number, pageCount: number): { left: number | null; right: number | null } {
  const p = Math.max(1, Math.min(pageCount, Math.floor(page)));
  const right = p % 2 ? p : p + 1;
  return { left: right > 1 ? right - 1 : null, right: right <= pageCount ? right : null };
}

export function bookPairWithCover(
  page: number,
  pageCount: number,
  hasCover: boolean,
): { left: number | null; right: number | null } {
  if (hasCover && page <= 0) {
    return { left: null, right: 0 };
  }
  return bookPair(page, pageCount);
}

export function bookLayers(page: number, pageCount: number): { left: number; right: number } {
  const pair = bookPair(page, pageCount);
  return { left: Math.min(10, Math.max(0, (pair.left ?? 1) - 1)), right: Math.min(10, Math.max(0, pageCount - (pair.right ?? pageCount))) };
}

export function bookLayersWithCover(
  page: number,
  pageCount: number,
  hasCover: boolean,
): { left: number; right: number } {
  if (hasCover && page <= 0) {
    return { left: 0, right: Math.min(10, Math.max(0, pageCount)) };
  }
  return bookLayers(page, pageCount);
}

export function pageAtPosition(x: number, width: number, pageCount: number, minPage = 1): number {
  'worklet';
  const span = pageCount - minPage;
  if (span <= 0 || width <= 0) return minPage;
  return Math.max(minPage, Math.min(pageCount, minPage + Math.round((x / width) * span)));
}

export function limitBookPage(page: number, opened: number, isRole: boolean): number {
  return isRole ? Math.max(1, Math.min(page, opened)) : page;
}

export function limitBookPageWithCover(
  page: number,
  opened: number,
  isRole: boolean,
  hasCover: boolean,
): number {
  if (hasCover && page <= 0) return 0;
  return limitBookPage(page, opened, isRole);
}

export function stepBookSpreadWithCover(
  currentEffectivePage: number,
  forward: boolean,
  pageCount: number,
  hasCover: boolean,
): number {
  if (hasCover && currentEffectivePage <= 0) {
    return forward ? 1 : 0;
  }
  const pair = bookPair(currentEffectivePage, pageCount);
  if (forward) {
    const nextRight = (pair.right ?? currentEffectivePage) + 1;
    return Math.min(pageCount, nextRight);
  }
  if (pair.left === null) {
    return hasCover ? 0 : 1;
  }
  return Math.max(1, pair.left - 1);
}

export interface BookStageMetrics {
  scale: number;
  originX: number;
  originY: number;
  pageWidth: number;
  pageHeight: number;
  top: number;
  leftX: number;
  rightX: number;
  spineX: number;
  spineWidth: number;
  barX: number;
  barTop: number;
  barWidth: number;
  barHeight: number;
  dotCenterX: (pageNum: number, pageCount: number, minPage?: number) => number;
}

/**
 * 严格按 t3xs1 1180x820 基准几何比例缩放：
 * PW=460, PH=640, TOP=64, LX=130, RX=590, SPINE=550/80, BAR=290/742/600x48。
 */
export function computeBookStage(width: number, height: number, topInset = 0): BookStageMetrics {
  const safeW = Math.max(320, width);
  const safeH = Math.max(240, height);
  const s = Math.min(safeW / 1180, safeH / 820);
  const originX = (safeW - 1180 * s) / 2;
  const originY = (safeH - 820 * s) / 2;
  const pageWidth = 460 * s;
  const pageHeight = 640 * s;
  const minTop = topInset > 0 ? topInset + 40 : 0;
  const top = Math.max(originY + 64 * s, minTop);
  const leftX = originX + 130 * s;
  const rightX = originX + 590 * s;
  const spineX = originX + 550 * s;
  const spineWidth = 80 * s;
  const barX = originX + 290 * s;
  const barTop = Math.min(safeH - 58 * s, Math.max(originY + 742 * s, top + pageHeight + 22 * s));
  const barWidth = 600 * s;
  const barHeight = 48 * s;
  return {
    scale: s,
    originX,
    originY,
    pageWidth,
    pageHeight,
    top,
    leftX,
    rightX,
    spineX,
    spineWidth,
    barX,
    barTop,
    barWidth,
    barHeight,
    dotCenterX: (pageNum: number, pageCount: number, minPage = 1) => {
      const span = pageCount - minPage;
      if (span <= 0) return barWidth / 2;
      return 34 * s + (Math.max(minPage, Math.min(pageCount, pageNum)) - minPage) * ((532 * s) / span);
    },
  };
}

export function darkenHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const f = Math.max(0, Math.min(1, factor));
  const r = Math.round(parseInt(clean.slice(0, 2), 16) * f);
  const g = Math.round(parseInt(clean.slice(2, 4), 16) * f);
  const b = Math.round(parseInt(clean.slice(4, 6), 16) * f);
  return `rgb(${r},${g},${b})`;
}
