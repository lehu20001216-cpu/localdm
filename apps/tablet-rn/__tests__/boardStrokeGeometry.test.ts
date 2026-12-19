import {
  attachComputedWidthsToPoints,
  buildVariableWidthOutline,
  computePointWidths,
  computePolygonBounds,
  elementIntersectsPolygon,
  normalizePressure,
  outlineToSvgPath,
  pointInPolygon,
  selectInPolygon,
  simplifyPolygon,
  smoothStrokeSamples,
  strokeIntersectsPolygon,
} from '../src/components/boardStrokeGeometry';
import type { SharedBoardElement, SharedBoardStroke } from '../src/data/sharedBoardStore';

describe('boardStrokeGeometry — 笔迹平滑与压感/速度线宽', () => {
  test('normalizePressure 过滤非法或零压力值', () => {
    expect(normalizePressure(undefined)).toBeUndefined();
    expect(normalizePressure(0)).toBeUndefined();
    expect(normalizePressure(-0.2)).toBeUndefined();
    expect(normalizePressure(Number.NaN)).toBeUndefined();
    expect(normalizePressure(0.01)).toBe(0.05);
    expect(normalizePressure(0.65)).toBeCloseTo(0.65);
    expect(normalizePressure(1.8)).toBe(1);
  });

  test('有显式 width 的笔迹（如来自 iPad 同步）保持原始宽度不覆写', () => {
    const widths = computePointWidths(
      [
        { x: 0, y: 0, width: 2.0 },
        { x: 10, y: 0, width: 5.5 },
        { x: 20, y: 0, width: 3.2 },
      ],
      3.2,
    );
    expect(widths).toEqual([2.0, 5.5, 3.2]);
  });

  test('有触控笔压力时按压力变化输出线宽（轻压细、重压粗）', () => {
    const pts = [
      { x: 0, y: 0, timeOffset: 0 },
      { x: 10, y: 0, timeOffset: 0.016 },
      { x: 20, y: 0, timeOffset: 0.032 },
      { x: 30, y: 0, timeOffset: 0.048 },
    ];
    const widths = computePointWidths(pts, 4, { pressures: [0.1, 0.2, 0.9, 1.0] });
    expect(widths).toHaveLength(4);
    expect(widths[3]!).toBeGreaterThan(widths[0]!);
    expect(widths[2]!).toBeGreaterThan(widths[1]!);
  });

  test('无压力时按书写速度模拟粗细：慢写比快写更粗', () => {
    const slowPts = [
      { x: 0, y: 0, timeOffset: 0 },
      { x: 2, y: 0, timeOffset: 0.04 },
      { x: 4, y: 0, timeOffset: 0.08 },
      { x: 6, y: 0, timeOffset: 0.12 },
      { x: 8, y: 0, timeOffset: 0.16 },
    ];
    const fastPts = [
      { x: 0, y: 0, timeOffset: 0 },
      { x: 40, y: 0, timeOffset: 0.016 },
      { x: 80, y: 0, timeOffset: 0.032 },
      { x: 120, y: 0, timeOffset: 0.048 },
      { x: 160, y: 0, timeOffset: 0.064 },
    ];
    const slowWidths = computePointWidths(slowPts, 3.2);
    const fastWidths = computePointWidths(fastPts, 3.2);
    const slowMid = slowWidths[2]!;
    const fastMid = fastWidths[2]!;
    expect(slowMid).toBeGreaterThan(fastMid * 1.6);
  });

  test('attachComputedWidthsToPoints 保留原始坐标与时间戳并写回 width', () => {
    const committed = attachComputedWidthsToPoints(
      [
        { x: 12, y: 24, timeOffset: 0 },
        { x: 18, y: 30, timeOffset: 0.02 },
        { x: 26, y: 36, timeOffset: 0.04 },
      ],
      3.2,
    );
    expect(committed).toHaveLength(3);
    expect(committed[0]).toMatchObject({ x: 12, y: 24, timeOffset: 0 });
    expect(typeof committed[0]!.width).toBe('number');
    expect(committed[0]!.width!).toBeGreaterThan(0);
  });

  test('Catmull-Rom 平滑与闭合变宽轮廓生成稳定可用', () => {
    expect(buildVariableWidthOutline([], 3.2)).toEqual([]);

    const dotOutline = buildVariableWidthOutline([{ x: 50, y: 60 }], 4);
    expect(dotOutline.length).toBeGreaterThanOrEqual(8);

    const curve = [
      { x: 0, y: 0, timeOffset: 0 },
      { x: 20, y: 12, timeOffset: 0.02 },
      { x: 45, y: 4, timeOffset: 0.04 },
      { x: 75, y: 28, timeOffset: 0.06 },
    ];
    const smoothed = smoothStrokeSamples(
      curve.map((p) => ({ x: p.x, y: p.y, width: 3.5 })),
      4,
    );
    expect(smoothed.length).toBeGreaterThan(curve.length);

    const outline = buildVariableWidthOutline(curve, 3.2);
    expect(outline.length).toBeGreaterThan(16);
    const svgPath = outlineToSvgPath(outline);
    expect(svgPath.startsWith('M ')).toBe(true);
    expect(svgPath.endsWith('Z')).toBe(true);
  });
});

describe('boardStrokeGeometry — 自由套索多边形命中判定', () => {
  const lShape = [
    { x: 0, y: 0 },
    { x: 200, y: 0 },
    { x: 200, y: 80 },
    { x: 80, y: 80 },
    { x: 80, y: 200 },
    { x: 0, y: 200 },
  ];

  test('pointInPolygon 正确区分凹多边形内外', () => {
    expect(pointInPolygon(40, 40, lShape)).toBe(true);
    expect(pointInPolygon(160, 40, lShape)).toBe(true);
    expect(pointInPolygon(40, 160, lShape)).toBe(true);
    // 凹口外部（在包围盒内但不在 L 形内）
    expect(pointInPolygon(150, 150, lShape)).toBe(false);
    expect(pointInPolygon(-10, 40, lShape)).toBe(false);
  });

  test('computePolygonBounds 与 simplifyPolygon 行为正确', () => {
    expect(computePolygonBounds([])).toBeNull();
    expect(computePolygonBounds(lShape)).toEqual({ x: 0, y: 0, width: 200, height: 200 });
    const dense = [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
    ];
    expect(simplifyPolygon(dense, 4)).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
    ]);
  });

  test('elementIntersectsPolygon 与 strokeIntersectsPolygon 精准命中 L 形区域', () => {
    expect(elementIntersectsPolygon({ x: 10, y: 10, width: 40, height: 40 }, lShape)).toBe(true);
    expect(elementIntersectsPolygon({ x: 120, y: 120, width: 60, height: 60 }, lShape)).toBe(false);
    expect(strokeIntersectsPolygon({ points: [{ x: 30, y: 150 }, { x: 40, y: 160 }] }, lShape)).toBe(true);
    expect(strokeIntersectsPolygon({ points: [{ x: 130, y: 130 }, { x: 180, y: 180 }] }, lShape)).toBe(false);
    // 跨越 L 形边界的笔迹仍应被选中
    expect(strokeIntersectsPolygon({ points: [{ x: -20, y: 20 }, { x: 250, y: 20 }] }, lShape)).toBe(true);
  });

  test('selectInPolygon 选中多边形内元素与非绑定笔迹，避免凹口误选', () => {
    const elements: SharedBoardElement[] = [
      {
        id: 'el-in',
        kind: 'text',
        authorRoleId: 'r1',
        x: 10,
        y: 10,
        width: 50,
        height: 50,
        text: 'inside',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'el-notch',
        kind: 'text',
        authorRoleId: 'r1',
        x: 120,
        y: 120,
        width: 50,
        height: 50,
        text: 'outside notch',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const strokes: SharedBoardStroke[] = [
      {
        id: 's-in',
        authorRoleId: 'r2',
        color: '#fff',
        width: 3,
        points: [{ x: 20, y: 140 }, { x: 30, y: 150 }],
      },
      {
        id: 's-notch',
        authorRoleId: 'r1',
        color: '#fff',
        width: 3,
        points: [{ x: 140, y: 140 }, { x: 170, y: 170 }],
      },
      {
        id: 's-bound',
        authorRoleId: 'r1',
        boundElementId: 'el-in',
        color: '#fff',
        width: 3,
        points: [{ x: 20, y: 20 }, { x: 30, y: 30 }],
      },
    ];
    const sel = selectInPolygon(elements, strokes, lShape);
    expect(sel.elementIds).toEqual(['el-in']);
    expect(sel.strokeIds).toEqual(['s-in']);
    expect(sel.ownStrokeIds).toEqual(['s-in']);
    expect(sel.rect).toEqual({ x: 0, y: 0, width: 200, height: 200 });
  });
});
