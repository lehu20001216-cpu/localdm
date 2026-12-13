import {
  bookLayers,
  bookLayersWithCover,
  bookPair,
  bookPairWithCover,
  limitBookPage,
  limitBookPageWithCover,
  pageAtPosition,
  stepBookSpreadWithCover,
} from '../src/data/bookLayout';

test('第一页单独在右侧，后续按双页配对', () => {
  expect(bookPair(1, 6)).toEqual({ left: null, right: 1 });
  expect(bookPair(2, 6)).toEqual({ left: 2, right: 3 });
  expect(bookPair(6, 6)).toEqual({ left: 6, right: null });
  expect(bookPairWithCover(0, 6, true)).toEqual({ left: null, right: 0 });
  expect(bookPairWithCover(1, 6, true)).toEqual({ left: null, right: 1 });
});
test('书口层数限制在十层', () => {
  expect(bookLayers(12, 30)).toEqual({ left: 10, right: 10 });
  expect(bookLayers(1, 3)).toEqual({ left: 0, right: 2 });
  expect(bookLayersWithCover(0, 3, true)).toEqual({ left: 0, right: 3 });
});
test('拖动映射页码并截断未拆页', () => {
  expect(pageAtPosition(50, 100, 5)).toBe(3);
  expect(pageAtPosition(200, 100, 5)).toBe(5);
  expect(pageAtPosition(0, 100, 5, 0)).toBe(0);
  expect(limitBookPage(5, 3, true)).toBe(3);
  expect(limitBookPage(5, 3, false)).toBe(5);
  expect(limitBookPageWithCover(0, 0, true, true)).toBe(0);
  expect(limitBookPageWithCover(3, 1, true, true)).toBe(1);
});
test('书本封面与正文翻跨步进一致', () => {
  expect(stepBookSpreadWithCover(0, true, 6, true)).toBe(1);
  expect(stepBookSpreadWithCover(1, false, 6, true)).toBe(0);
  expect(stepBookSpreadWithCover(1, true, 6, true)).toBe(2);
  expect(stepBookSpreadWithCover(2, false, 6, true)).toBe(1);
  expect(stepBookSpreadWithCover(1, false, 6, false)).toBe(1);
});
