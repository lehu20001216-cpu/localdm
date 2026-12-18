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

export const BOOK_STAGE_UNSEAL_HEIGHT = 40;
export const BOOK_STAGE_UNSEAL_EXTRA_GAP = 48;
export const BOOK_STAGE_UNSEAL_MIN_BAND = 56;

export interface BookStageOptions {
  /** 是否在书页底部与页点条之间展示角色本阶段一键拆封栏 */
  hasStageUnsealBar?: boolean;
  /** 额外增加的书页底部到页点条之间的安全间距（像素） */
  extraBarGap?: number;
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
  barGap: number;
  /** 阶段一键拆封栏在舞台中的顶部 Y 坐标（位于书页底部与页点条之间的预留带内） */
  stageUnsealTop: number;
  /** 阶段一键拆封栏的预留容器高度 */
  stageUnsealHeight: number;
  /** 拖拽页码浮标 #tip 相对 barTop 的纵向偏移（有阶段拆封栏时上移到拆封栏上方） */
  tipTopOffset: number;
  dotCenterX: (pageNum: number, pageCount: number, minPage?: number) => number;
}

/**
 * 严格按 t3xs1 1180x820 基准几何比例缩放，并在顶部按钮条与底部安全区之间约束：
 * PW=460, PH=640, TOP=64, LX=130, RX=590, SPINE=550/80, BAR=290/742/600x48。
 */
export function computeBookStage(
  width: number,
  height: number,
  topInset = 0,
  bottomInset = 0,
  leftInset = 0,
  rightInset = 0,
  options?: BookStageOptions,
): BookStageMetrics {
  const safeW = Math.max(320, width - leftInset - rightInset);
  const safeH = Math.max(240, height);
  const closeTop = Math.max(36, topInset > 0 ? topInset : 36);
  const minTop = closeTop + 40 + 12;
  const minBottom = Math.max(12, bottomInset);
  const availH = Math.max(160, safeH - minTop - minBottom);
  const hasStageUnsealBar = Boolean(options?.hasStageUnsealBar);
  const extraBarGap =
    typeof options?.extraBarGap === 'number' && Number.isFinite(options.extraBarGap)
      ? Math.max(0, options.extraBarGap)
      : 0;
  // 基准纵向堆叠：pageHeight(640) + barGap(22 或 22+48) + barHeight(48)；横向双页宽 920
  const scaledGapBase = 22 + (hasStageUnsealBar ? BOOK_STAGE_UNSEAL_EXTRA_GAP : 0);
  const minUnsealBand = hasStageUnsealBar ? BOOK_STAGE_UNSEAL_MIN_BAND : 0;
  const scaledStackBase = 640 + scaledGapBase + 48;
  const fixedBandAvail = Math.max(120, availH - minUnsealBand - extraBarGap);
  const scaleByAvailH =
    hasStageUnsealBar || extraBarGap > 0
      ? Math.min(Math.max(120, availH - extraBarGap) / scaledStackBase, fixedBandAvail / (640 + 48))
      : availH / 710;
  const s = Math.max(
    0.25,
    Math.min(safeW / 1180, safeH / 820, scaleByAvailH, Math.max(280, safeW - 40) / 920),
  );
  const originX = leftInset + (safeW - 1180 * s) / 2;
  const originY = (safeH - 820 * s) / 2;
  const pageWidth = 460 * s;
  const pageHeight = 640 * s;
  const barWidth = 600 * s;
  const barHeight = 48 * s;
  const barGap = Math.max(minUnsealBand, scaledGapBase * s) + extraBarGap;
  const stackHeight = pageHeight + barGap + barHeight;
  const centeredTop = minTop + Math.max(0, (availH - stackHeight) / 2);
  const preferredTop = Math.max(originY + 64 * s, minTop);
  const maxAllowedTop = Math.max(minTop, safeH - minBottom - stackHeight);
  const top = Math.min(maxAllowedTop, Math.max(minTop, Math.min(preferredTop, centeredTop)));
  const leftX = originX + 130 * s;
  const rightX = originX + 590 * s;
  const spineX = originX + 550 * s;
  const spineWidth = 80 * s;
  const barX = originX + 290 * s;
  const barTop = top + pageHeight + barGap;
  const stageUnsealHeight = BOOK_STAGE_UNSEAL_HEIGHT;
  const stageUnsealTop = top + pageHeight + Math.max(0, (barGap - stageUnsealHeight) / 2);
  const tipHeight = Math.max(28, Math.ceil(34 * s));
  const tipTopOffset = hasStageUnsealBar
    ? (stageUnsealTop - barTop) - tipHeight - 8
    : -58 * s;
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
    barGap,
    stageUnsealTop,
    stageUnsealHeight,
    tipTopOffset,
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
