export const READER_CACHE_CATEGORIES = [
  ['/tablet/role/', 'role'],
  ['/tablet/handbook/', 'handbook'],
  ['/tablet/truth/', 'truth'],
  ['/tablet/cards/', 'cards'],
] as const;

export type ReaderCacheCategory = 'role' | 'handbook' | 'truth' | 'cards';
export type ReaderCacheProgress = Record<ReaderCacheCategory, { ready: number; total: number }>;

export function readerCacheProgress(paths: Iterable<string>, readyPaths: ReadonlySet<string>): ReaderCacheProgress {
  const result: ReaderCacheProgress = {
    role: { ready: 0, total: 0 }, handbook: { ready: 0, total: 0 },
    truth: { ready: 0, total: 0 }, cards: { ready: 0, total: 0 },
  };
  for (const path of paths) {
    const category = READER_CACHE_CATEGORIES.find(([prefix]) => path.startsWith(prefix))?.[1];
    if (!category) continue;
    result[category].total++;
    if (readyPaths.has(path)) result[category].ready++;
  }
  return result;
}

export function estimateReaderCacheSeconds(elapsedMs: number, downloadedBytes: number, totalBytes: number, ready: number, total: number): number | null {
  if (downloadedBytes <= 0 || ready <= 0 || total <= ready) return null;
  if (totalBytes > downloadedBytes && elapsedMs > 0) {
    return Math.ceil((elapsedMs / downloadedBytes) * (totalBytes - downloadedBytes) / 1000);
  }
  const averageBytes = downloadedBytes / ready;
  return Math.ceil((elapsedMs / downloadedBytes) * (averageBytes * (total - ready)) / 1000);
}

export function formatCoarseEta(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) return '还要不到 1 分钟';
  if (seconds < 600) return '还要几分钟';
  return '还要十几分钟';
}
