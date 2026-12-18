import React from 'react';
import { StyleSheet, View } from 'react-native';
import { DesignSweepLayer } from '../components/DesignOverlayLayers';
import { useAppState } from '../data/AppStateContext';
import { MINIGAMES_WAITING_ENTRY_ENABLED } from '../features/minigames/featureFlags';
import { useOptionalMiniGames } from '../features/minigames/host/MiniGameContext';
import { MinigameEntryButton } from '../features/minigames/shared/MinigameEntryButton';
import { useTheme } from '../theme/ThemeContext';
import { MotionView } from '../theme/cssMotion';
import { alpha } from '../theme/design';
import { designRuleFor, designTransition } from '../theme/designAnimation';
import { easingSpec, timing } from '../theme/designEasing';
import { designSweepAnimation } from '../theme/designEquivalents';
import { useAppReducedMotion } from '../theme/motion';
import { playSfx } from '../utils/sfx';
import { AdminTakeoverModal } from '../v2-pages/AdminTakeoverModal';
import { WaitingView, type WaitingReadiness, type WaitingViewMode } from '../v2-pages/WaitingView';
import { V2_LAYERS } from '../v2/layers';
import { publicCoverRoute } from '../data/publicStoryCover';
import { usePublicStoryCovers } from './usePublicStoryCovers';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

type SafeAreaInsets = typeof ZERO_INSETS;
let useSafeAreaInsetsImpl: () => SafeAreaInsets = () => ZERO_INSETS;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('react-native-safe-area-context') as { useSafeAreaInsets?: () => SafeAreaInsets };
  if (typeof mod?.useSafeAreaInsets === 'function') {
    useSafeAreaInsetsImpl = mod.useSafeAreaInsets;
  }
} catch {
  // Isolated unit tests that mock react-native without TurboModuleRegistry fall back to zero insets.
}

function useSafeInsetsFallback(): SafeAreaInsets {
  try {
    return useSafeAreaInsetsImpl();
  } catch {
    return ZERO_INSETS;
  }
}

export function WaitingScreen() {
  const app = useAppState();
  const controls = useTabletControls();
  const palette = useTheme();
  const miniGames = useOptionalMiniGames();
  const insets = useSafeInsetsFallback();
  const reducedMotion = useAppReducedMotion();
  const { storyTitle, storyState, generation, sessionId, roles, cards, publicCoverUrl } = app.catalog;
  const opened = app.online && storyState === 'Ready' && !!storyTitle.trim() && roles.length > 0;
  // 服务器批量交付目录。未到的分类只能显示待准备，不能按秒表点亮或提前去选角。
  const readiness: WaitingReadiness = {
    role: app.online && roles.length > 0,
    cards: app.online && (cards?.length ?? 0) > 0,
    handbook: app.online && app.handbookPageCount > 0,
    truth: app.online && app.truthPageCount > 0,
  };
  const preparing = app.stage === 'preparing' && app.online && !opened;
  const mode: WaitingViewMode = !app.online ? 'reconnecting' : opened ? 'opened'
    : preparing && Object.values(readiness).every(Boolean) ? 'ready' : 'waiting';

  // 直接使用当前公开开本投影，不用名称猜测同名包，不访问角色页。
  const route = opened ? publicCoverRoute(publicCoverUrl, generation) : null;
  const covers = usePublicStoryCovers(opened ? app.api : null, generation,
    'waiting:' + JSON.stringify([app.catalog.taskIdentity?.instanceId, sessionId, storyTitle]), [{route}]);
  const cover = route ? covers.get(route) ?? null : null;

  const visible = controls.devices.slice(0, 6);
  const own = controls.devices.find(d => d.isSelf);
  if (own && !visible.includes(own)) visible[visible.length - 1] = own;
  const peers = visible.map(d => ({
    id: d.id, isSelf: d.isSelf,
    label: d.name.replace(/^\d+号\s*·\s*/, '') + (d.online ? '' : ' · 离线'),
  }));

  const sweep = preparing ? designRuleFor('t1Sweep') : null;
  const scene = timing('common.settle1200');
  const transition = designTransition(['transform', 'opacity'], {
    duration: [scene.duration, scene.duration],
    timingFunction: [easingSpec('common.settle1200'), easingSpec('common.settle1200')],
    reducedMotion,
  });
  const enter = () => {
    if (!opened || !app.online || app.catalog.storyState !== 'Ready' || controls.settings.visible ||
        generation !== app.catalog.generation || sessionId !== app.catalog.sessionId ||
        storyTitle !== app.catalog.storyTitle || !app.catalog.roles.length) return;
    playSfx('tap');
    app.enterRolePick();
  };

  const showMinigameEntry =
    MINIGAMES_WAITING_ENTRY_ENABLED &&
    Boolean(miniGames) &&
    !controls.settings.visible &&
    !controls.takeoverModal.visible;

  return (
    <V2Screen>
      <WaitingView mode={mode} useAppBackground hostAddress={controls.address}
        linkFailureText={!app.online && app.linkFailure !== null ? app.linkFailureText : null}
        peers={peers} modalDevices={controls.devices} deviceCount={controls.peers.length}
        hiddenDevices={controls.devices.length - peers.length} readiness={readiness}
        openedStory={opened ? { title: storyTitle, playerCount: roles.length, cover } : null}
        onChangePc={controls.changePc} onRetryReconnect={() => { void app.refreshNow(); }} onEnterRolePick={enter}
        onOpenSettings={controls.openSettings}
        isAdmin={app.isAdmin === true}
        onRequestTakeover={!app.isAdmin ? controls.openTakeover : undefined}
        settingsModal={controls.settings}
        preparingSweep={sweep ? (
          <DesignSweepLayer animation={designSweepAnimation(1.1, -0.1, { ...sweep, reducedMotion })}
            colors={['transparent', alpha(palette.brass, 0.18), alpha(palette.brass, 0.58),
              alpha(palette.brass, 0.18), 'transparent']} width="100%" skew="-12deg" />
        ) : null}
        renderReveal={content => (
          <MotionView testID="waiting-book-reveal" pointerEvents={opened ? 'auto' : 'none'}
            style={[StyleSheet.absoluteFill, {
              alignItems: 'center', justifyContent: 'center',
              opacity: opened ? 1 : 0, transform: [{ scale: opened ? 1 : 0.94 }],
            }, transition]}>
            {content}
          </MotionView>
        )}
        floatingOverlay={
          showMinigameEntry && miniGames ? (
            <View
              pointerEvents="box-none"
              testID="waiting-minigame-entry-wrap"
              style={[
                waitingStyles.entryWrap,
                {
                  left: Math.max(24, insets.left + 16),
                  bottom: Math.max(24, insets.bottom + 16),
                },
              ]}
            >
              <MinigameEntryButton
                variant="capsule"
                theme={palette.isDark ? 'dark' : 'light'}
                testID="waiting-minigame-entry-btn"
                onPress={() => miniGames.openMinigames()}
              />
            </View>
          ) : null
        } />
      <AdminTakeoverModal {...controls.takeoverModal} />
    </V2Screen>
  );
}

const waitingStyles = StyleSheet.create({
  entryWrap: {
    position: 'absolute',
    zIndex: V2_LAYERS.floatingControl,
  },
});
