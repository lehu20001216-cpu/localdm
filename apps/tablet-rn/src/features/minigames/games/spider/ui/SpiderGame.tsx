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
import { formatElapsedTime } from '../../../host/timer';
import { IconButton, Seg, T, Tap } from '../../../../../v3/kit';
import { SONG } from '../../../../../v3/theme';
import { GameFrame, MenuConfirm, MenuItem, useGameViewport } from '../../../shared/GameFrame';
import { PALETTE } from '../../../shared/palette';
import { useMinigameOverlays } from '../../../shared/useMinigameOverlays';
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
import { computeSpiderLayout } from './layout';
import { SUIT_LABELS, SuitSvg } from './SuitSvg';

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

type ConfirmAction = { kind: 'suitMode'; mode: SuitMode } | { kind: 'replay' };

export function SpiderGame({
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
  const { viewportWidth, viewportHeight } = useGameViewport();

  const [state, setState] = useState<SpiderState>(() => {
    const restored = initialState ? deserializeSpiderState(initialState) : null;
    return restored ?? createSpiderState(1, Math.random);
  });

  const [selection, setSelection] = useState<PendingSelection | null>(null);
  const [hintIndex, setHintIndex] = useState<number>(0);
  const [activeHint, setActiveHint] = useState<SpiderHint | null>(null);
  const [dragSession, setDragSession] = useState<DragSession | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const isPlaying = state.status === 'playing';
  const isWon = state.status === 'won';
  const overlays = useMinigameOverlays({
    paused,
    canPause: isPlaying,
    onSetTimerPaused,
  });
  const { setManualPaused, isEffectivePaused, setMenuOpen } = overlays;

  const stateRef = useRef(state);
  stateRef.current = state;
  const pausedRef = useRef(isEffectivePaused);
  pausedRef.current = isEffectivePaused;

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

  const remainingDeals = Math.floor(state.stock.length / DEAL_SIZE);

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
      setMenuOpen(false);
      clearNoticeTimer();
      setNotice(action.type === 'REPLAY' ? '同一副牌，从头来' : null);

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
    [clearNoticeTimer, onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused, setManualPaused, setMenuOpen],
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
    <GameFrame
      id="spider"
      title="蜘蛛纸牌"
      placement="bottom"
      pad={Math.max(18, (viewportWidth - layout.totalBoardWidth) / 2)}
      overlays={overlays}
      elapsedMs={elapsedMs}
      status={<T testID="spider-moves-count" dim={2}>{`${state.suitMode} 种花色，走了 ${state.moves} 步`}</T>}
      notice={notice}
      noticeTestID="spider-notice-bar"
      requireResetConfirm={isPlaying && state.moves > 0}
      onExitToLobby={onExitToLobby}
      onResetGame={() => startFreshOrReplay({ type: 'NEW_GAME', suitMode: stateRef.current.suitMode })}
      onReturnToMain={onReturnToMain}
      help={HELP}
      result={isWon ? {
        testID: 'spider-banner-won',
        title: '八组全收了',
        detail: `用时 ${formatElapsedTime(elapsedMs)}，走了 ${state.moves} 步`,
        action: '再来一局',
        actionTestID: 'spider-play-again-btn',
        onAction: () => startFreshOrReplay({ type: 'NEW_GAME', suitMode: stateRef.current.suitMode }),
      } : null}
      menu={
        <View style={styles.menu}>
          <Seg
            testID="spider-suit-mode"
            label="花色"
            value={String(state.suitMode)}
            onChange={(mode) => handleRequestSuitMode(Number(mode) as SuitMode)}
            items={[['1', '1 色'], ['2', '2 色'], ['4', '4 色']]}
          />
          {confirmAction ? (
            <MenuConfirm
              testID="spider-confirm"
              ask={confirmAction.kind === 'suitMode' ? `换成 ${confirmAction.mode} 种花色，这一局就不留了` : '同一副牌从头再来？'}
              yes={confirmAction.kind === 'suitMode' ? '换' : '从头来'}
              onYes={() => startFreshOrReplay(confirmAction.kind === 'suitMode' ? { type: 'NEW_GAME', suitMode: confirmAction.mode } : { type: 'REPLAY' })}
              onNo={() => setConfirmAction(null)}
            />
          ) : <MenuItem testID="spider-replay-btn" label="这副牌重玩" onPress={handleRequestReplay} />}
        </View>
      }
      board={
        <ScrollView
          testID="spider-table-scroll"
          nestedScrollEnabled
          scrollEnabled={layout.needsVerticalScroll && dragSession === null}
          showsVerticalScrollIndicator={layout.needsVerticalScroll}
          contentContainerStyle={[
            styles.tableScrollContent,
            { padding: layout.boardMargin },
          ]}
        >
          <ScrollView
            testID="spider-table-scroll-horizontal"
            horizontal
            nestedScrollEnabled
            scrollEnabled={layout.needsHorizontalScroll && dragSession === null}
            showsHorizontalScrollIndicator={layout.needsHorizontalScroll}
            contentContainerStyle={styles.tableHorizontalContent}
          >
          <View
            {...panResponder.panHandlers}
            style={[
              styles.columnsRow,
              webBoardStyle,
              {
                gap: layout.columnGap,
                minWidth: layout.totalBoardWidth,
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
                          isSelectionTarget || isDragHoverTarget || isHintTarget
                            ? PALETTE.spiderTargetBg
                            : PALETTE.spiderColumnSlotBg,
                        borderColor:
                          isSelectionTarget || isDragHoverTarget || isHintTarget
                            ? PALETTE.spiderTargetBorder
                            : PALETTE.cardBorder,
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
                    const suitColor = isRed ? PALETTE.spiderRedSuit : PALETTE.spiderBlackSuit;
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
                      ? PALETTE.spiderSelectedBorder
                      : isHintSource || isTopOfTargetCol
                        ? PALETTE.spiderTargetBorder
                        : faceUp
                          ? PALETTE.spiderCardFaceBorder
                          : PALETTE.spiderCardBackPattern;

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
                            backgroundColor: faceUp ? PALETTE.spiderCardFaceBg : PALETTE.spiderCardBackBg,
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
                              { borderColor: PALETTE.spiderCardBackPattern },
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
        </ScrollView>
      }
    >
      <View style={styles.dock}>
        <View testID="spider-completed-count" accessible accessibilityLabel={`收好了 ${state.completed.length} 组，一共 ${COMPLETED_RUNS_TO_WIN} 组`} style={styles.runs}>
          {Array.from({ length: COMPLETED_RUNS_TO_WIN }, (_, i) => {
            const run = state.completed[i];
            return (
              <View key={i} style={[styles.run, run ? { backgroundColor: PALETTE.spiderCardFaceBg } : { borderColor: PALETTE.infoBorder, borderWidth: 1 }]}>
                {run ? <SuitSvg suit={run.suit} size={15} color={run.suit === 'hearts' || run.suit === 'diamonds' ? PALETTE.spiderRedSuit : PALETTE.spiderBlackSuit} /> : null}
              </View>
            );
          })}
        </View>
        <View style={{ flex: 1 }} />
        <IconButton testID="spider-undo-btn" icon="undo" label="撤销" disabled={isEffectivePaused || !canUndo(state)} onPress={handleUndo} />
        <IconButton testID="spider-hint-btn" icon="hint" label="提示" disabled={isEffectivePaused || !isPlaying} onPress={handleHint} />
        <Tap
          testID="spider-deal-btn"
          accessibilityLabel={`发牌，还能发 ${remainingDeals} 次`}
          disabled={isEffectivePaused || remainingDeals === 0 || isWon}
          onPress={handleDeal}
          style={[styles.stock, { width: 50 + 11 * 4 }]}
        >
          {remainingDeals === 0
            ? <View style={[styles.stockCard, { right: 0, borderColor: PALETTE.infoBorder }]} />
            : Array.from({ length: remainingDeals }, (_, i) => (
              <View key={i} style={[styles.stockCard, { right: (remainingDeals - 1 - i) * 11, backgroundColor: PALETTE.spiderCardBackBg, borderColor: activeHint?.kind === 'deal' ? PALETTE.accent : PALETTE.bg }]} />
            ))}
        </Tap>
      </View>
    </GameFrame>
  );
}

const HELP = [
  '把牌按从大到小接起来，花色不同也能接。同一花色连着的几张可以一起搬。',
  '同一花色从 K 到 A 接满十三张，会自己收走。收满八组就赢了。',
  '点一张牌，只有一个地方能放就直接过去；有好几个地方能放会亮起来让你选，点空白处算了。也可以直接拖。',
  '走不动了点右下角的牌堆，每列发一张，一共能发五次。有空列时要先填上才能发。',
].join('\n');

const styles = StyleSheet.create({
  tableScrollContent: { flexGrow: 1 },
  tableHorizontalContent: { flexGrow: 1, justifyContent: 'center' },
  columnsRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' },
  column: { position: 'relative' },
  emptySlot: { borderRadius: 10 },
  card: { position: 'absolute', left: 0, borderRadius: 10, padding: 4, justifyContent: 'space-between' },
  cardCorner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 3 },
  cardRank: { fontFamily: SONG, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cardCenterSuit: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  cardBackInner: { flex: 1, borderRadius: 6, borderWidth: 1.5, margin: 2 },
  dock: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  runs: { flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: 6 },
  run: { width: 30, height: 42, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  stock: { height: 70, marginLeft: 12 },
  stockCard: { position: 'absolute', top: 0, width: 50, height: 70, borderRadius: 8, borderWidth: 1.5 },
  menu: { gap: 8, padding: 4, paddingBottom: 8 },
});
