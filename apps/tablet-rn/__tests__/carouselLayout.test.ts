import {
  carouselEdgeGap,
  carouselOffsetX,
  carouselOpacityAt,
  carouselScaleAt,
  carouselWebFilterAt,
  computeCarouselMetrics,
} from '../src/utils/carouselLayout';

describe('carouselLayout 共用轮播布局', () => {
  const cases = [
    { name: '阅读器竖屏', centerW: 520, sideScale: 0.82, minGap: 31 },
    { name: '阅读器横屏', centerW: 461, sideScale: 0.82, minGap: 28 },
    { name: '大厅竖屏', centerW: 400, sideScale: 0.78, minGap: 30 },
    { name: '大厅横屏', centerW: 286, sideScale: 0.78, minGap: 21 },
    { name: '窄分屏', centerW: 240, sideScale: 0.78, minGap: 18 },
  ];

  test.each(cases)('$name：相邻卡片边缘间距严格 >= minGap 且绝不重叠', ({ centerW, sideScale, minGap }) => {
    const m = computeCarouselMetrics({ centerW, sideScale, minGap, maxVisibleSide: 3, dark: true });

    expect(carouselEdgeGap(0, 1, m)).toBeCloseTo(minGap, 4);
    expect(carouselEdgeGap(-1, 0, m)).toBeCloseTo(minGap, 4);
    expect(carouselEdgeGap(1, 2, m)).toBeCloseTo(minGap, 4);
    expect(carouselEdgeGap(-2, -1, m)).toBeCloseTo(minGap, 4);
    expect(carouselEdgeGap(2, 3, m)).toBeCloseTo(minGap, 4);

    // 严格对称
    expect(carouselOffsetX(-1, m)).toBe(-carouselOffsetX(1, m));
    expect(carouselOffsetX(-2, m)).toBe(-carouselOffsetX(2, m));
  });

  test('两侧卡片严格缩小且变暗', () => {
    const darkMetrics = computeCarouselMetrics({ centerW: 400, sideScale: 0.78, maxVisibleSide: 2, dark: true });
    expect(carouselScaleAt(0, darkMetrics)).toBe(1);
    expect(carouselScaleAt(1, darkMetrics)).toBeLessThan(1);
    expect(carouselScaleAt(2, darkMetrics)).toBeLessThan(carouselScaleAt(1, darkMetrics));

    expect(carouselOpacityAt(0, darkMetrics)).toBe(1);
    expect(carouselOpacityAt(1, darkMetrics)).toBeLessThan(1);
    expect(carouselOpacityAt(2, darkMetrics)).toBeLessThan(carouselOpacityAt(1, darkMetrics));
    expect(carouselOpacityAt(3, darkMetrics)).toBe(0);

    expect(carouselWebFilterAt(0, true)).toBeNull();
    expect(carouselWebFilterAt(1, true)).toContain('brightness');
    expect(carouselWebFilterAt(1, false)).toContain('brightness');
  });

  test('改前旧参数在竖屏会重叠（回归基准）', () => {
    const pw = 520;
    const oldSideScale = 0.82;
    const oldPortraitCenterOffset = pw * 0.86;
    const oldGap = oldPortraitCenterOffset - (pw * 0.5 + pw * oldSideScale * 0.5);
    expect(oldGap).toBeLessThan(0);

    const fixed = computeCarouselMetrics({ centerW: pw, sideScale: oldSideScale, minGap: 24 });
    expect(carouselEdgeGap(0, 1, fixed)).toBeCloseTo(24, 4);
  });
});
