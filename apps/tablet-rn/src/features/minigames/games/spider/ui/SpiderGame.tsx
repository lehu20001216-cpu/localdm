import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { useAndroidBack } from '../../../../../components/androidSystemUi';
import { V2_LAYERS } from '../../../../../v2/layers';
import { safeDispatch, safeTimeout } from '../../../host/safeDispatch';
import { safeHaptics } from '../../../host/safeHaptics';
import { formatElapsedTime } from '../../../host/timer';
import { GameShellHeader } from '../../../shared/GameShellHeader';
import { getMinigamePalette } from '../../../shared/palette';
import type { GameProps } from '../../../types';
import {
  canDeal,
  canDropOn,
  canPickUp,
  canUndo,
  COLUMN_COUNT,
  COMPLETED_RUNS_TO_WIN,
  createSpiderState,
  DEAL_SIZE,
  deserializeSpiderState,
  getHints,
  resolveSmartTap,
  serializeSpiderState,
  spiderReducer,
  type Rank,
  type SerializedSpiderState,
  type SpiderAction,
  type SpiderHint,
  type SpiderState,
  type SuitMode,
} from '../core';
import { computeSpiderLayout, SPIDER_BOARD_MARGIN } from './layout';
import { SUIT_LABELS, SuitSvg } from './SuitSvg';

const SUIT_MODES: readonly { mode: SuitMode; label: string }[] = [
  { mode: 1, label: '1 花色' },
  { mode: 2, label: '2 花色' },
  { mode: 4, label: '4 花色' },
];

function rankLabel(rank: Rank): string {
  switch (rank) {
    case 1:
      return 'A';
    case 11:
      return 'J';
    case 12:
      return 'Q';
    case 13:
      return 'K';
    default:
      return String(rank);
  }
}

interface PendingSelection {
  fromCol: number;
  cardIndex: number;
  targets: readonly number[];
}

interface DragSession {
  fromCol: number;
  cardIndex: number;
  dx: number;
  dy: number;
  hoverTargetCol: number | null;
}

type ConfirmAction =
  | { kind: 'suitMode'; mode: SuitMode }
  | { kind: 'replay' }
  | { kind: 'newGame' };

export function SpiderGame({
  theme,
  paused,
  elapsedMs,
  initialState,
  onSaveState,
  onResetSavedState,
  onResetTimer,
  onSetTimerPaused,
  onExitToLobby,
  onReturnToMain,
  onReportFatalError,
}: GameProps<SerializedSpiderState>) {
  const palette = getMinigamePalette(theme);
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();

  const [state, setState] = useState<SpiderState>(() => {
    const restored = initialState ? deserializeSpiderState(initialState) : null;
    return restored ?? createSpiderState(1, Math.random);
  });

  const [selection, setSelection] = useState<PendingSelection | null>(null);
  const [hintIndex, setHintIndex] = useState<number>(0);
  const [activeHint, setActiveHint] = useState<SpiderHint | null>(null);
  const [dragSession, setDragSession] = useState<DragSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualPaused, setManualPaused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const pausedRef = useRef(paused || manualPaused);
  pausedRef.current = paused || manualPaused;

  const noticeTimerRef = useRef<(() => void) | null>(null);
  const dragOriginRef = useRef<{ fromCol: number; cardIndex: number; startedAt: number } | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  dragSessionRef.current = dragSession;

  const clearNoticeTimer = useCallback(() => {
    noticeTimerRef.current?.();
    noticeTimerRef.current = null;
  }, []);

  useEffect(() => clearNoticeTimer, [clearNoticeTimer]);

  const showNotice = useCallback(
    (msg: string) => {
      clearNoticeTimer();
      setNotice(msg);
      noticeTimerRef.current = safeTimeout(
        () => {
          noticeTimerRef.current = null;
          setNotice(null);
        },
        2600,
        onReportFatalError,
      );
    },
    [clearNoticeTimer, onReportFatalError],
  );

  const isPlaying = state.status === 'playing';
  const isWon = state.status === 'won';
  const isEffectivePaused = paused || manualPaused;
  const dealCheck = useMemo(() => canDeal(state), [state]);
  const remainingDeals = Math.floor(state.stock.length / DEAL_SIZE);

  useEffect(() => {
    const shouldPauseTimer = state.status !== 'playing' || manualPaused;
    onSetTimerPaused?.(shouldPauseTimer);
  }, [state.status, manualPaused, onSetTimerPaused]);

  useAndroidBack(V2_LAYERS.minigameBanner, helpOpen, () => {
    setHelpOpen(false);
    return true;
  });

  const layout = useMemo(
    () =>
      computeSpiderLayout({
        viewportWidth,
        viewportHeight,
        columns: state.columns,
        faceUp: state.faceUp,
      }),
    [viewportWidth, viewportHeight, state.columns, state.faceUp],
  );

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const commitState = useCallback(
    (next: SpiderState, feedbackMsg?: string) => {
      const prev = stateRef.current;
      stateRef.current = next;
      setState(next);
      setSelection(null);
      setActiveHint(null);
      setHintIndex(0);
      setDragSession(null);
      onSaveState(serializeSpiderState(next));

      if (feedbackMsg) {
        showNotice(feedbackMsg);
      } else if (next.lastNotice) {
        showNotice(next.lastNotice);
      }

      if (next.status === 'won' && prev.status !== 'won') {
        safeHaptics('success');
      } else if (next.completed.length > prev.completed.length) {
        safeHaptics('success');
      } else {
        safeHaptics('selection');
      }
    },
    [onSaveState, showNotice],
  );

  const dispatchAction = useCallback(
    (action: SpiderAction, feedbackMsg?: string) => {
      const prev = stateRef.current;
      const res = safeDispatch(() => spiderReducer(prev, action, Math.random), onReportFatalError);
      if (!res.ok) return;
      const next = res.value;
      if (next === prev) return;
      commitState(next, feedbackMsg);
    },
    [commitState, onReportFatalError],
  );

  const startFreshOrReplay = useCallback(
    (action: { type: 'NEW_GAME'; suitMode?: SuitMode } | { type: 'REPLAY' }) => {
      const res = safeDispatch(
        () => spiderReducer(stateRef.current, action, Math.random),
        onReportFatalError,
      );
      if (!res.ok) return;
      const fresh = res.value;
      stateRef.current = fresh;
      setState(fresh);
      setSelection(null);
      setActiveHint(null);
      setHintIndex(0);
      setDragSession(null);
      setConfirmAction(null);
      setManualPaused(false);
      clearNoticeTimer();
      setNotice(action.type === 'REPLAY' ? '已重置为本局初始牌序' : null);

      onSetTimerPaused?.(false);
      onResetTimer();
      void onResetSavedState()
        .then(() => {
          if (stateRef.current === fresh) {
            onSaveState(serializeSpiderState(fresh));
          }
        })
        .catch(() => {});
      safeHaptics('selection');
    },
    [clearNoticeTimer, onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused],
  );

  const handleDeal = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    const check = canDeal(stateRef.current);
    if (!check.ok) {
      showNotice(check.reason);
      safeHaptics('warning');
      return;
    }
    dispatchAction({ type: 'DEAL' }, '已发出 10 张新牌');
  }, [dispatchAction, showNotice]);

  const handleUndo = useCallback(() => {
    if (pausedRef.current || !canUndo(stateRef.current)) return;
    dispatchAction({ type: 'UNDO' }, `已撤销上一步（剩余可撤 ${stateRef.current.undoStack.length - 1} 步）`);
  }, [dispatchAction]);

  const handleHint = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    const res = safeDispatch(() => getHints(stateRef.current), onReportFatalError);
    if (!res.ok) return;
    const hints = res.value;
    if (hints.length === 0) {
      showNotice('当前没有可推荐的移动或发牌操作，可尝试撤销或重玩本局');
      safeHaptics('warning');
      return;
    }
    const idx = hintIndex % hints.length;
    const chosen = hints[idx] ?? null;
    setActiveHint(chosen);
    setHintIndex((idx + 1) % hints.length);
    setSelection(null);
    if (chosen?.kind === 'deal') {
      showNotice('提示：当前无可移动牌组，请点击发牌区发新牌');
    } else if (chosen?.kind === 'move') {
      showNotice(`提示 ${idx + 1}/${hints.length}：可将第 ${chosen.fromCol + 1} 列移动至第 ${chosen.toCol + 1} 列`);
    }
    safeHaptics('light');
  }, [hintIndex, onReportFatalError, showNotice]);

  const handleCardPress = useCallback(
    (colIndex: number, cardIndex: number) => {
      if (pausedRef.current || stateRef.current.status !== 'playing') return;

      // 若当前正处于多落点二选一状态，点击高亮目标列任意位置即可落牌
      if (selection) {
        if (selection.targets.includes(colIndex)) {
          dispatchAction({
            type: 'MOVE',
            fromCol: selection.fromCol,
            cardIndex: selection.cardIndex,
            toCol: colIndex,
          });
          return;
        }
        if (selection.fromCol === colIndex && selection.cardIndex === cardIndex) {
          setSelection(null);
          return;
        }
      }

      const res = safeDispatch(
        () => resolveSmartTap(stateRef.current, colIndex, cardIndex),
        onReportFatalError,
      );
      if (!res.ok) return;
      const tapResult = res.value;
      if (tapResult.kind === 'invalid') {
        setSelection(null);
        safeHaptics('warning');
        return;
      }
      if (tapResult.kind === 'move') {
        commitState(tapResult.nextState);
        return;
      }
      // 多个合法落点：高亮所有可选目标列，绝不替玩家决定
      setActiveHint(null);
      setSelection({
        fromCol: colIndex,
        cardIndex,
        targets: tapResult.targets,
      });
      showNotice(`发现 ${tapResult.targets.length} 个合法落点，请点击高亮目标列确认`);
      safeHaptics('selection');
    },
    [commitState, dispatchAction, onReportFatalError, selection, showNotice],
  );

  const handleColumnSlotPress = useCallback(
    (colIndex: number) => {
      if (pausedRef.current || stateRef.current.status !== 'playing') return;
      if (selection && selection.targets.includes(colIndex)) {
        dispatchAction({
          type: 'MOVE',
          fromCol: selection.fromCol,
          cardIndex: selection.cardIndex,
          toCol: colIndex,
        });
      } else {
        setSelection(null);
      }
    },
    [dispatchAction, selection],
  );

  const handleRequestSuitMode = useCallback(
    (mode: SuitMode) => {
      if (mode === stateRef.current.suitMode) {
        setConfirmAction(null);
        return;
      }
      if (stateRef.current.status === 'playing' && stateRef.current.moves > 0) {
        setConfirmAction({ kind: 'suitMode', mode });
      } else {
        startFreshOrReplay({ type: 'NEW_GAME', suitMode: mode });
      }
    },
    [startFreshOrReplay],
  );

  const handleRequestReplay = useCallback(() => {
    if (stateRef.current.status === 'playing' && stateRef.current.moves > 0) {
      setConfirmAction({ kind: 'replay' });
    } else {
      startFreshOrReplay({ type: 'REPLAY' });
    }
  }, [startFreshOrReplay]);

  const handleRequestNewGame = useCallback(() => {
    if (stateRef.current.status === 'playing' && stateRef.current.moves > 0) {
      setConfirmAction({ kind: 'newGame' });
    } else {
      startFreshOrReplay({ type: 'NEW_GAME', suitMode: stateRef.current.suitMode });
    }
  }, [startFreshOrReplay]);

  const handleTogglePause = useCallback(() => {
    if (stateRef.current.status !== 'playing') return;
    setManualPaused((prev) => !prev);
    safeHaptics('selection');
  }, []);

  const findNearestLegalDropCol = useCallback((fromCol: number, cardIndex: number, dx: number): number | null => {
    const step = layoutRef.current.cardWidth + layoutRef.current.columnGap;
    if (step <= 0) return null;
    const targetFloat = fromCol + dx / step;
    const clampedTarget = Math.max(0, Math.min(COLUMN_COUNT - 1, Math.round(targetFloat)));

    let bestCol: number | null = null;
    let bestDist = Infinity;
    for (let c = 0; c < COLUMN_COUNT; c += 1) {
      if (c === fromCol) continue;
      if (!canDropOn(stateRef.current, fromCol, cardIndex, c)) continue;
      const dist = Math.abs(c - targetFloat);
      if (dist <= 1.25 && dist < bestDist) {
        bestDist = dist;
        bestCol = c;
      }
    }
    if (bestCol !== null) return bestCol;
    if (clampedTarget !== fromCol && canDropOn(stateRef.current, fromCol, cardIndex, clampedTarget)) {
      return clampedTarget;
    }
    return null;
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gestureState) => {
          if (pausedRef.current || stateRef.current.status !== 'playing') return false;
          const origin = dragOriginRef.current;
          if (!origin) return false;
          if (!canPickUp(stateRef.current, origin.fromCol, origin.cardIndex)) return false;

          // 纵向滚动激活时，要求长按 200ms 起手，防止与滚动手势冲突
          const holdRequired = layoutRef.current.dragHoldMs;
          if (holdRequired > 0 && Date.now() - origin.startedAt < holdRequired) {
            return false;
          }
          return Math.hypot(gestureState.dx, gestureState.dy) >= 12;
        },
        onPanResponderMove: (_evt, gestureState) => {
          const origin = dragOriginRef.current;
          if (!origin) return;
          const hoverTargetCol = findNearestLegalDropCol(origin.fromCol, origin.cardIndex, gestureState.dx);
          setDragSession({
            fromCol: origin.fromCol,
            cardIndex: origin.cardIndex,
            dx: gestureState.dx,
            dy: gestureState.dy,
            hoverTargetCol,
          });
        },
        onPanResponderRelease: (_evt, gestureState) => {
          const origin = dragOriginRef.current;
          dragOriginRef.current = null;
          setDragSession(null);
          if (!origin || pausedRef.current) return;

          const dropCol = findNearestLegalDropCol(origin.fromCol, origin.cardIndex, gestureState.dx);
          if (dropCol !== null) {
            dispatchAction({
              type: 'MOVE',
              fromCol: origin.fromCol,
              cardIndex: origin.cardIndex,
              toCol: dropCol,
            });
          } else {
            // 非合法目标：弹回原位
            safeHaptics('warning');
          }
        },
        onPanResponderTerminate: () => {
          dragOriginRef.current = null;
          setDragSession(null);
        },
      }),
    [dispatchAction, findNearestLegalDropCol],
  );

  const webBoardStyle =
    Platform.OS === 'web'
      ? ({
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          touchAction: layout.needsVerticalScroll ? 'pan-y' : 'none',
        } as unknown as ViewStyle)
      : null;

  return (
    <View testID="spider-game" style={[styles.root, { backgroundColor: palette.bg }]}>
      <GameShellHeader
        title={`蜘蛛纸牌 · ${state.suitMode}花色`}
        theme={theme}
        elapsedMs={elapsedMs}
        paused={isEffectivePaused}
        requireResetConfirm={isPlaying && state.moves > 0}
        canPause={isPlaying}
        onTogglePause={handleTogglePause}
        onOpenHelp={() => setHelpOpen(true)}
        onExitToLobby={onExitToLobby}
        onResetGame={() => startFreshOrReplay({ type: 'NEW_GAME', suitMode: stateRef.current.suitMode })}
        onReturnToMain={onReturnToMain}
      />

      {/* 顶部工具条：花色档位、收组进度、步数、发牌堆、撤销、提示、重玩/新局 */}
      <View
        style={[
          styles.toolbar,
          { backgroundColor: palette.surface, borderBottomColor: palette.cardBorder },
        ]}
      >
        <View
          style={styles.toolbarGroup}
          accessibilityRole="tablist"
          accessibilityLabel="花色档位"
        >
          {SUIT_MODES.map((item) => {
            const active = state.suitMode === item.mode;
            return (
              <Pressable
                key={item.mode}
                testID={`spider-suit-mode-${item.mode}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => handleRequestSuitMode(item.mode)}
                style={[
                  styles.chipBtn,
                  {
                    backgroundColor: active ? palette.accent : palette.surfaceElevated,
                    borderColor: active ? palette.accent : palette.cardBorder,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? palette.onAccent : palette.ink },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.toolbarGroup}>
          <View style={[styles.statPill, { backgroundColor: palette.badgeBg }]}>
            <Text testID="spider-completed-count" style={[styles.statText, { color: palette.badgeInk }]}>
              已收组 {state.completed.length}/{COMPLETED_RUNS_TO_WIN}
            </Text>
          </View>
          <View style={[styles.statPill, { backgroundColor: palette.badgeBg }]}>
            <Text testID="spider-moves-count" style={[styles.statText, { color: palette.badgeInk }]}>
              步数 {state.moves}
            </Text>
          </View>
        </View>

        <View style={styles.toolbarGroup}>
          <Pressable
            testID="spider-deal-btn"
            accessibilityRole="button"
            accessibilityLabel={`发牌，剩余 ${remainingDeals} 次`}
            accessibilityState={{ disabled: isEffectivePaused || remainingDeals === 0 || isWon }}
            disabled={isEffectivePaused || remainingDeals === 0 || isWon}
            onPress={handleDeal}
            style={[
              styles.actionBtn,
              {
                backgroundColor:
                  activeHint?.kind === 'deal'
                    ? palette.spiderHintBg
                    : dealCheck.ok
                      ? palette.accent
                      : palette.surfaceElevated,
                borderColor:
                  activeHint?.kind === 'deal'
                    ? palette.spiderHintBorder
                    : dealCheck.ok
                      ? palette.accent
                      : palette.cardBorder,
                borderWidth: activeHint?.kind === 'deal' ? 2 : 1,
                opacity: isEffectivePaused || remainingDeals === 0 || isWon ? 0.5 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.actionText,
                {
                  color:
                    activeHint?.kind === 'deal'
                      ? palette.warningInk
                      : dealCheck.ok
                        ? palette.onAccent
                        : palette.inkMuted,
                },
              ]}
            >
              发牌 ({remainingDeals})
            </Text>
          </Pressable>

          <Pressable
            testID="spider-undo-btn"
            accessibilityRole="button"
            accessibilityState={{ disabled: isEffectivePaused || !canUndo(state) }}
            disabled={isEffectivePaused || !canUndo(state)}
            onPress={handleUndo}
            style={[
              styles.actionBtn,
              {
                backgroundColor: palette.surfaceElevated,
                borderColor: palette.cardBorder,
                opacity: !isEffectivePaused && canUndo(state) ? 1 : 0.45,
              },
            ]}
          >
            <Text style={[styles.actionText, { color: palette.ink }]}>
              撤销 ({state.undoStack.length})
            </Text>
          </Pressable>

          <Pressable
            testID="spider-hint-btn"
            accessibilityRole="button"
            accessibilityState={{ disabled: isEffectivePaused || !isPlaying }}
            disabled={isEffectivePaused || !isPlaying}
            onPress={handleHint}
            style={[
              styles.actionBtn,
              {
                backgroundColor: palette.surfaceElevated,
                borderColor: palette.cardBorder,
                opacity: !isEffectivePaused && isPlaying ? 1 : 0.45,
              },
            ]}
          >
            <Text style={[styles.actionText, { color: palette.ink }]}>提示</Text>
          </Pressable>

          <Pressable
            testID="spider-replay-btn"
            accessibilityRole="button"
            onPress={handleRequestReplay}
            style={[
              styles.actionBtn,
              { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder },
            ]}
          >
            <Text style={[styles.actionText, { color: palette.ink }]}>重玩本局</Text>
          </Pressable>

          <Pressable
            testID="spider-newgame-btn"
            accessibilityRole="button"
            onPress={handleRequestNewGame}
            style={[
              styles.actionBtn,
              { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder },
            ]}
          >
            <Text style={[styles.actionText, { color: palette.ink }]}>新开一局</Text>
          </Pressable>
        </View>
      </View>

      {/* 二次确认条 */}
      {confirmAction ? (
        <View
          testID="spider-confirm-box"
          style={[
            styles.confirmBar,
            { backgroundColor: palette.warningBg, borderBottomColor: palette.warning },
          ]}
        >
          <Text style={[styles.confirmText, { color: palette.warningInk }]}>
            {confirmAction.kind === 'suitMode'
              ? `切换至「${confirmAction.mode} 花色」将新开一局，确认吗？`
              : confirmAction.kind === 'replay'
                ? '确认重玩本局（恢复同一副牌序初始局面）吗？'
                : '确认放弃当前进度并新开一局吗？'}
          </Text>
          <View style={styles.confirmActions}>
            <Pressable
              testID="spider-confirm-yes"
              accessibilityRole="button"
              onPress={() => {
                if (confirmAction.kind === 'suitMode') {
                  startFreshOrReplay({ type: 'NEW_GAME', suitMode: confirmAction.mode });
                } else if (confirmAction.kind === 'replay') {
                  startFreshOrReplay({ type: 'REPLAY' });
                } else {
                  startFreshOrReplay({ type: 'NEW_GAME', suitMode: stateRef.current.suitMode });
                }
              }}
              style={[styles.smallBtn, { backgroundColor: palette.danger }]}
            >
              <Text style={[styles.smallBtnText, { color: '#FFFFFF' }]}>确认</Text>
            </Pressable>
            <Pressable
              testID="spider-confirm-no"
              accessibilityRole="button"
              onPress={() => setConfirmAction(null)}
              style={[
                styles.smallBtn,
                { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder, borderWidth: 1 },
              ]}
            >
              <Text style={[styles.smallBtnText, { color: palette.ink }]}>取消</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* 胜利横幅 */}
      {isWon ? (
        <View
          testID="spider-banner-won"
          style={[
            styles.resultBanner,
            { backgroundColor: palette.successBg, borderBottomColor: palette.success },
          ]}
        >
          <Text style={[styles.resultTitle, { color: palette.success }]}>
            收满 8 组获胜！用时 {formatElapsedTime(elapsedMs)} · 共 {state.moves} 步
          </Text>
          <Pressable
            testID="spider-play-again-btn"
            accessibilityRole="button"
            onPress={() => startFreshOrReplay({ type: 'NEW_GAME', suitMode: stateRef.current.suitMode })}
            style={[styles.smallBtn, { backgroundColor: palette.success }]}
          >
            <Text style={[styles.smallBtnText, { color: '#FFFFFF' }]}>再来一局</Text>
          </Pressable>
        </View>
      ) : null}

      {/* 状态提示条 */}
      {notice && !isWon ? (
        <View
          testID="spider-notice-bar"
          style={[
            styles.noticeBar,
            { backgroundColor: palette.infoBg, borderBottomColor: palette.infoBorder },
          ]}
        >
          <Text style={[styles.noticeText, { color: palette.ink }]}>{notice}</Text>
        </View>
      ) : null}

      {/* 10 列牌桌区域（支持点空白取消选中、长列压缩与纵向滚动） */}
      <View style={[styles.tableArea, { backgroundColor: palette.spiderFeltBg }]}>
        <ScrollView
          testID="spider-table-scroll"
          scrollEnabled={layout.needsVerticalScroll && dragSession === null}
          showsVerticalScrollIndicator={layout.needsVerticalScroll}
          contentContainerStyle={[
            styles.tableScrollContent,
            { padding: SPIDER_BOARD_MARGIN },
          ]}
        >
          <View
            {...panResponder.panHandlers}
            style={[
              styles.columnsRow,
              webBoardStyle,
              {
                gap: layout.columnGap,
                minHeight: Math.max(layout.availableTableHeight, layout.maxColumnHeight + 16),
              },
            ]}
          >
            <Pressable
              testID="spider-table-backdrop"
              accessibilityLabel="取消选中"
              onPress={() => {
                if (selection) setSelection(null);
              }}
              style={StyleSheet.absoluteFill}
            />
            {Array.from({ length: COLUMN_COUNT }, (_, colIdx) => {
              const colCards = state.columns[colIdx] ?? [];
              const colMetric = layout.columnMetrics[colIdx]!;
              const isSelectionTarget = selection?.targets.includes(colIdx) ?? false;
              const isHintTarget = activeHint?.kind === 'move' && activeHint.toCol === colIdx;
              const isDragHoverTarget = dragSession?.hoverTargetCol === colIdx;

              let currentTop = 0;
              const cardTops: number[] = [];
              for (let i = 0; i < colCards.length; i += 1) {
                cardTops.push(currentTop);
                const id = colCards[i];
                const isUp = id !== undefined && Boolean(state.faceUp[id]);
                currentTop += isUp ? colMetric.faceUpGap : colMetric.faceDownGap;
              }

              return (
                <View
                  key={`sp-col-${colIdx}`}
                  testID={`spider-col-${colIdx}`}
                  style={[
                    styles.column,
                    {
                      width: layout.cardWidth,
                      minHeight: Math.max(layout.cardHeight, colMetric.totalHeight + 8),
                    },
                  ]}
                >
                  {/* 空列槽位 / 目标高亮槽 */}
                  <Pressable
                    testID={`spider-col-slot-${colIdx}`}
                    accessibilityRole="button"
                    accessibilityLabel={`第 ${colIdx + 1} 列${colCards.length === 0 ? '，空列' : ''}${isSelectionTarget ? '，可选落点' : ''}`}
                    onPress={() => handleColumnSlotPress(colIdx)}
                    style={[
                      styles.emptySlot,
                      {
                        width: layout.cardWidth,
                        height: layout.cardHeight,
                        backgroundColor:
                          isSelectionTarget || isDragHoverTarget
                            ? palette.spiderTargetBg
                            : isHintTarget
                              ? palette.spiderHintBg
                              : palette.spiderColumnSlotBg,
                        borderColor:
                          isSelectionTarget || isDragHoverTarget
                            ? palette.spiderTargetBorder
                            : isHintTarget
                              ? palette.spiderHintBorder
                              : palette.cardBorder,
                        borderWidth: isSelectionTarget || isHintTarget || isDragHoverTarget ? 2 : 1,
                      },
                    ]}
                  />

                  {colCards.map((cardId, cardIndex) => {
                    const card = state.cards[cardId];
                    if (!card) return null;
                    const faceUp = Boolean(state.faceUp[cardId]);
                    const top = cardTops[cardIndex] ?? 0;
                    const isRed = card.suit === 'hearts' || card.suit === 'diamonds';
                    const suitColor = isRed ? palette.spiderRedSuit : palette.spiderBlackSuit;
                    const isSelectedCard =
                      selection !== null &&
                      selection.fromCol === colIdx &&
                      cardIndex >= selection.cardIndex;
                    const isHintSource =
                      activeHint?.kind === 'move' &&
                      activeHint.fromCol === colIdx &&
                      cardIndex >= activeHint.cardIndex;
                    const isDraggingCard =
                      dragSession !== null &&
                      dragSession.fromCol === colIdx &&
                      cardIndex >= dragSession.cardIndex;
                    const isTopOfTargetCol =
                      cardIndex === colCards.length - 1 &&
                      (isSelectionTarget || isHintTarget || isDragHoverTarget);

                    const borderColor = isSelectedCard
                      ? palette.spiderSelectedBorder
                      : isHintSource || (isTopOfTargetCol && isHintTarget)
                        ? palette.spiderHintBorder
                        : isTopOfTargetCol && (isSelectionTarget || isDragHoverTarget)
                          ? palette.spiderTargetBorder
                          : faceUp
                            ? palette.spiderCardFaceBorder
                            : palette.spiderCardBackPattern;

                    const borderWidth =
                      isSelectedCard || isHintSource || isTopOfTargetCol ? 2.5 : 1;

                    return (
                      <Pressable
                        key={`card-${cardId}`}
                        testID={`spider-card-${colIdx}-${cardIndex}`}
                        accessibilityRole="button"
                        accessibilityLabel={
                          faceUp
                            ? `第 ${colIdx + 1} 列第 ${cardIndex + 1} 张，${SUIT_LABELS[card.suit]} ${rankLabel(card.rank)}`
                            : `第 ${colIdx + 1} 列第 ${cardIndex + 1} 张，暗牌`
                        }
                        onPressIn={() => {
                          if (faceUp && !pausedRef.current && stateRef.current.status === 'playing') {
                            dragOriginRef.current = {
                              fromCol: colIdx,
                              cardIndex,
                              startedAt: Date.now(),
                            };
                          } else {
                            dragOriginRef.current = null;
                          }
                        }}
                        onPress={() => handleCardPress(colIdx, cardIndex)}
                        style={[
                          styles.card,
                          {
                            top,
                            width: layout.cardWidth,
                            height: layout.cardHeight,
                            backgroundColor: faceUp ? palette.spiderCardFaceBg : palette.spiderCardBackBg,
                            borderColor,
                            borderWidth,
                            zIndex: isDraggingCard ? 50 + cardIndex : cardIndex + 1,
                            // 始终给数组：iOS 新架构下 transform 从数组变 undefined 会被当 null 处理而崩溃
                            transform: [
                              { translateX: isDraggingCard ? dragSession.dx : 0 },
                              { translateY: isDraggingCard ? dragSession.dy : 0 },
                            ],
                          },
                        ]}
                      >
                        {faceUp ? (
                          <>
                            <View style={styles.cardCorner}>
                              <Text
                                selectable={false}
                                style={[
                                  styles.cardRank,
                                  {
                                    color: suitColor,
                                    fontSize: Math.max(12, Math.round(layout.cardWidth * 0.2)),
                                  },
                                ]}
                              >
                                {rankLabel(card.rank)}
                              </Text>
                              <SuitSvg
                                suit={card.suit}
                                size={Math.max(11, Math.round(layout.cardWidth * 0.19))}
                                color={suitColor}
                              />
                            </View>
                            <View style={styles.cardCenterSuit}>
                              <SuitSvg
                                suit={card.suit}
                                size={Math.max(18, Math.round(layout.cardWidth * 0.38))}
                                color={suitColor}
                              />
                            </View>
                          </>
                        ) : (
                          <View
                            style={[
                              styles.cardBackInner,
                              { borderColor: palette.spiderCardBackPattern },
                            ]}
                          />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              );
            })}
          </View>
        </ScrollView>

        {isEffectivePaused && isPlaying ? (
          <View
            testID="spider-pause-overlay"
            style={[styles.pauseOverlay, { backgroundColor: palette.scrim }]}
          >
            <View
              style={[
                styles.modalCard,
                { backgroundColor: palette.surface, borderColor: palette.cardBorder },
              ]}
            >
              <Text style={[styles.modalTitle, { color: palette.ink }]}>游戏已暂停</Text>
              <Text style={[styles.modalBody, { color: palette.inkMuted }]}>
                计时已暂停，牌桌已遮挡。随时点击继续返回本局。
              </Text>
              {manualPaused ? (
                <Pressable
                  testID="spider-resume-btn"
                  accessibilityRole="button"
                  onPress={handleTogglePause}
                  style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
                >
                  <Text style={[styles.primaryBtnText, { color: palette.onAccent }]}>继续游戏</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      {helpOpen ? (
        <View
          testID="spider-help-modal"
          style={[styles.helpBackdrop, { backgroundColor: palette.scrim }]}
        >
          <View
            style={[
              styles.modalCard,
              styles.helpCard,
              { backgroundColor: palette.surface, borderColor: palette.cardBorder },
            ]}
          >
            <Text style={[styles.modalTitle, { color: palette.ink }]}>蜘蛛纸牌玩法说明</Text>
            <Text style={[styles.modalBody, { color: palette.inkMuted }]}>
              • 移动规则：仅同花色且点数连续递减的一组明牌可整体移动；可落在大 1 点的任意花色牌上，或移入空列。{'\n'}
              • 自动收组：同一列底部拼成同花色 K 到 A 的完整 13 张序列将自动收走并翻开下方暗牌，收满 8 组即获胜。{'\n'}
              • 发牌限制：每次发牌向 10 列各发 1 张（共 5 次）；存在空列时不能发牌，需先填满空列。{'\n'}
              • 智能点选与拖拽：点选合法牌组时，若只有 1 个落点会直接移动；若有多个落点会高亮所有候选列供选择，点空白处取消。也可拖动牌组落入目标列（牌列较长开启滚动时，长按 0.2 秒即可起手拖拽）。{'\n'}
              • 撤销与重玩：支持最多 80 步撤销（含发牌、收组与翻牌还原），并可「重玩本局」复现同一副牌序。
            </Text>
            <Pressable
              testID="spider-help-close-btn"
              accessibilityRole="button"
              onPress={() => setHelpOpen(false)}
              style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
            >
              <Text style={[styles.primaryBtnText, { color: palette.onAccent }]}>知道了</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
    flexWrap: 'wrap',
  },
  toolbarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  chipBtn: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  statPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  actionBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  confirmBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 10,
    flexWrap: 'wrap',
  },
  confirmText: {
    fontSize: 12,
    fontWeight: '700',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
  },
  resultBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    gap: 12,
    flexWrap: 'wrap',
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  noticeBar: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  noticeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  smallBtn: {
    minHeight: 30,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tableArea: {
    flex: 1,
    position: 'relative',
  },
  tableScrollContent: {
    flexGrow: 1,
  },
  columnsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  column: {
    position: 'relative',
  },
  emptySlot: {
    borderRadius: 8,
    borderStyle: 'dashed',
  },
  card: {
    position: 'absolute',
    left: 0,
    borderRadius: 8,
    padding: 4,
    justifyContent: 'space-between',
  },
  cardCorner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  cardRank: {
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cardCenterSuit: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBackInner: {
    flex: 1,
    borderRadius: 5,
    borderWidth: 1.5,
    margin: 2,
  },
  pauseOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  helpBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  helpCard: {
    maxWidth: 520,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalBody: {
    fontSize: 13,
    lineHeight: 22,
  },
  primaryBtn: {
    minHeight: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
