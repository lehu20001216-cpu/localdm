import { computeFittedPageDimensions, computeReaderStageLayout } from '../src/utils/readerLayout';

describe('流程手册（Handbook / Manual）真实宽高比贴合回归测试', () => {
  test('纯布局函数 computeFittedPageDimensions / computeReaderStageLayout 严格贴合各类真实手册图片宽高比且不越界', () => {
    const aspects = [
      { label: '窄竖版 3:5', ratio: 0.6 },
      { label: '标准竖版 3:4', ratio: 0.75 },
      { label: '正方形 1:1', ratio: 1.0 },
      { label: '横版 4:3', ratio: 4 / 3 },
      { label: '宽屏 16:9', ratio: 16 / 9 },
      { label: '超宽 21:9', ratio: 21 / 9 },
    ];
    const viewports = [
      { width: 1194, height: 834, dt: 12, db: 12, dl: 0, dr: 0 },
      { width: 834, height: 1194, dt: 12, db: 12, dl: 0, dr: 0 },
    ];

    for (const vp of viewports) {
      for (const { ratio } of aspects) {
        const layout = computeReaderStageLayout({
          ...vp,
          layout: 'one',
          pageAspectRatio: ratio,
        });
        expect(layout.pageWidth).toBeLessThanOrEqual(layout.availableWidth);
        expect(layout.pageHeight).toBeLessThanOrEqual(layout.availableHeight);
        expect(layout.pageTop).toBeGreaterThanOrEqual(layout.stageTop);
        expect(layout.pageTop + layout.pageHeight).toBeLessThanOrEqual(vp.height - layout.stageBottomReserve);
        const actualRatio = layout.pageWidth / layout.pageHeight;
        expect(Math.abs(actualRatio - ratio) / ratio).toBeLessThan(0.02);

        const direct = computeFittedPageDimensions(layout.availableWidth, layout.availableHeight, ratio);
        expect(direct.width).toBe(layout.pageWidth);
        expect(direct.height).toBe(layout.pageHeight);
      }
    }
  });
});
