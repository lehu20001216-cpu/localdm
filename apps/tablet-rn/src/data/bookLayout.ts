export function bookPair(page: number, pageCount: number): { left: number | null; right: number | null } {
  const p = Math.max(1, Math.min(pageCount, Math.floor(page)));
  const right = p % 2 ? p : p + 1;
  return { left: right > 1 ? right - 1 : null, right: right <= pageCount ? right : null };
}

export function bookLayers(page: number, pageCount: number): { left: number; right: number } {
  const pair = bookPair(page, pageCount);
  return { left: Math.min(10, Math.max(0, (pair.left ?? 1) - 1)), right: Math.min(10, Math.max(0, pageCount - (pair.right ?? pageCount))) };
}

export function pageAtPosition(x: number, width: number, pageCount: number): number {
  'worklet';
  if (pageCount <= 1 || width <= 0) return 1;
  return Math.max(1, Math.min(pageCount, 1 + Math.round(x / width * (pageCount - 1))));
}

export function limitBookPage(page: number, opened: number, isRole: boolean): number {
  return isRole ? Math.max(1, Math.min(page, opened)) : page;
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
  dotCenterX: (pageNum: number, pageCount: number) => number;
}

/**
 * 严格按 reader-book-anim.html 1180x820 基准几何比例缩放：
 * PW=340, PH=480, TOP=120, LX=250, RX=590, SPINE=550/80, BAR=290/650/600x52。
 */
export function computeBookStage(width: number, height: number, topInset = 0): BookStageMetrics {
  const safeW = Math.max(320, width);
  const safeH = Math.max(240, height);
  const s = Math.min(safeW / 1180, safeH / 820);
  const originX = (safeW - 1180 * s) / 2;
  const originY = (safeH - 820 * s) / 2;
  const pageWidth = 460 * s;
  const pageHeight = 650 * s;
  const minTop = topInset > 0 ? topInset + 44 : 0;
  const top = Math.max(originY + 38 * s, minTop);
  const leftX = originX + 130 * s;
  const rightX = originX + 590 * s;
  const spineX = originX + 550 * s;
  const spineWidth = 80 * s;
  const barX = originX + 290 * s;
  const barTop = Math.min(safeH - 58 * s, Math.max(originY + 738 * s, top + pageHeight + 18 * s));
  const barWidth = 600 * s;
  const barHeight = 50 * s;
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
    dotCenterX: (pageNum: number, pageCount: number) => {
      if (pageCount <= 1) return barWidth / 2;
      return 30 * s + (Math.max(1, Math.min(pageCount, pageNum)) - 1) * ((540 * s) / (pageCount - 1));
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
