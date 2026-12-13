import { readerDrag } from '../src/utils/readerDrag';
import { computeJumpGridLayout } from '../src/utils/readerLayout';

test('a zoomed page pans to its edge before the remaining horizontal drag turns one page', () => {
  const drag = (dx: number, dy = 0) => readerDrag(0, 0, dx, dy, 2, 600, 800, 900, 1100);
  expect(drag(-135)).toEqual({ tx: -135, ty: 0, direction: 0 });
  expect(drag(-210)).toEqual({ tx: -150, ty: 0, direction: 0 });
  expect(drag(-211)).toEqual({ tx: -150, ty: 0, direction: 1 });
  expect(drag(211)).toEqual({ tx: 150, ty: 0, direction: -1 });
  expect(drag(230, 380)).toEqual({ tx: 150, ty: 250, direction: 0 });
});

test('screen rotation clamps stale offsets and does not accidentally turn a page', () => {
  const result = readerDrag(400, 900, 1, 0, 1.1, 600, 800, 1200, 820);
  expect(result.tx).toBe(0);
  expect(result.ty).toBeCloseTo(30);
  expect(result.direction).toBe(0);
});

test('a 13-inch iPad portrait and a narrow landscape viewport select different layouts', () => {
  const layout = (winWidth: number, winHeight: number) => computeJumpGridLayout({ winWidth, winHeight, totalItems: 40 });
  expect(layout(1032, 1376).cols).toBe(4);
  expect(layout(820, 650).cols).toBe(6);
});
