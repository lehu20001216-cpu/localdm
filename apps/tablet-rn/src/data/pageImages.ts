import type { ImageSourceDesc } from './appState';
import type { TabletApi } from './api';
import {
  createAbortError,
  type ImageLoadPriority,
  type ImageLoadScheduler,
  sharedImageLoadScheduler,
} from './imageLoadScheduler';
import type { OfflineReaderCache } from './offlineReaderCache';

export type PageImageKind = 'role' | 'handbook' | 'truth';
export type CardSide = 'front' | 'back';

export type ImagePrefetchRunner = (
  uri: string,
  options: { headers?: Record<string, string>; signal: AbortSignal },
) => Promise<void>;

let customPrefetchRunner: ImagePrefetchRunner | null = null;

export function setImagePrefetchRunnerForTest(runner: ImagePrefetchRunner | null): void {
  customPrefetchRunner = runner;
}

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

function localCachedUrl(cache: OfflineReaderCache | null | undefined, apiPath: string): string | null {
  if (!cache) return null;
  return cache.fileUrl?.(apiPath) ?? cache.dataUri?.(apiPath) ?? null;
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

/** 线索卡网格缩略图入口（Resolution Pyramid）：联网优先走服务端 480px `?thumb=1` 并由 expo-image 内存磁盘不可变缓存，离线自动回落本地缓存。 */
export function cardThumbImageSource(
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
  if (app.online && typeof client.imageSource === 'function') {
    const resolved = client.imageSource(appendQuery(`${apiPath}?thumb=1`, 'v', app.networkImageVersion));
    if (resolved?.uri) {
      logImageLookup('card-thumb', `${cardId}/${side}`, 'network', started);
      return { kind: 'uri', uri: resolved.uri, headers: resolved.headers };
    }
  }

  const local = localCachedUrl(app.readerCache, apiPath);
  if (local) {
    logImageLookup('card-thumb', `${cardId}/${side}`, 'local', started);
    return { kind: 'uri', uri: local };
  }

  return { kind: 'unavailable' };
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

  if (typeof client.imageSource !== 'function') {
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

// A host can replace an approved portrait without changing the session ID.
// Keep the URL stable across renders, but revalidate on each app launch.
const portraitRevision = Date.now().toString(36);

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
  const resolved = client.imageSource(appendQuery(publicImageUrl, 'v', `${app.networkImageVersion}|${portraitRevision}`));
  if (!resolved?.uri) {
    return { kind: 'unavailable' };
  }
  logImageLookup('intro', roleId, 'network', started);
  return { kind: 'uri', uri: resolved.uri, headers: resolved.headers };
}

/** 座位头像、聊天头像按内容命名，不随会话版本变，交给图片库自己缓存。 */
export function seatImageSource(api: TabletApi | null | undefined, key: string) {
  return api?.imageSource(`/tablet/seat-image/${key}`);
}

/** 不从原页或小头像补图。无本机认证连接、缺图和非法键都交给选角页显示文字。 */
export function seatArtImageSource(api: TabletApi | null | undefined, key?: string | null) {
  if (!api || !key || !/^[0-9a-f]{64}$/.test(key)) return null;
  return seatImageSource(api, key) ?? null;
}

export function avatarImageSource(api: TabletApi | null | undefined, sha256: string) {
  return api?.imageSource(`/tablet/avatar/${sha256}`);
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

function isRemoteHttpUri(uri: string): boolean {
  return uri.startsWith('http://') || uri.startsWith('https://');
}

function resolveExpoImagePrefetch():
  | ((
      urls: string | string[],
      options?: { cachePolicy?: 'disk' | 'memory' | 'memory-disk'; headers?: Record<string, string> },
    ) => Promise<boolean>)
  | null {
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
    return typeof mod?.Image?.prefetch === 'function' ? mod.Image.prefetch : null;
  } catch {
    return null;
  }
}

function runPrefetchWithAbort(
  uri: string,
  options: { headers?: Record<string, string>; signal: AbortSignal },
): Promise<void> {
  if (options.signal.aborted) {
    return Promise.reject(createAbortError());
  }
  if (customPrefetchRunner) {
    return customPrefetchRunner(uri, options);
  }
  const prefetchFn = resolveExpoImagePrefetch();
  if (!prefetchFn) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let done = false;
    const onAbort = () => {
      if (done) return;
      done = true;
      reject(createAbortError());
    };
    options.signal.addEventListener('abort', onAbort, { once: true });
    void prefetchFn(uri, {
      cachePolicy: 'memory-disk',
      ...(options.headers ? { headers: options.headers } : {}),
    })
      .then(() => {
        if (done) return;
        done = true;
        options.signal.removeEventListener('abort', onAbort);
        resolve();
      })
      .catch((err) => {
        if (done) return;
        done = true;
        options.signal.removeEventListener('abort', onAbort);
        reject(err);
      });
  });
}

function schedulePrefetchDescriptors(
  targets: ReadonlyArray<{ key: string; desc: ImageSourceDesc }>,
  options?: {
    scope?: string;
    priority?: ImageLoadPriority;
    scheduler?: ImageLoadScheduler;
  },
): () => void {
  const scope = options?.scope ?? 'prefetch:default';
  const priority = options?.priority ?? 'low';
  const scheduler = options?.scheduler ?? sharedImageLoadScheduler;

  const remoteTargets = targets.filter(
    (item): item is { key: string; desc: ImageSourceDesc & { uri: string } } =>
      item.desc.kind === 'uri' && typeof item.desc.uri === 'string' && isRemoteHttpUri(item.desc.uri),
  );

  const keepKeys = new Set(remoteTargets.map((item) => item.key));
  scheduler.replaceScope(scope, keepKeys);
  if (remoteTargets.length === 0) {
    return () => {};
  }

  const batchController = new AbortController();
  for (const item of remoteTargets) {
    if (scheduler.hasActiveKey(scope, item.key)) {
      continue;
    }
    void scheduler
      .schedule({
        key: item.key,
        priority,
        scope,
        signal: batchController.signal,
        task: (signal) =>
          runPrefetchWithAbort(item.desc.uri, {
            headers: item.desc.headers,
            signal,
          }),
      })
      .catch(() => {});
  }

  return () => {
    batchController.abort();
  };
}

/** 后台静默预加载指定页列表，受全局 maxConcurrent = 2 背压控制并在切页时自动 abort() 过期请求。 */
export function prefetchAdjacentPages(
  app: ImageLookupState,
  kind: PageImageKind,
  pages: readonly number[],
  options?: {
    scope?: string;
    priority?: ImageLoadPriority;
    scheduler?: ImageLoadScheduler;
  },
): () => void {
  const targets = pages.map((page) => {
    const desc = pageImageSource(app, kind, page);
    return {
      key: `page:${kind}:${page}:${desc.uri ?? ''}`,
      desc,
    };
  });
  return schedulePrefetchDescriptors(targets, {
    scope: options?.scope ?? `prefetch:${kind}`,
    priority: options?.priority ?? 'low',
    scheduler: options?.scheduler,
  });
}

/** 后台静默预加载线索卡列表，受全局 maxConcurrent = 2 背压控制并在划走/关闭时自动取消。 */
export function prefetchCardImages(
  app: ImageLookupState,
  cards: ReadonlyArray<{ cardId: string; side?: CardSide }>,
  options?: {
    scope?: string;
    priority?: ImageLoadPriority;
    scheduler?: ImageLoadScheduler;
  },
): () => void {
  const targets = cards.map((item) => {
    const side = item.side ?? 'front';
    const desc = cardImageSource(app, item.cardId, side);
    return {
      key: `card:${item.cardId}:${side}:${desc.uri ?? ''}`,
      desc,
    };
  });
  return schedulePrefetchDescriptors(targets, {
    scope: options?.scope ?? 'prefetch:cards',
    priority: options?.priority ?? 'low',
    scheduler: options?.scheduler,
  });
}

/**
 * 预热图片 URI 到 expo-image 内存/磁盘缓存，避免首次翻页或打开线索墙时分批解码闪烁。
 * 分批让出事件循环，不阻塞界面交互。
 */
export function warmCachedImages(
  uris: readonly string[],
  options?: { batchSize?: number; headers?: Record<string, string> },
): () => void {
  const prefetchFn = resolveExpoImagePrefetch();
  if (!prefetchFn || uris.length === 0) return () => {};
  const batchSize = Math.max(1, options?.batchSize ?? 8);
  const headers = options?.headers;
  const unique = Array.from(new Set(uris.filter((u) => typeof u === 'string' && u.length > 0)));
  if (unique.length === 0) return () => {};
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let index = 0;
  const runNextBatch = () => {
    if (cancelled || index >= unique.length) return;
    const batch = unique.slice(index, index + batchSize);
    index += batch.length;
    void prefetchFn(batch, {
      cachePolicy: 'memory-disk',
      ...(headers ? { headers } : {}),
    })
      .catch(() => false)
      .finally(() => {
        if (!cancelled && index < unique.length) {
          timer = setTimeout(runNextBatch, 0);
        }
      });
  };
  timer = setTimeout(runNextBatch, 0);
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}
