import { estimateReaderCacheSeconds, formatCoarseEta, readerCacheProgress } from '../src/data/readerCacheProgress';

test('按资源类别统计已下载项', () => {
  const paths = ['/tablet/role/1', '/tablet/role/2', '/tablet/handbook/1', '/tablet/truth/1', '/tablet/cards/a/front'];
  expect(readerCacheProgress(paths, new Set([paths[0]!, paths[3]!]))).toEqual({
    role: { ready: 1, total: 2 }, handbook: { ready: 0, total: 1 },
    truth: { ready: 1, total: 1 }, cards: { ready: 0, total: 1 },
  });
});

test('根据已下载字节或平均大小估计剩余时间与粗档文案', () => {
  expect(estimateReaderCacheSeconds(4000, 2000, 0, 2, 5)).toBe(6);
  expect(estimateReaderCacheSeconds(4000, 2000, 5000, 2, 5)).toBe(6);
  expect(estimateReaderCacheSeconds(0, 0, 0, 0, 5)).toBeNull();
  expect(estimateReaderCacheSeconds(4000, 2000, 0, 2, 2)).toBeNull();
  expect(formatCoarseEta(null)).toBeNull();
  expect(formatCoarseEta(12)).toBe('还要不到 1 分钟');
  expect(formatCoarseEta(180)).toBe('还要几分钟');
  expect(formatCoarseEta(700)).toBe('还要十几分钟');
});
