import type { ImageSourceDesc } from './appState';
import type { TabletApi } from './api';
import type { OfflineReaderCache } from './offlineReaderCache';

export type PageImageKind = 'role' | 'handbook' | 'truth';
export type CardSide = 'front' | 'back';

export interface ImageLookupState {
  readonly api: TabletApi | null;
  readonly online: boolean;
  readonly readerAuthorizationPending: boolean;
  readonly readerCache: OfflineReaderCache;
  readonly networkImageVersion: string;
}

function logImageLookup(kind: string, id: string | number, via: 'local' | 'network', startedMs: number): void {
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    const elapsed = Math.max(0, Math.round(Date.now() - startedMs));
    console.log(`[img] ${kind} ${id} ${via} ${elapsed}`);
  }
}

function appendQuery(path: string, key: string, value: string): string {
  const sep = path.includes('?') ? '&' : '?';
  return `${path}${sep}${key}=${encodeURIComponent(value)}`;
}

function localCachedUrl(cache: OfflineReaderCache, apiPath: string): string | null {
  return cache.fileUrl(apiPath) ?? cache.dataUri(apiPath);
}

/**
 * 统一取图入口：顺序固定为「本地已下载文件 -> 网络」。
 * 全屏看原稿传入 `full: true` 时在联网下向电脑请求 `?full=1` 原图，离线回落本地缓存。
 */
export function pageImageSource(
  app: ImageLookupState,
  kind: PageImageKind,
  page: number,
  options?: { full?: boolean },
): ImageSourceDesc {
  const started = Date.now();
  const fakeKey = `${kind}_${page}`;
  const client = app.api;
  if (!client) {
    return { kind: 'fake', fakeKey };
  }
  if (app.readerAuthorizationPending) {
    return { kind: 'unavailable' };
  }

  const apiPath = `/tablet/${kind}/source/${page}`;
  if (!(options?.full && app.online)) {
    const local = localCachedUrl(app.readerCache, apiPath);
    if (local) {
      logImageLookup(kind, page, 'local', started);
      return { kind: 'uri', uri: local };
    }
  }

  if (!app.online) {
    const fallback = localCachedUrl(app.readerCache, apiPath);
    if (fallback) {
      logImageLookup(kind, page, 'local', started);
      return { kind: 'uri', uri: fallback };
    }
    return { kind: 'unavailable' };
  }

  const reqPath = options?.full ? `${apiPath}?full=1` : apiPath;
  const resolved = client.imageSource(appendQuery(reqPath, 'v', app.networkImageVersion));
  if (!resolved?.uri) {
    return { kind: 'unavailable' };
  }
  logImageLookup(kind, page, 'network', started);
  return { kind: 'uri', uri: resolved.uri, headers: resolved.headers };
}

/** 线索卡正反面统一取图入口：先读本地缓存，未下完且在线再走网络。 */
export function cardImageSource(
  app: ImageLookupState,
  cardId: string,
  side: CardSide,
): ImageSourceDesc {
  const started = Date.now();
  const fakeKey = `${cardId}_${side}`;
  const client = app.api;
  if (!client) {
    return { kind: 'fake', fakeKey };
  }
  if (app.readerAuthorizationPending) {
    return { kind: 'unavailable' };
  }

  const apiPath = `/tablet/cards/${encodeURIComponent(cardId)}/${side}`;
  const local = localCachedUrl(app.readerCache, apiPath);
  if (local) {
    logImageLookup('card', `${cardId}/${side}`, 'local', started);
    return { kind: 'uri', uri: local };
  }

  if (!app.online) {
    return { kind: 'unavailable' };
  }

  const resolved = client.imageSource(appendQuery(apiPath, 'v', app.networkImageVersion));
  if (!resolved?.uri) {
    return { kind: 'unavailable' };
  }
  logImageLookup('card', `${cardId}/${side}`, 'network', started);
  return { kind: 'uri', uri: resolved.uri, headers: resolved.headers };
}

/** 线索卡是否可展示真实图面：双面卡默认展示封面，单面卡仅翻面后才展示正文。 */
export function isCardFaceVisible(card: { hasBack?: boolean }, showBack: boolean): boolean {
  return card.hasBack === true || showBack;
}

/** 选角公开人物图片统一入口。 */
export function roleIntroImageSource(
  app: ImageLookupState,
  roleId: string,
  publicImageUrl: string | null | undefined,
): ImageSourceDesc {
  const started = Date.now();
  if (!publicImageUrl) {
    return { kind: 'unavailable' };
  }
  const client = app.api;
  if (!client) {
    return { kind: 'fake', fakeKey: '' };
  }
  if (!app.online) {
    return { kind: 'unavailable' };
  }
  const resolved = client.imageSource(appendQuery(publicImageUrl, 'v', app.networkImageVersion));
  if (!resolved?.uri) {
    return { kind: 'unavailable' };
  }
  logImageLookup('intro', roleId, 'network', started);
  return { kind: 'uri', uri: resolved.uri, headers: resolved.headers };
}

/** 取用于原生画布底图等只需字符串 URI 的页面地址（本地优先）。 */
export function pageImageUri(
  app: ImageLookupState,
  kind: PageImageKind,
  page: number,
): string | null {
  const desc = pageImageSource(app, kind, page);
  return desc.kind === 'uri' ? (desc.uri ?? null) : null;
}

/** 后台静默预加载指定页列表，避免翻页瞬间白屏闪烁，并避开顶层强绑定原生模块。 */
export function prefetchAdjacentPages(
  app: ImageLookupState,
  kind: PageImageKind,
  pages: readonly number[],
): void {
  let prefetchFn:
    | ((
        urls: string | string[],
        options?: { cachePolicy?: 'disk' | 'memory' | 'memory-disk'; headers?: Record<string, string> },
      ) => Promise<boolean>)
    | undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-image') as {
      Image?: {
        prefetch?: (
          urls: string | string[],
          options?: { cachePolicy?: 'disk' | 'memory' | 'memory-disk'; headers?: Record<string, string> },
        ) => Promise<boolean>;
      };
    };
    if (typeof mod?.Image?.prefetch === 'function') {
      prefetchFn = mod.Image.prefetch;
    }
  } catch {
    return;
  }
  if (!prefetchFn) return;
  for (const page of pages) {
    const desc = pageImageSource(app, kind, page);
    if (desc.kind === 'uri' && desc.uri) {
      void prefetchFn(
        desc.uri,
        { cachePolicy: 'memory-disk', ...(desc.headers ? { headers: desc.headers } : {}) },
      ).catch(() => {});
    }
  }
}
