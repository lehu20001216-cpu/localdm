import { describeLinkFailure, TabletApi } from '../src/data/api';
import { AppState } from '../src/data/appState';
import { isCardFaceVisible } from '../src/data/pageImages';
import { OfflineReaderCache, ReaderCacheScope, readerEntryKey, type ReaderCacheStorage } from '../src/data/offlineReaderCache';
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

test('下载写盘后不再整块回读，避免拖垮心跳', async () => {
  let readCalls = 0;
  let writeCalls = 0;
  const store: ReaderCacheStorage = {
    async read(key) {
      if (key === imageKey) readCalls += 1;
      return null;
    },
    async write(key) {
      if (key === imageKey) writeCalls += 1;
    },
    async remove() {},
    async clearAll() {},
    fileUrl() {
      return null;
    },
  };
  const cache = new OfflineReaderCache({ storage: store });
  const scope = new ReaderCacheScope({
    server: 'http://127.0.0.1:5000',
    device: 'dev1',
    pkg: 'pkg1',
    session: 'sess1',
    role: 'role1',
    generation: 1,
  });
  const imageKey = await readerEntryKey('/tablet/cards/c1/front', scope.identity);
  await cache.activate(scope, new Set(['/tablet/cards/c1/front']));
  await cache.prepare(async () => new Uint8Array([1, 2, 3, 4]));
  expect(writeCalls).toBe(1);
  expect(readCalls).toBe(1); // 仅激活时检查本地缓存读 1 次，写盘后不再重复回读
  expect(cache.has('/tablet/cards/c1/front')).toBe(true);
});

test('imageBytes 遇到非 200 状态码抛出明确原因，describeLinkFailure 返回可读断因', async () => {
  const api = new TabletApi(
    'http://127.0.0.1:5000',
    'dev1',
    async () => ({
      status: 404,
      headers: { get: () => 'text/plain' },
      arrayBuffer: async () => new ArrayBuffer(0),
      text: async () => 'not found',
    }),
    'sec1',
  );
  await expect(api.imageBytes('/tablet/cards/missing/front')).rejects.toThrow('HTTP 404');
  expect(describeLinkFailure('timeout', new Error('request timed out'))).toContain('连接电脑超时');
  expect(describeLinkFailure('refused', new Error('ECONNREFUSED'))).toContain('电脑端服务未开启或拒绝连接');
  expect(describeLinkFailure('unreachable', new Error('ENETUNREACH'))).toContain('同一 Wi-Fi');
});

test('单张资源下载失败不中断后续资源，仍继续存完其余项', async () => {
  const written: string[] = [];
  const store: ReaderCacheStorage = {
    async read() {
      return null;
    },
    async write(key) {
      written.push(key);
    },
    async remove() {},
    async clearAll() {},
    fileUrl() {
      return null;
    },
  };
  const cache = new OfflineReaderCache({ storage: store });
  const scope = new ReaderCacheScope({
    server: 'http://127.0.0.1:5000',
    device: 'dev1',
    pkg: 'pkg1',
    session: 'sess1',
    role: 'role1',
    generation: 1,
  });
  await cache.activate(scope, new Set(['/tablet/cards/bad/front', '/tablet/cards/good/front']));
  await cache.prepare(async (path) => {
    if (path.includes('/bad/')) {
      throw new Error('HTTP 404');
    }
    return new Uint8Array([9, 8, 7]);
  });
  const good = await readerEntryKey('/tablet/cards/good/front', scope.identity);
  const bad = await readerEntryKey('/tablet/cards/bad/front', scope.identity);
  expect(written.filter(key => key === good || key === bad)).toEqual([good]);
  expect(cache.has('/tablet/cards/good/front')).toBe(true);
  expect(cache.lastError).toContain('HTTP 404');
});

test('单面线索卡调用 recordCardView({ showBack: true }) 可正常翻面与合回', async () => {
  const state = new AppState();
  state.catalog = {
    ...state.catalog,
    cards: [
      {
        cardId: 'single-1',
        displayName: '单面线索',
        groupName: '地点',
        sourceOrder: 1,
        isAvailable: true,
        hasBack: false,
      },
    ],
  };
  expect(state.cardView('single-1').showBack).toBe(false);
  await state.recordCardView('single-1', { showBack: true });
  expect(state.cardView('single-1').showBack).toBe(true);
  await state.recordCardView('single-1', { showBack: false });
  expect(state.cardView('single-1').showBack).toBe(false);
  state.dispose();
});

test('isCardFaceVisible 统一守卫单面卡未翻面遮罩', () => {
  expect(isCardFaceVisible({ hasBack: false }, false)).toBe(false);
  expect(isCardFaceVisible({ hasBack: false }, true)).toBe(true);
  expect(isCardFaceVisible({ hasBack: true }, false)).toBe(true);
  expect(isCardFaceVisible({ hasBack: true }, true)).toBe(true);
});
