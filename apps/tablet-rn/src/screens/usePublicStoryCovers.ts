import { useMemo } from 'react';
import { type ImageSource } from 'expo-image';
import type { TabletApi } from '../data/api';
import { publicCoverHash, publicCoverRoute } from '../data/publicStoryCover';

type CoverRequest = Readonly<{ route: string | null | undefined; packageId?: string }>;

// Module-level cache isolated per TabletApi host instance so covers are reused across screens
// without leaking images between hosts or re-creating source objects on remount.
const coverSourceCache = new WeakMap<TabletApi, Map<string, ImageSource>>();

function hostCache(api: TabletApi): Map<string, ImageSource> {
  let cache = coverSourceCache.get(api);
  if (!cache) {
    cache = new Map();
    coverSourceCache.set(api, cache);
  }
  return cache;
}

/** Resolve immutable public cover URLs for expo-image with module-level cross-screen reuse. */
export function usePublicStoryCovers(
  api: TabletApi | null, generation: number, scope: string, requests: readonly CoverRequest[],
): ReadonlyMap<string, ImageSource> {
  const requestKey = JSON.stringify(requests.flatMap(({ route, packageId }) => {
    const path = publicCoverRoute(route, generation, packageId);
    return path ? [{ path, packageId }] : [];
  }));
  return useMemo(() => {
    void scope;
    if (!api || requestKey === '[]') return new Map<string, ImageSource>();
    const cache = hostCache(api);
    const planned = JSON.parse(requestKey) as { path: string; packageId?: string }[];
    const result = new Map<string, ImageSource>();
    for (const { path, packageId } of planned) {
      const hash = publicCoverHash(path);
      const cacheKey = `${generation}:${hash ?? path}`;
      let source = cache.get(cacheKey);
      if (!source) {
        const resolved = api.publicStoryCoverSource(path, generation, packageId);
        if (!resolved) continue;
        source = resolved;
        cache.set(cacheKey, source);
      }
      result.set(path, source);
    }
    return result;
  }, [api, generation, scope, requestKey]);
}

export function clearPublicStoryCoverCacheForTest(api: TabletApi): void {
  coverSourceCache.delete(api);
}
