import { useCallback } from 'react'
import type { PcIntroSource, PcLibraryIntroReview, PcLibraryRow, WebView2Adapter } from './webview2-adapter'

const introReviewCache = new Map<string, PcLibraryIntroReview>()
const thumbnailUrlCache = new Map<string, string>()

function thumbCacheKey(packageKey: string, source: Pick<PcIntroSource, 'fileId' | 'pageNumber'>): string {
  return `${packageKey}::${source.fileId}::${source.pageNumber}`
}

export function getCachedIntroReview(packageKey: string): PcLibraryIntroReview | undefined {
  return introReviewCache.get(packageKey)
}

export function getIntroReviewSnapshot(): Record<string, PcLibraryIntroReview> {
  const snapshot: Record<string, PcLibraryIntroReview> = {}
  for (const [k, v] of introReviewCache.entries()) snapshot[k] = v
  return snapshot
}

export function setCachedIntroReview(packageKey: string, review: PcLibraryIntroReview): void {
  introReviewCache.set(packageKey, review)
  seedThumbnailUrlsFromReview(packageKey, review)
}

export function seedThumbnailUrlsFromReview(packageKey: string, review: PcLibraryIntroReview): void {
  const seed = (list?: readonly PcIntroSource[]) => {
    if (!list) return
    for (const s of list) {
      if (s.thumbnailUrl) thumbnailUrlCache.set(thumbCacheKey(packageKey, s), s.thumbnailUrl)
    }
  }
  seed(review.synopsisSources)
  seed(review.clueSources)
  for (const role of review.roles) seed(role.sources)
}

export function getCachedSourceThumbnailUrl(packageKey: string | undefined, source: PcIntroSource): string | undefined {
  if (source.thumbnailUrl) return source.thumbnailUrl
  if (!packageKey) return undefined
  return thumbnailUrlCache.get(thumbCacheKey(packageKey, source))
}

export function setCachedSourceThumbnailUrl(packageKey: string, source: PcIntroSource, url: string): void {
  if (!url) return
  thumbnailUrlCache.set(thumbCacheKey(packageKey, source), url)
}

/** 仅供单元测试在用例间重置模块级缓存。 */
export function clearSourceThumbnailCache(): void {
  introReviewCache.clear()
  thumbnailUrlCache.clear()
}

export function useCachedSourcePreview(
  adapter: WebView2Adapter,
  selected: PcLibraryRow | null,
  selectedKey: string,
  drawerOpen: boolean,
) {
  return useCallback(async (source: PcIntroSource): Promise<string | null> => {
    if (!selected || !drawerOpen) return null
    const cached = getCachedSourceThumbnailUrl(selectedKey, source)
    if (cached) return cached
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await adapter.previewSourceThumbnail(selected.key, source.fileId, source.pageNumber)
        if (result.url) setCachedSourceThumbnailUrl(selectedKey, source, result.url)
        return result.url
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : ''
        if ((message === 'context-changed' || message === 'selection-superseded') && attempt < 2) {
          await new Promise(resolve => window.setTimeout(resolve, 40))
          continue
        }
        throw err
      }
    }
    return null
  }, [adapter, selected, selectedKey, drawerOpen])
}
