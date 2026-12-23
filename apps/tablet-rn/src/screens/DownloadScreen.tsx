import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { roleIntroImageSource } from '../data/pageImages';
import { readerCacheProgress, type ReaderCacheCategory } from '../data/readerCacheProgress';
import { playSfx } from '../utils/sfx';
import { Download, type DownloadBook, type DownloadProps } from '../v3/Download';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

const labels: ReadonlyArray<[ReaderCacheCategory, string]> = [
  ['role', '角色本'], ['cards', '线索卡'], ['handbook', '手册'], ['truth', '真相'],
];
const MB = 1024 * 1024;

function firstCachedPath(
  cache: ReturnType<typeof useAppState>['readerCache'],
  prefix: string,
  opts?: { preferred?: string | null; preferSuffix?: string; excludeSuffix?: string },
): string | null {
  if (opts?.preferred && cache.has(opts.preferred)) return opts.preferred;
  let fallback: string | null = null;
  for (const path of cache.authorizedPaths) {
    if (!path.startsWith(prefix) || !cache.has(path)) continue;
    if (opts?.preferSuffix && path.endsWith(opts.preferSuffix)) return path;
    if (opts?.excludeSuffix && path.endsWith(opts.excludeSuffix)) continue;
    if (!fallback) fallback = path;
    if (!opts?.preferSuffix) return fallback;
  }
  return fallback;
}

function resolveCachedCover(
  cache: ReturnType<typeof useAppState>['readerCache'],
  path: string | null,
): { uri: string } | null {
  if (!path) return null;
  const uri = cache.fileUrl(path) ?? cache.dataUri(path);
  return uri ? { uri } : null;
}

export function DownloadScreen() {
  const app = useAppState();
  const controls = useTabletControls();
  const [tip, setTip] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const cache = app.readerCache;
  const { generation, sessionId, mine, roles } = app.catalog;
  const shortage = app.downloadSpaceShortage;
  const low = !!shortage && shortage.availableBytes < shortage.requiredBytes;
  const failed = !cache.busy && (app.downloadFailed || cache.lastError !== null);
  const state: DownloadProps['state'] = low ? 'shortage' : cache.complete ? 'done'
    : !app.online ? 'offline' : failed ? 'failed' : 'downloading';
  const canShow = !!mine && mine === app.myRoleId && !app.readerAuthorizationPending;
  const role = canShow ? roles.find(r => r.roleId === mine) : undefined;
  const roleCover = role?.publicImageUrl && app.api && app.online
    ? roleIntroImageSource(app, role.roleId, role.publicImageUrl) : null;
  const roleCoverUri = roleCover?.kind === 'uri' && roleCover.uri ? roleCover.uri : null;
  const roleCoverHeadersKey = roleCover?.kind === 'uri' && roleCover.headers
    ? JSON.stringify(Object.keys(roleCover.headers).sort().map(k => [k, roleCover.headers![k]]))
    : '';
  const memoizedRoleCover = useMemo(() => {
    if (!roleCoverUri) return null;
    if (!roleCoverHeadersKey) return { uri: roleCoverUri };
    const entries = JSON.parse(roleCoverHeadersKey) as Array<[string, string]>;
    return { uri: roleCoverUri, headers: Object.fromEntries(entries) as Record<string, string> };
  }, [roleCoverUri, roleCoverHeadersKey]);

  // 不预取私页。只在本局已认领、当前授权且校验过的缓存中找预览；
  // 先解析原始路径字符串再 memoize，避免 cache.readyPaths getter 每次渲染返回新 Set 导致反复重算和破坏图片引用稳定。
  const group = readerCacheProgress(cache.authorizedPaths, cache.readyPaths);
  const version = app.networkImageVersion;
  const handbookPath = canShow
    ? firstCachedPath(cache, '/tablet/handbook/', { preferred: app.handbookPageCount > 0 ? '/tablet/handbook/source/1' : null })
    : null;
  const truthPath = canShow && app.truthUnlocked && app.truthPageCount > 0
    ? firstCachedPath(cache, '/tablet/truth/', { preferred: '/tablet/truth/source/1' })
    : null;
  const cardsPath = canShow
    ? firstCachedPath(cache, '/tablet/cards/', { preferSuffix: '/front', excludeSuffix: '/back' })
    : null;
  const handbookCover = useMemo(() => {
    void version; void generation; void mine; void sessionId;
    return resolveCachedCover(cache, handbookPath);
  }, [cache, handbookPath, version, generation, mine, sessionId]);
  const truthCover = useMemo(() => {
    void version; void generation; void mine; void sessionId;
    return resolveCachedCover(cache, truthPath);
  }, [cache, truthPath, version, generation, mine, sessionId]);
  const cardsCover = useMemo(() => {
    void version; void generation; void mine; void sessionId;
    return resolveCachedCover(cache, cardsPath);
  }, [cache, cardsPath, version, generation, mine, sessionId]);
  const covers = { handbook: handbookCover, truth: truthCover, cards: cardsCover };
  const books: DownloadBook[] = labels.map(([key, label]) => {
    const { ready, total } = group[key];
    return { key, label, none: !total && cache.total > 0,
      percent: !total || ready <= 0 ? 0 : ready >= total ? 100 : Math.max(1, Math.min(99, Math.round(100 * ready / total))),
      image: key !== 'role' ? covers[key] : memoizedRoleCover };
  });
  const sessionIsCurrent = () => (app.stage === 'downloading' || app.stage === 'inGame') && app.catalog.generation === generation &&
    app.catalog.sessionId === sessionId && app.catalog.mine === mine;
  const again = async (work: () => Promise<void>) => {
    if (controls.settings.visible || pending.current) return;
    if (!sessionIsCurrent()) {
      setTip('电脑上刚换了局，等一下');
      return;
    }
    pending.current = true;
    setBusy(true);
    setTip('');
    playSfx('tap');
    try {
      await work();
      if (sessionIsCurrent() && !app.online) setTip('还没连上电脑，等一下再试');
    } catch { if (sessionIsCurrent()) setTip('没成，再试一次'); }
    finally { pending.current = false; setBusy(false); }
  };
  useEffect(() => {
    if (state === 'done' || state === 'downloading') setTip('');
  }, [state]);

  return (
    <V2Screen>
      <Download state={state} books={books} webOnly={Platform.OS === 'web'}
        shortMb={shortage ? Math.ceil((shortage.requiredBytes - shortage.availableBytes) / MB) : undefined}
        freeMb={shortage ? Math.floor(shortage.staleBytes / MB) : undefined}
        canRead={group.role.total > 0 && group.role.ready >= group.role.total}
        onRead={() => {
          if (controls.settings.visible) return;
          if (!sessionIsCurrent()) {
            setTip('电脑上刚换了局，等一下');
            return;
          }
          playSfx('tap');
          app.skipDownload();
        }}
        onRetry={() => void again(() => app.restartReaderDownload())} onClean={() => void again(() => app.clearOldStories())}
        busy={busy} tip={tip} onDismissTip={() => setTip('')} onSettings={controls.openSettings} />
      <ReadingSettingsModal {...controls.settings} />
    </V2Screen>
  );
}
