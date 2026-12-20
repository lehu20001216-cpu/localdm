import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useAppState } from '../data/AppStateContext';
import { MINIGAMES_WAITING_ENTRY_ENABLED } from '../features/minigames/featureFlags';
import { useOptionalMiniGames } from '../features/minigames/host/MiniGameContext';
import { MinigameEntryButton } from '../features/minigames/shared/MinigameEntryButton';
import { useTheme } from '../theme/ThemeContext';
import type { AdminActionContext, PackageSummary } from '../data/models';
import { playSfx } from '../utils/sfx';
import { AdminTakeoverModal } from '../v2-pages/AdminTakeoverModal';
import { LobbyView, circularOffset, type LobbyStoryItem } from '../v2-pages/LobbyView';
import { V2_LAYERS } from '../v2/layers';
import { publicCoverRoute } from '../data/publicStoryCover';
import { usePublicStoryCovers } from './usePublicStoryCovers';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

// 列表的原始数据仍无图；只有获批、版本匹配的公开 JPEG 可以替换卡面。
export function publicStories(list: PackageSummary[]): LobbyStoryItem[] {
  return list.map((p, index) => ({
    id: p.id, title: p.title, playerCount: p.playerCount || p.roles?.length || 0,
    durationLabel: p.durationMinutes && p.durationMinutes > 0 ? '约 ' + p.durationMinutes + ' 分钟' : undefined,
    cover: null, paletteIndex: index, synopsis: p.synopsis || undefined,
    roles: (p.roles ?? []).map(r => ({ name: r.name, intro: r.description })),
  }));
}

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function LobbyScreen({ adminNotice = false }: { adminNotice?: boolean } = {}) {
  const app = useAppState();
  const controls = useTabletControls();
  const palette = useTheme();
  const miniGames = useOptionalMiniGames();
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [view, setView] = useState<{ api: typeof app.api; generation: number; instance?: string; packages: PackageSummary[] } | null>(null);
  const api = app.api;
  const { generation, sessionId } = app.catalog;
  const instance = app.catalog.taskIdentity?.instanceId;
  const packages = useMemo(
    () => (view && view.api === api && view.generation === generation && view.instance === instance ? view.packages : []),
    [view, api, generation, instance],
  );
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState('');
  const [selected, setSelected] = useState(false);
  const action = useRef<{ id: string; ctx: AdminActionContext } | null>(null);
  const opening = useRef(false);
  const epoch = useRef({ value: 0 });
  const visible = packages.filter((_, n) =>
    Math.abs(circularOffset(n, index, packages.length)) <= (selected ? 0 : 3));
  const images = usePublicStoryCovers(app.online && !unavailable ? api : null, generation,
    'lobby:' + JSON.stringify([instance, sessionId]), visible.map(book => ({route: book.publicCoverUrl, packageId: book.id})));
  const stories = useMemo(() => publicStories(packages).map((story, n) => {
    const route = publicCoverRoute(packages[n]?.publicCoverUrl, generation, story.id);
    // 轮到当前或可见相邻位才显示，旧位置异步回包不会串图。
    const visibleNow = Math.abs(circularOffset(n, index, packages.length)) <= (selected ? 0 : 3);
    return route && visibleNow ? {...story, cover: images.get(route) ?? null} : story;
  }), [packages, generation, index, images, selected]);

  async function refresh(initial = false) {
    if (!initial && (loading || busy)) {
      setTip('操作进行中，请稍候');
      return;
    }
    const token = ++epoch.current.value;
    const api = app.api;
    const generation = app.catalog.generation;
    setLoading(true);
    setUnavailable(false);
    setTip('');
    if (!initial) playSfx('tap');
    try {
      const list = await app.fetchPackages(true);
      if (token !== epoch.current.value || api !== app.api || generation !== app.catalog.generation ||
          instance !== app.catalog.taskIdentity?.instanceId) return;
      setView({api, generation, instance, packages: list});
      setIndex(i => !list.length ? 0 : list.length === 3 && i === 0 ? 1 : Math.min(list.length - 1, i));
      if (!initial) playSfx('land');
    } catch {
      if (token === epoch.current.value) {
        setUnavailable(true);
        setTip('未能读取剧本，请刷新重试');
      }
    } finally {
      if (token === epoch.current.value) setLoading(false);
    }
  }
  useEffect(() => {
    if (opening.current) return;
    const epochState = epoch.current;
    void refresh(true);
    return () => { ++epochState.value; action.current = null; };
    // 不因画面重渲染重复读库；换主机或目录代次后重新确认。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, api, generation, instance]);

  const open = async (story: LobbyStoryItem) => {
    const held = action.current;
    action.current = null;
    if (opening.current || selected || controls.settings.visible) return;
    if (!app.isAdmin) {
      setTip('仅管理员可选定剧本');
      return;
    }
    if (held && held.id !== story.id) {
      setTip('当前选中的剧本已切换，请重新确认');
      return;
    }
    if (!packages.some(p => p.id === story.id) && !app.showDemoMode) {
      setTip('剧本列表已更新，请重新选择');
      return;
    }
    if (app.showDemoMode) { setSelected(true); return; }
    if (!app.online || !app.api) {
      setTip('当前离线，请连上电脑后再选定');
      return;
    }
    if (app.stage !== 'lobby' && app.stage !== 'waitingStory') {
      setTip('房间状态已变化，请稍候');
      return;
    }
    const ctx = app.adminActionContext();
    const token = epoch.current;
    opening.current = true;
    setBusy(true);
    setTip('');
    try {
      const result = await app.adminAction('open', story.id, ctx);
      if (token !== epoch.current) return;
      setSelected(result.ok);
      if (!result.ok) setTip(result.message || '未能选定，请重试');
      else playSfx('done');
    } catch {
      if (token === epoch.current) setTip('未收到结果，请查看主机状态');
    } finally {
      opening.current = false;
      if (token === epoch.current) setBusy(false);
    }
  };

  const showMinigameEntry =
    MINIGAMES_WAITING_ENTRY_ENABLED &&
    Boolean(miniGames) &&
    !controls.settings.visible &&
    !controls.takeoverModal.visible;

  return (
    <V2Screen>
      <LobbyView adminNotice={adminNotice} stories={stories} activeIndex={index}
        onChangeIndex={i => { if (!busy && i !== index) { action.current = null; playSfx('tap'); setIndex(i); } }}
        selected={selected} peers={controls.peers} isAdmin={app.isAdmin === true} hasAdmin={app.catalog.hasAdmin === true}
        loading={loading} unavailable={unavailable} busy={busy} holdMs={900}
        hostAddress={controls.address} deviceCount={controls.peers.length} modalDevices={controls.devices}
        onChangePc={controls.changePc} onRefresh={() => void refresh()}
        onHoldStart={story => {
          if (!app.isAdmin || busy || opening.current || selected) return;
          action.current = { id: story.id, ctx: app.adminActionContext() };
          playSfx('down');
        }}
        onHoldCancel={() => { action.current = null; }}
        onSelectStory={story => void open(story)}
        onOpenSettings={controls.openSettings}
        onRequestTakeover={!app.isAdmin ? controls.openTakeover : undefined}
        settingsModal={controls.settings}
        tip={tip} onDismissTip={() => setTip('')}
        floatingOverlay={
          showMinigameEntry && miniGames ? (
            <View
              pointerEvents="box-none"
              testID="lobby-minigame-entry-wrap"
              style={[
                lobbyStyles.entryWrap,
                {
                  left: Math.max(24, insets.left + 16),
                  bottom: Math.max(24, insets.bottom + 16),
                },
              ]}
            >
              <MinigameEntryButton
                variant="capsule"
                theme={palette.isDark ? 'dark' : 'light'}
                testID="lobby-minigame-entry-btn"
                onPress={() => miniGames.openMinigames()}
              />
            </View>
          ) : null
        } />
      <AdminTakeoverModal {...controls.takeoverModal} />
    </V2Screen>
  );
}

const lobbyStyles = StyleSheet.create({
  entryWrap: {
    position: 'absolute',
    zIndex: V2_LAYERS.floatingControl,
  },
});
