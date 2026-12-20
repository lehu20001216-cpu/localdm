import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState as RNAppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAndroidBack } from '../../../components/androidSystemUi';
import { WebDialogContainer } from '../../../components/WebDialogContainer';
import { IconButton } from '../../../v2/primitives';
import { LiveStatusRegion } from '../../../v2/liveRegion';
import { V2_LAYERS } from '../../../v2/layers';
import { SONG, useV2 } from '../../../v2/theme';
import { MiniGameLobby } from '../lobby/MiniGameLobby';
import { getGameById } from '../registry';
import { MinigameElapsedContext, type MinigameElapsedStore } from '../shared/GameShellHeader';
import { getMinigamePalette } from '../shared/palette';
import type { GameId, HostEvent, NavTarget } from '../types';
import {
  createAlertQueueState,
  dismissBanner,
  dismissPersistentAlert,
  enqueueHostEvent,
  formatBannerCountdown,
  getActivePersistentAlert,
  getCountdownRemainingSeconds,
  isBallotUrgent,
  tickAlertQueue,
  type AlertQueueState,
} from './alertQueue';
import { useMinigameBridge } from './bridge';
import { useMiniGames } from './MiniGameContext';
import { MiniGameErrorBoundary } from './MiniGameErrorBoundary';
import { minigameStorage } from './storage';
import { MinigameTimer } from './timer';

export function MiniGameHost() {
  const {
    isOpen,
    activeGameId,
    breaker,
    closeMinigames,
    selectGame,
    backToLobby,
    isGameTripped,
    notifyBreakerUpdated,
  } = useMiniGames();

  const insets = useSafeAreaInsets();
  const { c: v2c } = useV2();
  const [alertState, setAlertState] = useState<AlertQueueState>(() => createAlertQueueState());
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [loadedSave, setLoadedSave] = useState<{
    gameId: GameId;
    roomId: string;
    state: unknown;
    ready: boolean;
  }>({ gameId: 'devDummy', roomId: '', state: null, ready: false });
  const [gameInstanceKey, setGameInstanceKey] = useState(0);
  const [externalGameError, setExternalGameError] = useState<Error | null>(null);
  const [appPaused, setAppPaused] = useState(false);
  const [gamePaused, setGamePaused] = useState(false);

  const timerRef = useRef<MinigameTimer>(new MinigameTimer(0));
  const elapsedMsRef = useRef(0);
  const elapsedListenersRef = useRef<Set<() => void>>(new Set());
  const elapsedStoreRef = useRef<MinigameElapsedStore | null>(null);
  if (!elapsedStoreRef.current) {
    elapsedStoreRef.current = {
      getSnapshot: () => elapsedMsRef.current,
      subscribe: (listener: () => void) => {
        elapsedListenersRef.current.add(listener);
        return () => {
          elapsedListenersRef.current.delete(listener);
        };
      },
    };
  }
  const emitElapsedMs = useCallback((nextMs: number) => {
    if (elapsedMsRef.current === nextMs) return;
    elapsedMsRef.current = nextMs;
    elapsedListenersRef.current.forEach((listener) => listener());
  }, []);

  const activeGameIdRef = useRef<GameId | null>(activeGameId);
  activeGameIdRef.current = activeGameId;
  const appPausedRef = useRef(appPaused);
  appPausedRef.current = appPaused;
  const effectivePaused = appPaused || gamePaused;
  const effectivePausedRef = useRef(effectivePaused);
  effectivePausedRef.current = effectivePaused;
  const hasCountdownAlertRef = useRef(false);

  const handleSetTimerPaused = useCallback((paused: boolean) => {
    const nextPaused = paused || appPausedRef.current;
    effectivePausedRef.current = nextPaused;
    setGamePaused(paused);
  }, []);

  const handleResetTimer = useCallback(() => {
    timerRef.current.reset(0, !effectivePausedRef.current);
    emitElapsedMs(0);
  }, [emitElapsedMs]);

  const flushAndPause = useCallback(() => {
    timerRef.current.pause();
    emitElapsedMs(timerRef.current.getElapsedMs());
    void minigameStorage.flush();
  }, [emitElapsedMs]);

  const handleClose = useCallback(() => {
    flushAndPause();
    setExternalGameError(null);
    closeMinigames();
  }, [closeMinigames, flushAndPause]);

  const handleBackToLobby = useCallback(() => {
    flushAndPause();
    setExternalGameError(null);
    backToLobby();
  }, [backToLobby, flushAndPause]);

  const handleIncomingEvent = useCallback((event: HostEvent) => {
    setAlertState((prev) => enqueueHostEvent(prev, event, Date.now()));
  }, []);

  const bridge = useMinigameBridge(isOpen, handleClose, handleIncomingEvent);
  const roomIdRef = useRef(bridge.roomId);
  roomIdRef.current = bridge.roomId;

  const handleSaveGameState = useCallback((nextState: unknown) => {
    const gameId = activeGameIdRef.current;
    if (!gameId) return;
    minigameStorage.scheduleSave(
      roomIdRef.current,
      gameId,
      nextState,
      timerRef.current.getElapsedMs(),
    );
  }, []);

  const handleResetGameSave = useCallback(async () => {
    const gameId = activeGameIdRef.current;
    if (!gameId) return;
    await minigameStorage.deleteGameSave(roomIdRef.current, gameId);
  }, []);

  const handleReportFatalError = useCallback((err: Error) => {
    setExternalGameError(err);
  }, []);

  // 关闭覆层时重置提醒队列与暂停态，避免打开时覆写 bridge 刚派发的进行中选角/断线常驻条
  useEffect(() => {
    if (!isOpen) {
      flushAndPause();
      setAppPaused(false);
      setGamePaused(false);
      setExternalGameError(null);
      setAlertState(createAlertQueueState(Date.now()));
    }
  }, [isOpen, flushAndPause]);

  // 收到正式开局 / 房间关闭 / 被踢事件时自动落盘并关闭覆层
  useEffect(() => {
    if (isOpen && alertState.shouldCloseHost) {
      handleClose();
    }
  }, [isOpen, alertState.shouldCloseHost, handleClose]);

  // Android 返回键：局内 → 大厅 → 关闭覆层，优先级 58，绝不落到根层断连弹窗(0)
  useAndroidBack(V2_LAYERS.minigameHost, isOpen, () => {
    if (activeGameIdRef.current !== null) {
      handleBackToLobby();
      return true;
    }
    handleClose();
    return true;
  });

  // 切后台 / 页面隐藏时立即暂停计时并落盘；回前台仅更新 appPaused，统一交由 effectivePaused 效果控制启停
  useEffect(() => {
    if (!isOpen) return;

    const sub = RNAppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        setAppPaused(false);
      } else {
        setAppPaused(true);
        flushAndPause();
      }
    });

    let cleanupWeb: (() => void) | null = null;
    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined') {
      const onVis = () => {
        if (document.visibilityState === 'hidden') {
          setAppPaused(true);
          flushAndPause();
        } else {
          setAppPaused(false);
        }
      };
      const onPageHide = () => {
        setAppPaused(true);
        flushAndPause();
      };
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('pagehide', onPageHide);
      cleanupWeb = () => {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('pagehide', onPageHide);
      };
    }

    return () => {
      sub.remove();
      cleanupWeb?.();
    };
  }, [isOpen, flushAndPause]);

  // 仅通过专门的暂停/恢复效果控制计时器，绝不因暂停态变化卸载重装游戏组件
  useEffect(() => {
    if (!isOpen) return;
    if (effectivePaused) {
      timerRef.current.pause();
      emitElapsedMs(timerRef.current.getElapsedMs());
    } else if (activeGameIdRef.current) {
      timerRef.current.resume();
    }
  }, [isOpen, effectivePaused, emitElapsedMs]);

  // 加载当前游戏存档并初始化计时器
  useEffect(() => {
    const timer = timerRef.current;
    if (!isOpen || !activeGameId) {
      timer.pause();
      return;
    }
    const reg = getGameById(activeGameId);
    if (!reg) return;

    let cancelled = false;
    setExternalGameError(null);
    setGamePaused(false);
    setLoadedSave({ gameId: activeGameId, roomId: bridge.roomId, state: null, ready: false });
    timer.reset(0, false);
    emitElapsedMs(0);

    void minigameStorage
      .loadGameSave(bridge.roomId, activeGameId, reg.validateState)
      .then((envelope) => {
        if (cancelled) return;
        const initialMs = envelope?.elapsedMs ?? 0;
        timer.reset(initialMs, !effectivePausedRef.current);
        emitElapsedMs(initialMs);
        setLoadedSave({
          gameId: activeGameId,
          roomId: bridge.roomId,
          state: envelope?.state ?? null,
          ready: true,
        });
      });

    return () => {
      cancelled = true;
      timer.pause();
      void minigameStorage.flush(activeGameId);
    };
  }, [isOpen, activeGameId, bridge.roomId, gameInstanceKey, emitElapsedMs]);

  // 仅在覆层打开时以 1 秒节拍通知计时订阅者与推进横幅超时（不在顶层刷新游戏树，关闭后零定时器残留）
  useEffect(() => {
    if (!isOpen) return;
    const id = setInterval(() => {
      const now = Date.now();
      if (hasCountdownAlertRef.current) {
        setNowTick(now);
      }
      setAlertState((prev) => tickAlertQueue(prev, now));
      if (activeGameIdRef.current) {
        emitElapsedMs(timerRef.current.getElapsedMs(now));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [isOpen, emitElapsedMs]);

  // 覆层关闭时不渲染任何游戏组件或常驻视图
  if (!isOpen) return null;

  const p = getMinigamePalette(bridge.theme);
  const activeReg = activeGameId ? getGameById(activeGameId) : null;
  const persistentAlert = getActivePersistentAlert(alertState);
  hasCountdownAlertRef.current = persistentAlert?.type === 'ballotOpened';
  const banner = alertState.banner;
  const serverNowMs = bridge.serverNow();
  // 引用 nowTick 保证倒计时每秒更新
  void nowTick;
  const ballotRemainingSec =
    persistentAlert?.type === 'ballotOpened'
      ? getCountdownRemainingSeconds(persistentAlert.deadlineAt, serverNowMs)
      : null;
  const ballotUrgent =
    persistentAlert?.type === 'ballotOpened'
      ? isBallotUrgent(persistentAlert.deadlineAt, serverNowMs)
      : false;

  const handleNavigateTarget = (target: NavTarget) => {
    flushAndPause();
    bridge.onNavigate(target);
  };

  const handleBoundaryResetGame = async () => {
    await handleResetGameSave();
    setExternalGameError(null);
    setGameInstanceKey((k) => k + 1);
  };

  const handleWriteCorruptedSave = async () => {
    if (!activeGameId) return;
    await minigameStorage.writeRawForTest(bridge.roomId, activeGameId, '{corrupted-json');
  };

  const topPad = Math.max(insets.top, 12);

  return (
    <WebDialogContainer
      visible={isOpen}
      onClose={handleClose}
      accessibilityLabel="小游戏角"
      testID="minigame-host-overlay"
      accessibilityViewIsModal
      pointerEvents="auto"
      style={[
        StyleSheet.absoluteFill,
        styles.overlay,
        {
          backgroundColor: p.bg,
          zIndex: V2_LAYERS.minigameHost,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      {/* 顶部栏（仅列表页显示，进入游戏后由 GameShellHeader 承担顶栏，避免双顶栏） */}
      {!activeReg ? (
        <View
          testID="minigame-return-bar"
          style={[
            styles.returnBar,
            {
              paddingTop: topPad,
              backgroundColor: v2c.bg,
              borderBottomColor: v2c.hair,
            },
          ]}
        >
          <View style={styles.returnLeft}>
            <Text style={[styles.brandText, { color: v2c.ink, fontFamily: SONG }]}>小游戏</Text>
          </View>

          <View style={styles.returnRight}>
            {bridge.unreadTalk > 0 ? (
              <View
                testID="minigame-unread-talk-badge"
                style={[styles.unreadBadge, { backgroundColor: v2c.acc }]}
              >
                <Text style={[styles.unreadBadgeText, { color: v2c.on }]}>
                  {bridge.unreadTalk > 99 ? '99+' : String(bridge.unreadTalk)}
                </Text>
              </View>
            ) : null}
            <IconButton
              testID="minigame-return-main-btn"
              icon="x"
              label={
                bridge.unreadTalk > 0
                  ? `关闭，有 ${bridge.unreadTalk} 条未读公聊`
                  : '关闭'
              }
              size={22}
              onPress={handleClose}
            />
          </View>
        </View>
      ) : null}

      {/* 顶部提醒横幅层（zIndex = 59，高于宿主内容，低于主局弹窗 62/64） */}
      {persistentAlert || banner ? (
        <View
          testID="minigame-banner-layer"
          pointerEvents="box-none"
          style={[styles.bannerStack, { zIndex: V2_LAYERS.minigameBanner }]}
        >
          {persistentAlert ? (
            <LiveStatusRegion
              mode={persistentAlert.tone === 'urgent' ? 'alert' : 'status'}
              testID={`minigame-persistent-${persistentAlert.type}`}
              style={[
                styles.alertBar,
                persistentAlert.tone === 'urgent'
                  ? {
                      backgroundColor: ballotUrgent ? p.danger : p.dangerBg,
                      borderColor: p.danger,
                    }
                  : {
                      backgroundColor: p.warningBg,
                      borderColor: p.warning,
                    },
              ]}
            >
              <View style={styles.alertTextWrap}>
                <Text
                  style={[
                    styles.alertTitle,
                    {
                      color:
                        persistentAlert.tone === 'urgent'
                          ? ballotUrgent
                            ? p.onDanger
                            : p.dangerInk
                          : p.warningInk,
                    },
                  ]}
                >
                  {persistentAlert.title}
                  {ballotRemainingSec !== null
                    ? ` · 剩余 ${formatBannerCountdown(ballotRemainingSec)}`
                    : ''}
                </Text>
              </View>
              <View style={styles.alertActions}>
                {persistentAlert.target && persistentAlert.actionLabel ? (
                  <Pressable
                    testID="minigame-persistent-go-btn"
                    accessibilityRole="button"
                    onPress={() => handleNavigateTarget(persistentAlert.target!)}
                    style={[
                      styles.alertActionBtn,
                      {
                        backgroundColor: ballotUrgent ? p.onDanger : p.danger,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.alertActionText,
                        { color: ballotUrgent ? p.danger : p.onDanger },
                      ]}
                    >
                      {persistentAlert.actionLabel}
                    </Text>
                  </Pressable>
                ) : null}
                {persistentAlert.type !== 'disconnected' ? (
                  <Pressable
                    testID="minigame-persistent-dismiss-btn"
                    accessibilityRole="button"
                    onPress={() =>
                      setAlertState((prev) => dismissPersistentAlert(prev, persistentAlert.id))
                    }
                    style={[
                      styles.alertDismissBtn,
                      { borderColor: ballotUrgent ? p.onDanger : p.danger },
                    ]}
                  >
                    <Text
                      style={[
                        styles.alertDismissText,
                        { color: ballotUrgent ? p.onDanger : p.dangerInk },
                      ]}
                    >
                      稍后
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </LiveStatusRegion>
          ) : null}

          {banner ? (
            <LiveStatusRegion
              mode="status"
              testID={`minigame-transient-${banner.type}`}
              style={[
                styles.alertBar,
                { backgroundColor: p.infoBg, borderColor: p.infoBorder },
              ]}
            >
              <Text style={[styles.alertTitle, { color: p.ink }]}>{banner.title}</Text>
              <View style={styles.alertActions}>
                <Pressable
                  testID="minigame-banner-go-btn"
                  accessibilityRole="button"
                  onPress={() => {
                    setAlertState((prev) => dismissBanner(prev));
                    handleNavigateTarget(banner.target);
                  }}
                  style={[styles.alertActionBtn, { backgroundColor: p.accent }]}
                >
                  <Text style={[styles.alertActionText, { color: p.onAccent }]}>立即前往</Text>
                </Pressable>
                <Pressable
                  testID="minigame-banner-dismiss-btn"
                  accessibilityRole="button"
                  onPress={() => setAlertState((prev) => dismissBanner(prev))}
                  style={[styles.alertDismissBtn, { borderColor: p.cardBorder }]}
                >
                  <Text style={[styles.alertDismissText, { color: p.inkMuted }]}>忽略</Text>
                </Pressable>
              </View>
            </LiveStatusRegion>
          ) : null}
        </View>
      ) : null}

      {/* 外层 ErrorBoundary 保护整个 MiniGameHost 内容 */}
      <View style={styles.body}>
        <MiniGameErrorBoundary
          level="host"
          theme={bridge.theme}
          onReturnToMain={handleClose}
        >
          {activeReg && activeGameId ? (
            <MiniGameErrorBoundary
              key={`${activeGameId}:${gameInstanceKey}`}
              level="game"
              theme={bridge.theme}
              gameId={activeGameId}
              breaker={breaker}
              externalError={externalGameError}
              onCrashRecorded={() => {
                timerRef.current.pause();
                notifyBreakerUpdated();
              }}
              onResetGame={handleBoundaryResetGame}
              onReturnToLobby={handleBackToLobby}
              onReturnToMain={handleClose}
            >
              {loadedSave.ready &&
              loadedSave.gameId === activeGameId &&
              loadedSave.roomId === bridge.roomId ? (
                <MinigameElapsedContext.Provider value={elapsedStoreRef.current}>
                  <activeReg.Component
                    theme={bridge.theme}
                    roomId={bridge.roomId}
                    paused={appPaused}
                    elapsedMs={elapsedMsRef.current}
                    initialState={loadedSave.state}
                    onSaveState={handleSaveGameState}
                    onResetSavedState={handleResetGameSave}
                    onResetTimer={handleResetTimer}
                    onSetTimerPaused={handleSetTimerPaused}
                    onExitToLobby={handleBackToLobby}
                    onReturnToMain={handleClose}
                    onReportFatalError={handleReportFatalError}
                    onSimulateHostEvent={
                      activeGameId === 'devDummy' ? handleIncomingEvent : undefined
                    }
                    onWriteRawCorruptedSave={
                      activeGameId === 'devDummy' ? handleWriteCorruptedSave : undefined
                    }
                  />
                </MinigameElapsedContext.Provider>
              ) : (
                <View style={styles.loadingWrap}>
                  <Text style={[styles.loadingText, { color: p.inkMuted }]}>正在恢复残局…</Text>
                </View>
              )}
            </MiniGameErrorBoundary>
          ) : (
            <MiniGameLobby
              theme={bridge.theme}
              isGameTripped={isGameTripped}
              onSelectGame={(id) => {
                setExternalGameError(null);
                selectGame(id);
              }}
              onClose={handleClose}
            />
          )}
        </MiniGameErrorBoundary>
      </View>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  returnBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 12,
  },
  returnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  returnRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandText: {
    fontSize: 22,
    fontWeight: '600',
  },
  brandMeta: {
    fontSize: 12,
  },
  returnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  returnBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  bannerStack: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 8,
  },
  alertBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    gap: 12,
    flexWrap: 'wrap',
  },
  alertTextWrap: {
    flex: 1,
    minWidth: 180,
  },
  alertTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  alertActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  alertActionBtn: {
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  alertDismissBtn: {
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertDismissText: {
    fontSize: 12,
    fontWeight: '600',
  },
  body: {
    flex: 1,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    fontSize: 14,
  },
});
