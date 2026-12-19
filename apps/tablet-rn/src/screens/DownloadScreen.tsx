import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { roleIntroImageSource } from '../data/pageImages';
import { readerCacheProgress, type ReaderCacheCategory } from '../data/readerCacheProgress';
import { MotionView } from '../theme/cssMotion';
import { designAnimation } from '../theme/designAnimation';
import { useAppReducedMotion } from '../theme/motion';
import { playSfx } from '../utils/sfx';
import { Capsule, IconButton } from '../v2/kit';
import { useV2 } from '../v2/theme';
import { DownloadView, type DownloadStackItem, type DownloadViewStatus } from '../v2-pages/DownloadView';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

const labels: ReadonlyArray<[ReaderCacheCategory, string]> = [
  ['role', '角色本'], ['handbook', '流程手册'], ['truth', '真相复盘'], ['cards', '线索卡'],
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

function DownloadPanel() {
  const app = useAppState();
  const controls = useTabletControls();
  const { insets, c } = useV2();
  const reducedMotion = useAppReducedMotion();
  const [tip, setTip] = useState('');
  const pending = useRef(false);
  const cache = app.readerCache;
  const { generation, sessionId, mine, roles } = app.catalog;
  const shortage = app.downloadSpaceShortage;
  const low = !!shortage && shortage.availableBytes < shortage.requiredBytes;
  const failed = !cache.busy && (app.downloadFailed || cache.lastError !== null);
  const status: DownloadViewStatus = low ? 'shortage' : cache.complete ? 'done'
    : !app.online || failed ? 'disconnected' : 'downloading';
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
  const stacks: DownloadStackItem[] = labels.map(([key, label]) => {
    const { ready, total } = group[key];
    return { key, label, empty: !total && cache.total > 0,
      progress: !total || ready <= 0 ? 0 : ready >= total ? 100 : Math.max(1, Math.min(99, Math.round(100 * ready / total))),
      image: key !== 'role' ? covers[key] : memoizedRoleCover };
  });
  const sessionIsCurrent = () => (app.stage === 'downloading' || app.stage === 'inGame') && app.catalog.generation === generation &&
    app.catalog.sessionId === sessionId && app.catalog.mine === mine;
  const restart = async () => {
    if (controls.settings.visible) return;
    if (pending.current) {
      setTip('正在重新下载，请稍候');
      return;
    }
    if (!sessionIsCurrent()) {
      setTip('对局状态已变化，请稍候');
      return;
    }
    pending.current = true;
    setTip('');
    playSfx('tap');
    try {
      await app.restartReaderDownload();
      if (sessionIsCurrent() && !app.online) setTip('还没连上电脑，请稍后再试');
    } catch { if (sessionIsCurrent()) setTip('未能重新下载，请重试'); }
    finally { pending.current = false; }
  };
  useEffect(() => {
    if (status === 'done' || status === 'downloading') setTip('');
  }, [status]);

  const pulse = designAnimation('t2_warnpulse', '#t2s4 .need .over', { reducedMotion });
  const spin = designAnimation('t2_spin', '#t2s5 .status .arc svg', { reducedMotion });
  return (
    <View testID="download-panel" style={{ flex: 1 }}>
      <DownloadView status={status} percent={app.downloadPercent} stacks={stacks}
        availableMb={shortage ? Math.floor(shortage.availableBytes / MB) : undefined}
        requiredMb={shortage ? Math.ceil(shortage.requiredBytes / MB) : undefined}
        localOnly={Platform.OS === 'web'}
        interruptedOnline={app.online && failed}
        onRecheck={() => void restart()} onRetry={() => void restart()}
        onEnter={() => {
          if (status !== 'done') return;
          if (controls.settings.visible) return;
          if (!sessionIsCurrent()) {
            setTip('对局状态已变化，请稍候');
            return;
          }
          playSfx('tap');
          app.skipDownload();
        }}
        tip={tip} onDismissTip={() => setTip('')}
        marker={low || status === 'disconnected' ? (
          <MotionView pointerEvents="none" style={[{ width: 16, height: 16, borderRadius: 8,
            borderWidth: 2, borderColor: c.acc, borderTopColor: low ? c.acc : 'transparent' },
            low ? pulse : spin]} />
        ) : null} />
      <View style={{ position: 'absolute', top: 14 + insets.top, right: 26 + insets.right }}>
        <Capsule>
          <IconButton testID="download-settings-btn" icon="set" label="设置" onPress={controls.openSettings} />
        </Capsule>
      </View>
      <ReadingSettingsModal {...controls.settings} />
    </View>
  );
}

export function DownloadScreen() {
  return <V2Screen><DownloadPanel /></V2Screen>;
}
