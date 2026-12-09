import {
  computeContainedPageRect,
  computeCoveredPageRect,
  DEFAULT_PAGE_ASPECT,
  normalizedPagePointToScreenPoint,
  screenPointToNormalizedPagePoint,
} from '../src/data/inkGeometry';

describe('inkGeometry 跨模式对齐与全屏缩放逆变换精度', () => {
  test('computeContainedPageRect 在横屏与竖屏留白场景下保持等比居中', () => {
    // 横屏容器 1085x722，纸张 400:560 (0.714...) -> 上下贴边、左右留白
    const landscape = computeContainedPageRect(1085, 722, DEFAULT_PAGE_ASPECT);
    expect(landscape.height).toBeCloseTo(722, 6);
    expect(landscape.width / landscape.height).toBeCloseTo(DEFAULT_PAGE_ASPECT, 6);
    expect(landscape.x).toBeCloseTo((1085 - landscape.width) / 2, 6);
    expect(landscape.y).toBe(0);

    // 竖屏窄容器 500x900，纸张 0.714 -> 左右贴边、上下留白
    const portrait = computeContainedPageRect(500, 900, DEFAULT_PAGE_ASPECT);
    expect(portrait.width).toBeCloseTo(500, 6);
    expect(portrait.width / portrait.height).toBeCloseTo(DEFAULT_PAGE_ASPECT, 6);
    expect(portrait.x).toBe(0);
    expect(portrait.y).toBeCloseTo((900 - portrait.height) / 2, 6);
  });

  test('computeCoveredPageRect 在铺满容器时保持宽高比并居中溢出', () => {
    const covered = computeCoveredPageRect(460, 640, 0.68);
    expect(covered.width / covered.height).toBeCloseTo(0.68, 6);
    expect(covered.width).toBeGreaterThanOrEqual(460 - 1e-6);
    expect(covered.height).toBeGreaterThanOrEqual(640 - 1e-6);
    expect(covered.x).toBeCloseTo((460 - covered.width) / 2, 6);
    expect(covered.y).toBeCloseTo((640 - covered.height) / 2, 6);
  });

  test('1.0x / 2.3x / 4.0x 与正负平移及横竖屏下，逆变换再正向渲染误差 < 1e-4', () => {
    const viewports = [
      { rootWidth: 1180, rootHeight: 820, stageWidth: 1086, stageHeight: 722, pageAspect: DEFAULT_PAGE_ASPECT },
      { rootWidth: 740, rootHeight: 820, stageWidth: 681, stageHeight: 722, pageAspect: 0.68 },
      { rootWidth: 768, rootHeight: 1024, stageWidth: 707, stageHeight: 901, pageAspect: 0.72 },
    ];
    const transforms = [
      { scale: 1.0, tx: 0, ty: 0 },
      { scale: 2.3, tx: 145, ty: -92 },
      { scale: 2.3, tx: -180, ty: 120 },
      { scale: 4.0, tx: 320, ty: 260 },
      { scale: 4.0, tx: -340, ty: -280 },
    ];
    const sampleNorms = [
      { x: 0.05, y: 0.08 },
      { x: 0.25, y: 0.42 },
      { x: 0.5, y: 0.5 },
      { x: 0.78, y: 0.67 },
      { x: 0.94, y: 0.91 },
    ];

    for (const vp of viewports) {
      for (const tf of transforms) {
        for (const targetNorm of sampleNorms) {
          const screenPt = normalizedPagePointToScreenPoint(targetNorm, {
            ...vp,
            ...tf,
          });
          const recovered = screenPointToNormalizedPagePoint({
            touchX: screenPt.x,
            touchY: screenPt.y,
            ...vp,
            ...tf,
            clamp: false,
          });
          expect(Math.abs(recovered.x - targetNorm.x)).toBeLessThan(1e-4);
          expect(Math.abs(recovered.y - targetNorm.y)).toBeLessThan(1e-4);

          const reprojected = normalizedPagePointToScreenPoint(recovered, {
            ...vp,
            ...tf,
          });
          expect(Math.abs(reprojected.x - screenPt.x)).toBeLessThan(1e-4);
          expect(Math.abs(reprojected.y - screenPt.y)).toBeLessThan(1e-4);
        }
      }
    }
  });

  test('落笔超出纸面留白区域时安全钳制在 [0, 1]', () => {
    const clamped = screenPointToNormalizedPagePoint({
      touchX: 4,
      touchY: 810,
      rootWidth: 1180,
      rootHeight: 820,
      stageWidth: 1086,
      stageHeight: 722,
      scale: 1.0,
      tx: 0,
      ty: 0,
      pageAspect: DEFAULT_PAGE_ASPECT,
    });
    expect(clamped.x).toBe(0);
    expect(clamped.y).toBe(1);
  });
});
