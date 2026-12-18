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
  BOARD_COLS,
  BOARD_ROWS,
  createMatch3State,
  deserializeMatch3State,
  isInBounds,
  match3Reducer,
  toPersistedMatch3State,
  type Board,
  type CellPos,
  type Match3Action,
  type Match3PersistedState,
  type Match3State,
  type SwapResolution,
} from '../core';
import { computeMatch3Layout, MATCH3_BOARD_MARGIN } from './layout';
import { Match3PieceSvg, PIECE_SHAPE_LABELS } from './Match3PieceSvg';

const STEP_CLEAR_MS = 160;
const STEP_REFILL_MS = 160;
const INVALID_BOUNCE_MS = 220;
const SWIPE_THRESHOLD_PX = 20;

function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export function Match3Game({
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
}: GameProps<Match3PersistedState>) {
  const palette = getMinigamePalette(theme);
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();

  const [state, setState] = useState<Match3State>(() => {
    const restored = initialState ? deserializeMatch3State(initialState) : null;
    return restored ?? createMatch3State(Math.random);
  });

  // 动画帧展示用的棋盘：正常态与 state.board 一致；连锁动画播放期间分步展示
  const [displayBoard, setDisplayBoard] = useState<Board>(() => state.board);
  const [clearingKeys, setClearingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [invalidKeys, setInvalidKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [animating, setAnimating] = useState(false);
  const [cascadeBanner, setCascadeBanner] = useState<string | null>(null);
  const [manualPaused, setManualPaused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [isSwiping, setIsSwiping] = useState(false);

  const stateRef = useRef(state);
  stateRef.current = state;
  const animatingRef = useRef(animating);
  animatingRef.current = animating;
  const pausedRef = useRef(paused || manualPaused);
  pausedRef.current = paused || manualPaused;

  const activeTimersRef = useRef<Array<() => void>>([]);
  const swipeOriginRef = useRef<CellPos | null>(null);
  const swipingRef = useRef(false);
  const panActiveRef = useRef(false);

  const setSwipingActive = useCallback((active: boolean) => {
    if (swipingRef.current === active) return;
    swipingRef.current = active;
    setIsSwiping(active);
  }, []);

  const clearAllAnimationTimers = useCallback(() => {
    const timers = activeTimersRef.current;
    activeTimersRef.current = [];
    for (let i = 0; i < timers.length; i += 1) {
      timers[i]?.();
    }
  }, []);

  useEffect(() => clearAllAnimationTimers, [clearAllAnimationTimers]);

  const scheduleTimer = useCallback(
    (fn: () => void, delayMs: number) => {
      const cancel = safeTimeout(fn, delayMs, onReportFatalError);
      activeTimersRef.current.push(cancel);
      return cancel;
    },
    [onReportFatalError],
  );

  const isEffectivePaused = paused || manualPaused;

  useEffect(() => {
    onSetTimerPaused?.(manualPaused);
  }, [manualPaused, onSetTimerPaused]);

  useEffect(() => {
    if (isEffectivePaused || animating) {
      panActiveRef.current = false;
      swipeOriginRef.current = null;
      setSwipingActive(false);
    }
  }, [animating, isEffectivePaused, setSwipingActive]);

  useAndroidBack(V2_LAYERS.minigameBanner, helpOpen, () => {
    setHelpOpen(false);
    return true;
  });

  const layout = useMemo(
    () => computeMatch3Layout({ viewportWidth, viewportHeight }),
    [viewportWidth, viewportHeight],
  );

  const playResolutionAnimation = useCallback(
    (prevBoard: Board, nextState: Match3State, resolution: SwapResolution) => {
      clearAllAnimationTimers();

      if (!resolution.valid) {
        animatingRef.current = true;
        setAnimating(true);
        setInvalidKeys(
          new Set([cellKey(resolution.a.row, resolution.a.col), cellKey(resolution.b.row, resolution.b.col)]),
        );
        setCascadeBanner('无效交换，已弹回原位（不计步）');
        safeHaptics('warning');

        scheduleTimer(() => {
          setInvalidKeys(new Set());
          setDisplayBoard(nextState.board);
          animatingRef.current = false;
          setAnimating(false);
          const acked = match3Reducer(stateRef.current, { type: 'ACK_RESOLUTION' }, Math.random);
          stateRef.current = acked;
          setState(acked);
        }, INVALID_BOUNCE_MS);
        return;
      }

      if (resolution.steps.length === 0) {
        setDisplayBoard(nextState.board);
        animatingRef.current = false;
        setAnimating(false);
        return;
      }

      animatingRef.current = true;
      setAnimating(true);
      setInvalidKeys(new Set());

      // 先展示交换后的盘面再分步播放连消与补齐
      const swappedPreview: Board = prevBoard.map((row) => [...row]);
      const pA = swappedPreview[resolution.a.row]?.[resolution.a.col];
      const pB = swappedPreview[resolution.b.row]?.[resolution.b.col];
      if (pA !== undefined && pB !== undefined) {
        swappedPreview[resolution.a.row]![resolution.a.col] = pB;
        swappedPreview[resolution.b.row]![resolution.b.col] = pA;
      }
      setDisplayBoard(swappedPreview);

      let elapsed = 0;
      for (let i = 0; i < resolution.steps.length; i += 1) {
        const step = resolution.steps[i];
        if (!step) continue;

        const clearAt = elapsed;
        scheduleTimer(() => {
          const cleared = new Set<string>();
          for (const cell of step.clearedCells) {
            cleared.add(cellKey(cell.row, cell.col));
          }
          setClearingKeys(cleared);
          setCascadeBanner(
            step.cascadeIndex > 1
              ? `第 ${step.cascadeIndex} 连锁！+${step.scoreDelta} 分`
              : `消除成功 +${step.scoreDelta} 分`,
          );
          safeHaptics(step.cascadeIndex > 1 ? 'medium' : 'light');
        }, clearAt);

        elapsed += STEP_CLEAR_MS;

        const refillAt = elapsed;
        scheduleTimer(() => {
          setClearingKeys(new Set());
          setDisplayBoard(step.boardAfterRefill);
        }, refillAt);

        elapsed += STEP_REFILL_MS;
      }

      scheduleTimer(() => {
        setClearingKeys(new Set());
        setDisplayBoard(nextState.board);
        animatingRef.current = false;
        setAnimating(false);
        if (resolution.shuffled) {
          setCascadeBanner('当前无可走步数，已自动洗牌生成新稳态盘面');
          safeHaptics('medium');
        }
        const acked = match3Reducer(stateRef.current, { type: 'ACK_RESOLUTION' }, Math.random);
        stateRef.current = acked;
        setState(acked);
      }, elapsed);
    },
    [clearAllAnimationTimers, scheduleTimer],
  );

  const dispatchAction = useCallback(
    (action: Match3Action) => {
      if (animatingRef.current || pausedRef.current) return;
      const prev = stateRef.current;
      const res = safeDispatch(() => match3Reducer(prev, action, Math.random), onReportFatalError);
      if (!res.ok) return;

      const next = res.value;
      if (next === prev) return;

      stateRef.current = next;
      setState(next);

      if (next.lastResolution) {
        // 关键防乱序机制：有效交换算出 finalBoard 后，立即持久化稳态，再播放连消动画
        if (next.lastResolution.valid) {
          onSaveState(toPersistedMatch3State(next));
        }
        playResolutionAnimation(prev.board, next, next.lastResolution);
      } else {
        setDisplayBoard(next.board);
        safeHaptics('selection');
      }
    },
    [onReportFatalError, onSaveState, playResolutionAnimation],
  );

  const handleCellPress = useCallback(
    (row: number, col: number) => {
      dispatchAction({ type: 'SELECT_CELL', pos: { row, col } });
    },
    [dispatchAction],
  );

  const handleRestart = useCallback(() => {
    clearAllAnimationTimers();
    animatingRef.current = false;
    panActiveRef.current = false;
    swipeOriginRef.current = null;
    setSwipingActive(false);
    setAnimating(false);
    setClearingKeys(new Set());
    setInvalidKeys(new Set());
    setCascadeBanner(null);
    setManualPaused(false);

    const res = safeDispatch(
      () => match3Reducer(stateRef.current, { type: 'RESTART' }, Math.random),
      onReportFatalError,
    );
    if (!res.ok) return;

    const fresh = res.value;
    stateRef.current = fresh;
    setState(fresh);
    setDisplayBoard(fresh.board);

    // 先同步重置计时器，再清空旧档并写入保留 bestScore 的新稳态
    onSetTimerPaused?.(false);
    onResetTimer();
    void onResetSavedState()
      .then(() => {
        if (stateRef.current === fresh) {
          onSaveState(toPersistedMatch3State(fresh));
        }
      })
      .catch(() => {});
    safeHaptics('selection');
  }, [clearAllAnimationTimers, onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused, setSwipingActive]);

  const handleTogglePause = useCallback(() => {
    setManualPaused((prev) => !prev);
    safeHaptics('selection');
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gestureState) => {
          if (animatingRef.current || pausedRef.current) return false;
          if (!swipeOriginRef.current) return false;
          const shouldClaim = Math.hypot(gestureState.dx, gestureState.dy) >= SWIPE_THRESHOLD_PX;
          if (shouldClaim) {
            panActiveRef.current = true;
            setSwipingActive(true);
          }
          return shouldClaim;
        },
        onPanResponderGrant: () => {
          panActiveRef.current = true;
          setSwipingActive(true);
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_evt, gestureState) => {
          const origin = swipeOriginRef.current;
          panActiveRef.current = false;
          swipeOriginRef.current = null;
          setSwipingActive(false);
          if (!origin || animatingRef.current || pausedRef.current) return;

          const absX = Math.abs(gestureState.dx);
          const absY = Math.abs(gestureState.dy);
          if (Math.max(absX, absY) < SWIPE_THRESHOLD_PX) return;

          const target: CellPos =
            absX >= absY
              ? { row: origin.row, col: origin.col + (gestureState.dx > 0 ? 1 : -1) }
              : { row: origin.row + (gestureState.dy > 0 ? 1 : -1), col: origin.col };

          if (isInBounds(target)) {
            dispatchAction({ type: 'SWAP', a: origin, b: target });
          }
        },
        onPanResponderTerminate: () => {
          panActiveRef.current = false;
          swipeOriginRef.current = null;
          setSwipingActive(false);
        },
        onPanResponderReject: () => {
          panActiveRef.current = false;
          swipeOriginRef.current = null;
          setSwipingActive(false);
        },
      }),
    [dispatchAction, setSwipingActive],
  );

  const webBoardStyle =
    Platform.OS === 'web'
      ? ({
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          touchAction: 'none',
        } as unknown as ViewStyle)
      : null;

  const controlsPanel = (
    <View
      testID={`match3-controls-${layout.controlsPlacement}`}
      style={[
        styles.controlsPanel,
        layout.controlsPlacement === 'side' ? styles.controlsSide : styles.controlsBottom,
        { backgroundColor: palette.surface, borderColor: palette.cardBorder },
      ]}
    >
      <View style={styles.hudGrid}>
        <View style={[styles.hudCard, { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder }]}>
          <Text style={[styles.hudLabel, { color: palette.inkSubtle }]}>本局得分</Text>
          <Text testID="match3-score" style={[styles.hudValue, { color: palette.accent }]}>
            {state.score}
          </Text>
        </View>
        <View style={[styles.hudCard, { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder }]}>
          <Text style={[styles.hudLabel, { color: palette.inkSubtle }]}>本房最高</Text>
          <Text testID="match3-best-score" style={[styles.hudValue, { color: palette.ink }]}>
            {state.bestScore}
          </Text>
        </View>
        <View style={[styles.hudCard, { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder }]}>
          <Text style={[styles.hudLabel, { color: palette.inkSubtle }]}>步数</Text>
          <Text testID="match3-moves" style={[styles.hudValue, { color: palette.ink }]}>
            {state.moves}
          </Text>
        </View>
        <View style={[styles.hudCard, { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder }]}>
          <Text style={[styles.hudLabel, { color: palette.inkSubtle }]}>用时</Text>
          <Text testID="match3-elapsed" style={[styles.hudValue, { color: palette.ink }]}>
            {formatElapsedTime(elapsedMs)}
          </Text>
        </View>
      </View>

      <View style={[styles.tipBox, { backgroundColor: palette.infoBg, borderColor: palette.infoBorder }]}>
        <Text testID="match3-status-text" style={[styles.tipText, { color: palette.ink }]}>
          {animating && invalidKeys.size === 0
            ? '连消结算播放中，已锁定输入防乱序...'
            : cascadeBanner ?? '滑动或先后点击相邻徽章交换位置；3 连起消，连锁倍率累加。'}
        </Text>
      </View>
    </View>
  );

  return (
    <View testID="match3-game" style={[styles.root, { backgroundColor: palette.bg }]}>
      <GameShellHeader
        title="消消乐 · 无限模式"
        theme={theme}
        elapsedMs={elapsedMs}
        paused={isEffectivePaused}
        requireResetConfirm={state.moves > 0}
        canPause
        onTogglePause={handleTogglePause}
        onOpenHelp={() => setHelpOpen(true)}
        onExitToLobby={onExitToLobby}
        onResetGame={handleRestart}
        onReturnToMain={onReturnToMain}
      />

      <View
        testID={`match3-workspace-${layout.controlsPlacement}`}
        style={[
          styles.workspace,
          layout.controlsPlacement === 'side' ? styles.workspaceRow : styles.workspaceColumn,
        ]}
      >
        <View style={styles.boardArea}>
          <ScrollView
            testID="match3-board-scroll"
            scrollEnabled={layout.needsVerticalScroll && !isSwiping}
            showsVerticalScrollIndicator={layout.needsVerticalScroll}
            contentContainerStyle={styles.scrollCenter}
          >
            <View
              testID="match3-board"
              {...panResponder.panHandlers}
              style={[
                styles.boardContainer,
                webBoardStyle,
                {
                  margin: MATCH3_BOARD_MARGIN,
                  width: layout.boardWidth + 16,
                  height: layout.boardHeight + 16,
                  backgroundColor: palette.match3BoardBg,
                  borderColor: palette.cardBorder,
                },
              ]}
            >
              {Array.from({ length: BOARD_ROWS }, (_, row) => (
                <View
                  key={`m3-r-${row}`}
                  style={[
                    styles.boardRow,
                    {
                      gap: layout.cellGap,
                      marginBottom: row < BOARD_ROWS - 1 ? layout.cellGap : 0,
                    },
                  ]}
                >
                  {Array.from({ length: BOARD_COLS }, (_, col) => {
                    const piece = displayBoard[row]?.[col] ?? 0;
                    const key = cellKey(row, col);
                    const isSelected =
                      state.selected !== null &&
                      state.selected.row === row &&
                      state.selected.col === col;
                    const isClearing = clearingKeys.has(key);
                    const isInvalid = invalidKeys.has(key);

                    return (
                      <Pressable
                        key={`m3-c-${row}-${col}`}
                        testID={`match3-cell-${row}-${col}`}
                        accessibilityRole="button"
                        accessibilityLabel={`第 ${row + 1} 行第 ${col + 1} 列，${PIECE_SHAPE_LABELS[piece]}${isSelected ? '，已选中' : ''}`}
                        accessibilityState={{ disabled: animating || isEffectivePaused }}
                        disabled={animating || isEffectivePaused}
                        onPressIn={() => {
                          if (!animatingRef.current && !pausedRef.current) {
                            swipeOriginRef.current = { row, col };
                            setSwipingActive(true);
                          }
                        }}
                        onPressOut={() => {
                          if (!panActiveRef.current) {
                            swipeOriginRef.current = null;
                            setSwipingActive(false);
                          }
                        }}
                        onPress={() => handleCellPress(row, col)}
                        style={[
                          styles.cell,
                          {
                            width: layout.cellSize,
                            height: layout.cellSize,
                            backgroundColor: isInvalid
                              ? palette.match3InvalidBg
                              : isClearing
                                ? palette.match3ClearHighlightBg
                                : palette.match3CellBg,
                            borderColor: isInvalid
                              ? palette.danger
                              : isSelected
                                ? palette.match3SelectedBorder
                                : palette.cardBorder,
                            borderWidth: isSelected || isInvalid || isClearing ? 2.5 : 1,
                            opacity: isClearing ? 0.55 : 1,
                          },
                        ]}
                      >
                        <Match3PieceSvg piece={piece} size={layout.cellSize} palette={palette} />
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>

          {isEffectivePaused ? (
            <View
              testID="match3-pause-overlay"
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
                  计时已暂停，当前棋盘已安全保存。随时点击继续返回本局。
                </Text>
                {manualPaused ? (
                  <Pressable
                    testID="match3-resume-btn"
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

        {controlsPanel}
      </View>

      {helpOpen ? (
        <View
          testID="match3-help-modal"
          style={[styles.helpBackdrop, { backgroundColor: palette.scrim }]}
        >
          <View
            style={[
              styles.modalCard,
              styles.helpCard,
              { backgroundColor: palette.surface, borderColor: palette.cardBorder },
            ]}
          >
            <Text style={[styles.modalTitle, { color: palette.ink }]}>消消乐玩法说明</Text>
            <Text style={[styles.modalBody, { color: palette.inkMuted }]}>
              • 操作方式：支持在棋子上向四方向滑动交换，或先后点击两个相邻棋子完成交换；无效交换会弹回且不计步。{'\n'}
              • 计分规则：3 连得 30 分、4 连得 60 分、5 连及以上得 100 分；第 n 次连锁得分乘以 n 倍。{'\n'}
              • 自动洗牌：每次稳定后自动检测可行步，若无步可走将自动洗牌至无现成连消且至少有一步可走的稳定盘面。{'\n'}
              • 稳态存档：交换结算结果立即落盘，动画播放期间锁定输入；中途切出主局后返回直接恢复最终稳态，本房最高分随存档保留。{'\n'}
              • 复古徽章：6 种棋子外形与颜色均不相同，亮暗主题与色觉障碍场景下均可清晰辨认。
            </Text>
            <Pressable
              testID="match3-help-close-btn"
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
  workspace: {
    flex: 1,
  },
  workspaceRow: {
    flexDirection: 'row',
  },
  workspaceColumn: {
    flexDirection: 'column',
  },
  boardArea: {
    flex: 1,
    position: 'relative',
  },
  scrollCenter: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boardContainer: {
    padding: 7,
    borderRadius: 16,
    borderWidth: 1,
  },
  boardRow: {
    flexDirection: 'row',
  },
  cell: {
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsPanel: {
    padding: 14,
    gap: 12,
  },
  controlsSide: {
    width: 268,
    borderLeftWidth: 1,
    justifyContent: 'flex-start',
  },
  controlsBottom: {
    borderTopWidth: 1,
  },
  hudGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  hudCard: {
    flexGrow: 1,
    flexBasis: '45%',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  hudLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  hudValue: {
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tipBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  tipText: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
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
    maxWidth: 500,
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
