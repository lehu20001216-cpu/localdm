import { bookLayers, bookPair, limitBookPage, pageAtPosition } from '../src/data/bookLayout';

test('第一页单独在右侧，后续按双页配对', () => {
  expect(bookPair(1, 6)).toEqual({ left: null, right: 1 });
  expect(bookPair(2, 6)).toEqual({ left: 2, right: 3 });
  expect(bookPair(6, 6)).toEqual({ left: 6, right: null });
});
test('书口层数限制在十层', () => {
  expect(bookLayers(12, 30)).toEqual({ left: 10, right: 10 });
  expect(bookLayers(1, 3)).toEqual({ left: 0, right: 2 });
});
test('拖动映射页码并截断未拆页', () => {
  expect(pageAtPosition(50, 100, 5)).toBe(3);
  expect(pageAtPosition(200, 100, 5)).toBe(5);
  expect(limitBookPage(5, 3, true)).toBe(3);
  expect(limitBookPage(5, 3, false)).toBe(5);
});
