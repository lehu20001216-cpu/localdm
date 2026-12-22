import { computeJumpAutoScrollY, computeJumpGridLayout } from '../src/utils/readerLayout';

describe('ReaderScreen 底部页码跳页', () => {
  test('computeJumpGridLayout 在横竖屏均给出明确尺寸与自动定位偏移', () => {
    const land = computeJumpGridLayout({ winWidth: 1180, winHeight: 820, totalItems: 18 });
    expect(land.cols).toBe(6);
    expect(land.cellWidth).toBeGreaterThan(90);
    expect(land.cellHeight).toBeGreaterThan(120);
    expect(land.scrollHeight).toBeGreaterThan(220);

    const port = computeJumpGridLayout({ winWidth: 768, winHeight: 1024, totalItems: 18 });
    expect(port.cols).toBe(4);
    expect(port.cellWidth).toBeGreaterThan(100);
    expect(port.cellHeight).toBeGreaterThan(140);
    expect(port.scrollHeight).toBeGreaterThan(260);
    expect(computeJumpAutoScrollY(port, 16)).toBeGreaterThan(0);
  });
});
