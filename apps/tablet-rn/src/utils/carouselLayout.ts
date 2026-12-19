export interface CarouselLayoutInput {
  /** 中间主卡片（或主书页）的渲染宽度 */
  centerW: number;
  /** 相邻一侧（|offset| === 1）卡片的缩放比例（0..1） */
  sideScale?: number;
  /** 每再向外一档额外缩小的比例 */
  scaleStep?: number;
  /** 缩放下限 */
  minScale?: number;
  /** 相邻两张卡片边缘之间的最小安全空隙（像素） */
  minGap?: number;
  /** 两侧最多可见的卡片档数 */
  maxVisibleSide?: number;
  /** 是否暗色模式 */
  dark?: boolean;
}

export interface CarouselLayoutMetrics {
  centerW: number;
  sideScale: number;
  scaleStep: number;
  minScale: number;
  minGap: number;
  maxVisibleSide: number;
  dark: boolean;
  /** 从中间（0）到相邻侧卡（±1）的中心距 */
  stepX: number;
}

/**
 * 统一的「中间主项 + 两侧缩小变暗露出」轮播几何计算。
 * 约束：假定所有槽位均以中心点（50% 50%）为缩放原点，
 * 则任意相邻两项的边缘间距严格 >= minGap，数学上绝不重叠。
 */
export function computeCarouselMetrics({
  centerW,
  sideScale = 0.78,
  scaleStep = 0.08,
  minScale = 0.56,
  minGap,
  maxVisibleSide = 1,
  dark = true,
}: CarouselLayoutInput): CarouselLayoutMetrics {
  const safeW = Math.max(1, centerW);
  const clampedSide = Math.max(minScale, Math.min(0.95, sideScale));
  const resolvedGap =
    typeof minGap === 'number' && Number.isFinite(minGap)
      ? Math.max(12, minGap)
      : Math.max(18, Math.round(safeW * 0.06));
  const stepX = safeW * 0.5 + safeW * clampedSide * 0.5 + resolvedGap;
  return {
    centerW: safeW,
    sideScale: clampedSide,
    scaleStep: Math.max(0, scaleStep),
    minScale,
    minGap: resolvedGap,
    maxVisibleSide: Math.max(0, Math.floor(maxVisibleSide)),
    dark,
    stepX,
  };
}

/** 给定整数偏移量 offset（0 为居中），返回该卡片的缩放比例。 */
export function carouselScaleAt(offset: number, metrics: CarouselLayoutMetrics): number {
  const abs = Math.abs(offset);
  if (abs === 0) return 1;
  return Math.max(metrics.minScale, metrics.sideScale - metrics.scaleStep * (abs - 1));
}

/**
 * 给定整数偏移量 offset（0 为居中），返回相对舞台中心的 translateX。
 * 相邻档位之间按各自缩放后半宽之和 + minGap 累加，保证绝不重叠。
 */
export function carouselOffsetX(offset: number, metrics: CarouselLayoutMetrics): number {
  if (offset === 0) return 0;
  const sgn = Math.sign(offset);
  const abs = Math.abs(offset);
  const whole = Math.floor(abs);
  const frac = abs - whole;

  let dist = 0;
  for (let i = 1; i <= whole; i++) {
    const prevScale = carouselScaleAt(i - 1, metrics);
    const curScale = carouselScaleAt(i, metrics);
    dist += (metrics.centerW * (prevScale + curScale)) / 2 + metrics.minGap;
  }
  if (frac > 0) {
    const prevScale = carouselScaleAt(whole, metrics);
    const nextScale = carouselScaleAt(whole + 1, metrics);
    dist += frac * ((metrics.centerW * (prevScale + nextScale)) / 2 + metrics.minGap);
  }
  return sgn * dist;
}

/** 两侧卡片的暗化程度与整体透明度。 */
export function carouselOpacityAt(offset: number, metrics: CarouselLayoutMetrics): number {
  const abs = Math.abs(offset);
  if (abs === 0) return 1;
  if (abs > metrics.maxVisibleSide) return 0;
  return Math.max(0.32, 0.5 - (abs - 1) * 0.14);
}

/** 两侧卡片在网页端的 brightness 滤镜。 */
export function carouselWebFilterAt(offset: number, dark: boolean): string | null {
  const abs = Math.abs(offset);
  if (abs === 0) return null;
  if (dark) return abs === 1 ? 'brightness(0.55)' : 'brightness(0.42)';
  return abs === 1 ? 'saturate(0.75) brightness(0.92)' : 'saturate(0.6) brightness(0.84)';
}

/** 计算同一侧两个相邻档位卡片边缘之间的真实间距（用于单元测试防重叠断言）。 */
export function carouselEdgeGap(
  offsetA: number,
  offsetB: number,
  metrics: CarouselLayoutMetrics,
): number {
  const left = Math.min(offsetA, offsetB);
  const right = Math.max(offsetA, offsetB);
  const leftCenter = carouselOffsetX(left, metrics);
  const rightCenter = carouselOffsetX(right, metrics);
  const leftHalf = (metrics.centerW * carouselScaleAt(left, metrics)) / 2;
  const rightHalf = (metrics.centerW * carouselScaleAt(right, metrics)) / 2;
  return rightCenter - rightHalf - (leftCenter + leftHalf);
}
