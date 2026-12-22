import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { safeDispatch, safeTimeout } from '../../../host/safeDispatch';
import { safeHaptics } from '../../../host/safeHaptics';
import { T } from '../../../../../v3/kit';
import { HEI } from '../../../../../v3/theme';
import { bigNumber, GameFrame, MinigameElapsedText, useGameViewport } from '../../../shared/GameFrame';
import { PALETTE } from '../../../shared/palette';
import { useMinigameOverlays } from '../../../shared/useMinigameOverlays';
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
import { computeMatch3Layout } from './layout';
import { Match3PieceSvg, PIECE_SHAPE_LABELS } from './Match3PieceSvg';

const STEP_CLEAR_MS = 160;
const STEP_REFILL_MS = 160;
const INVALID_BOUNCE_MS = 220;
const SWIPE_THRESHOLD_PX = 20;

function cellKey(row: number, col: number): string {
  return `${row}:${col}`;
}

export function Match3Game({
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
  const { viewportWidth, viewportHeight } = useGameViewport();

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
  const [isSwiping, setIsSwiping] = useState(false);

  const overlays = useMinigameOverlays({
    paused,
    canPause: true,
    onSetTimerPaused,
  });
  const { setManualPaused, isEffectivePaused } = overlays;

  const stateRef = useRef(state);
  stateRef.current = state;
  const animatingRef = useRef(animating);
  animatingRef.current = animating;
  const pausedRef = useRef(isEffectivePaused);
  pausedRef.current = isEffectivePaused;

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

  useEffect(() => {
    if (isEffectivePaused || animating) {
      panActiveRef.current = false;
      swipeOriginRef.current = null;
      setSwipingActive(false);
    }
  }, [animating, isEffectivePaused, setSwipingActive]);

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
        setCascadeBanner('这样换连不上');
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
          setCascadeBanner('没有能走的了，重新洗了一遍');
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
  }, [clearAllAnimationTimers, onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused, setManualPaused, setSwipingActive]);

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

  const side = layout.controlsPlacement === 'side';
  const facts = (
    <View style={[styles.facts, !side && styles.factsRow]}>
      <T dim={2} size={17}>{'最高 '}<Text testID="match3-best-score">{state.bestScore}</Text></T>
      <T dim={2} size={17}>{'走了 '}<Text testID="match3-moves">{state.moves}</Text>{' 步'}</T>
      <MinigameElapsedText testID="minigame-header-timer" fallbackElapsedMs={elapsedMs} style={[styles.clock, { color: PALETTE.inkMuted }]} />
    </View>
  );

  return (
    <GameFrame
      id="match3"
      title="消消乐"
      placement={layout.controlsPlacement}
      pad={layout.pad}
      overlays={overlays}
      elapsedMs={elapsedMs}
      headline={<Text testID="match3-score" accessibilityLabel={`得分 ${state.score}`} style={[bigNumber(side), { color: PALETTE.ink }]}>{state.score}</Text>}
      notice={cascadeBanner}
      noticeTestID="match3-status-text"
      requireResetConfirm={state.moves > 0}
      onExitToLobby={onExitToLobby}
      onResetGame={handleRestart}
      onReturnToMain={onReturnToMain}
      help={HELP}
      board={
        <ScrollView
          testID="match3-board-scroll"
          scrollEnabled={layout.needsVerticalScroll && !isSwiping}
          showsVerticalScrollIndicator={layout.needsVerticalScroll}
          contentContainerStyle={styles.scrollCenter}
        >
          <View
            testID="match3-board"
            {...panResponder.panHandlers}
            style={[webBoardStyle, { width: layout.boardWidth, height: layout.boardHeight, gap: layout.cellGap }]}
          >
            {Array.from({ length: BOARD_ROWS }, (_, row) => (
              <View key={`m3-r-${row}`} style={[styles.boardRow, { gap: layout.cellGap }]}>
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
                          borderRadius: layout.cellSize * 0.2,
                          backgroundColor: isInvalid
                            ? PALETTE.match3InvalidBg
                            : isClearing
                              ? PALETTE.match3ClearHighlightBg
                              : PALETTE.match3CellBg,
                          borderColor: isInvalid
                            ? PALETTE.danger
                            : isSelected
                              ? PALETTE.match3SelectedBorder
                              : 'transparent',
                          opacity: isClearing ? 0.55 : 1,
                        },
                      ]}
                    >
                      <Match3PieceSvg piece={piece} size={layout.cellSize} />
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      }
    >
      {facts}
    </GameFrame>
  );
}

const HELP = [
  '把一颗棋子往旁边推，或者先后点两颗挨着的，让它们换位置。',
  '换完有三颗以上连成一线就会消掉。连不上的会弹回去，不算步数。',
  '三颗 30 分，四颗 60 分，五颗以上 100 分。掉下来接着又消掉的，第几次连着消就乘几倍。',
  '没有能走的了会自动重新洗牌。',
].join('\n');

const styles = StyleSheet.create({
  scrollCenter: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  boardRow: { flexDirection: 'row' },
  cell: { alignItems: 'center', justifyContent: 'center', borderWidth: 2.5 },
  facts: { gap: 8 },
  factsRow: { flexDirection: 'row', justifyContent: 'center', gap: 28, minHeight: 40, alignItems: 'center' },
  clock: { fontFamily: HEI, fontWeight: '500', fontSize: 17, fontVariant: ['tabular-nums'] },
});
