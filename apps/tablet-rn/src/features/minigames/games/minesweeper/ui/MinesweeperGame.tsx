import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { getMinigamePalette, type MinigamePalette } from '../../../shared/palette';
import type { GameProps } from '../../../types';
import {
  createInitialMinesweeperState,
  displayToLogical,
  getRemainingMines,
  MINESWEEPER_DIFFICULTIES,
  MINESWEEPER_DIFFICULTY_ORDER,
  minesweeperReducer,
} from '../core/minesweeperCore';
import type {
  MinesweeperAction,
  MinesweeperDifficulty,
  MinesweeperState,
} from '../core/types';
import { computeMinesweeperLayout, MINESWEEPER_BOARD_MARGIN } from './layout';

type InputMode = 'dig' | 'flag';

const LONG_PRESS_FLAG_MS = 350;

interface WebElementLike {
  addEventListener?: (
    type: string,
    listener: (e: { preventDefault: () => void }) => void,
    options?: { passive?: boolean },
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (e: { preventDefault: () => void }) => void,
  ) => void;
}

interface MinesweeperCellProps {
  row: number;
  col: number;
  cellSize: number;
  isMine: boolean;
  isRevealed: boolean;
  isFlagged: boolean;
  isExploded: boolean;
  adjacent: number;
  gameLost: boolean;
  disabled: boolean;
  palette: MinigamePalette;
  onCellTap: (row: number, col: number) => void;
  onCellLongPress: (row: number, col: number) => void;
  onCellError: (error: Error) => void;
}

const MinesweeperCell = React.memo(function MinesweeperCell({
  row,
  col,
  cellSize,
  isMine,
  isRevealed,
  isFlagged,
  isExploded,
  adjacent,
  gameLost,
  disabled,
  palette,
  onCellTap,
  onCellLongPress,
  onCellError,
}: MinesweeperCellProps) {
  const longPressCleanupRef = useRef<(() => void) | null>(null);
  const longPressFiredRef = useRef(false);

  const clearTimer = useCallback(() => {
    longPressCleanupRef.current?.();
    longPressCleanupRef.current = null;
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const handlePressIn = useCallback(() => {
    if (disabled) return;
    longPressFiredRef.current = false;
    clearTimer();
    longPressCleanupRef.current = safeTimeout(
      () => {
        longPressCleanupRef.current = null;
        longPressFiredRef.current = true;
        onCellLongPress(row, col);
      },
      LONG_PRESS_FLAG_MS,
      onCellError,
    );
  }, [disabled, clearTimer, onCellLongPress, row, col, onCellError]);

  const handlePressOut = useCallback(() => {
    clearTimer();
  }, [clearTimer]);

  const handlePress = useCallback(() => {
    clearTimer();
    if (longPressFiredRef.current) {
      // 长按 350ms 已触发插旗，松手绝不再触发轻点
      longPressFiredRef.current = false;
      return;
    }
    if (disabled) return;
    onCellTap(row, col);
  }, [clearTimer, disabled, onCellTap, row, col]);

  const isWrongFlag = gameLost && isFlagged && !isMine;
  const showUnflaggedMine = gameLost && isMine && !isFlagged;

  let backgroundColor = palette.mineCellHiddenBg;
  let borderColor = palette.mineCellHiddenBorder;
  let glyph = '';
  let glyphColor = palette.ink;
  let a11yState = '未翻开';

  if (isExploded) {
    backgroundColor = palette.mineCellMineBg;
    borderColor = palette.danger;
    glyph = '✹';
    glyphColor = palette.danger;
    a11yState = '踩中地雷';
  } else if (isWrongFlag) {
    backgroundColor = palette.mineCellWrongFlagBg;
    borderColor = palette.warning;
    glyph = '✕';
    glyphColor = palette.warningInk;
    a11yState = '误标旗';
  } else if (showUnflaggedMine) {
    backgroundColor = palette.mineCellRevealedBg;
    borderColor = palette.mineCellRevealedBorder;
    glyph = '●';
    glyphColor = palette.ink;
    a11yState = '地雷';
  } else if (isRevealed) {
    backgroundColor = palette.mineCellRevealedBg;
    borderColor = palette.mineCellRevealedBorder;
    if (adjacent > 0) {
      glyph = String(adjacent);
      glyphColor = palette.mineNumbers[adjacent - 1] ?? palette.ink;
      a11yState = `数字 ${adjacent}`;
    } else {
      a11yState = '空白已翻开';
    }
  } else if (isFlagged) {
    backgroundColor = palette.mineCellHiddenBg;
    borderColor = palette.mineFlagColor;
    glyph = '⚑';
    glyphColor = palette.mineFlagColor;
    a11yState = '已插旗';
  }

  const fontSize = Math.max(16, Math.round(cellSize * 0.44));

  return (
    <Pressable
      testID={`minesweeper-cell-${row}-${col}`}
      accessibilityRole="button"
      accessibilityLabel={`第 ${row + 1} 行第 ${col + 1} 列，${a11yState}`}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      style={[
        styles.cell,
        {
          width: cellSize,
          height: cellSize,
          backgroundColor,
          borderColor,
        },
      ]}
    >
      {glyph ? (
        <Text
          selectable={false}
          style={[
            styles.cellText,
            {
              color: glyphColor,
              fontSize,
            },
          ]}
        >
          {glyph}
        </Text>
      ) : null}
    </Pressable>
  );
});

export function MinesweeperGame({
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
}: GameProps<MinesweeperState>) {
  const palette = getMinigamePalette(theme);
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();

  const [state, setState] = useState<MinesweeperState>(
    () => initialState ?? createInitialMinesweeperState('easy'),
  );
  const [inputMode, setInputMode] = useState<InputMode>('dig');
  const [manualPaused, setManualPaused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [pendingDifficulty, setPendingDifficulty] = useState<MinesweeperDifficulty | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;

  const boardSurfaceRef = useRef<any>(null);

  const isPlaying = state.status === 'playing';
  const isFinished = state.status === 'won' || state.status === 'lost';
  const isEffectivePaused = paused || manualPaused;
  const remainingMines = useMemo(() => getRemainingMines(state), [state]);

  // 首击前、手动暂停或终局后自动暂停宿主计时器；进行中且未暂停时继续计时
  useEffect(() => {
    const shouldPauseTimer = state.status !== 'playing' || manualPaused;
    onSetTimerPaused?.(shouldPauseTimer);
  }, [state.status, manualPaused, onSetTimerPaused]);

  // 玩法说明弹窗注册高层级 Android 返回键（59 > 宿主 58）
  useAndroidBack(V2_LAYERS.minigameBanner, helpOpen, () => {
    setHelpOpen(false);
    return true;
  });

  // Web 端屏蔽盘面长按右键菜单，防止 350ms 长按插旗弹出系统菜单
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = boardSurfaceRef.current as unknown as WebElementLike | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const preventContext = (e: { preventDefault: () => void }) => {
      e.preventDefault();
    };
    node.addEventListener('contextmenu', preventContext);
    return () => {
      node.removeEventListener?.('contextmenu', preventContext);
    };
  }, []);

  const layout = useMemo(
    () =>
      computeMinesweeperLayout({
        viewportWidth,
        viewportHeight,
        rows: state.rows,
        cols: state.cols,
      }),
    [viewportWidth, viewportHeight, state.rows, state.cols],
  );

  const dispatchGameAction = useCallback(
    (action: MinesweeperAction, hapticHint?: 'dig' | 'flag' | 'chord') => {
      const prev = stateRef.current;
      const result = safeDispatch(
        () => minesweeperReducer(prev, action, Math.random),
        onReportFatalError,
      );
      if (!result.ok) return;

      const next = result.value;
      if (next === prev) return;

      stateRef.current = next;
      setState(next);
      onSaveState(next);

      if (next.status === 'won' && prev.status !== 'won') {
        safeHaptics('success');
      } else if (next.status === 'lost' && prev.status !== 'lost') {
        safeHaptics('error');
      } else if (hapticHint === 'flag') {
        safeHaptics('medium');
      } else if (hapticHint === 'chord') {
        safeHaptics('light');
      } else {
        safeHaptics('selection');
      }
    },
    [onReportFatalError, onSaveState],
  );

  const handleCellTap = useCallback(
    (row: number, col: number) => {
      const curr = stateRef.current;
      if (curr.status === 'won' || curr.status === 'lost') return;
      const idx = row * curr.cols + col;
      if (curr.revealed[idx]) {
        if ((curr.adjacentMines[idx] ?? 0) > 0) {
          dispatchGameAction({ type: 'chord', row, col }, 'chord');
        }
        return;
      }
      if (inputModeRef.current === 'flag') {
        dispatchGameAction({ type: 'toggleFlag', row, col }, 'flag');
      } else {
        dispatchGameAction({ type: 'reveal', row, col }, 'dig');
      }
    },
    [dispatchGameAction],
  );

  const handleCellLongPress = useCallback(
    (row: number, col: number) => {
      const curr = stateRef.current;
      if (curr.status === 'won' || curr.status === 'lost') return;
      const idx = row * curr.cols + col;
      if (curr.revealed[idx]) return;
      dispatchGameAction({ type: 'toggleFlag', row, col }, 'flag');
    },
    [dispatchGameAction],
  );

  const startFreshGame = useCallback(
    (difficulty: MinesweeperDifficulty) => {
      const res = safeDispatch(
        () => createInitialMinesweeperState(difficulty),
        onReportFatalError,
      );
      if (!res.ok) return;
      const freshState = res.value;
      stateRef.current = freshState;
      setState(freshState);
      setManualPaused(false);
      setPendingDifficulty(null);
      onSetTimerPaused?.(true);
      onResetTimer();
      void onResetSavedState()
        .then(() => {
          if (stateRef.current === freshState) {
            onSaveState(freshState);
          }
        })
        .catch(() => {});
      safeHaptics('selection');
    },
    [onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused],
  );

  const handleResetGame = useCallback(() => {
    startFreshGame(stateRef.current.difficulty);
  }, [startFreshGame]);

  const handleSelectDifficulty = useCallback(
    (diff: MinesweeperDifficulty) => {
      if (diff === stateRef.current.difficulty) {
        setPendingDifficulty(null);
        return;
      }
      if (stateRef.current.status === 'playing') {
        setPendingDifficulty(diff);
      } else {
        startFreshGame(diff);
      }
    },
    [startFreshGame],
  );

  const handleTogglePause = useCallback(() => {
    if (stateRef.current.status !== 'playing') return;
    setManualPaused((prev) => !prev);
    safeHaptics('selection');
  }, []);

  const webBoardStyle =
    Platform.OS === 'web'
      ? ({
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          touchAction:
            layout.needsHorizontalScroll || layout.needsVerticalScroll ? 'pan-x pan-y' : 'none',
        } as unknown as ViewStyle)
      : null;

  const displayRowIndices = useMemo(
    () => Array.from({ length: layout.displayRows }, (_, i) => i),
    [layout.displayRows],
  );
  const displayColIndices = useMemo(
    () => Array.from({ length: layout.displayCols }, (_, i) => i),
    [layout.displayCols],
  );

  const controlsPanel = (
    <View
      testID={`minesweeper-controls-${layout.controlsPlacement}`}
      style={[
        styles.controlsPanel,
        layout.controlsPlacement === 'side' ? styles.controlsSide : styles.controlsBottom,
        {
          backgroundColor: palette.surface,
          borderColor: palette.cardBorder,
        },
      ]}
    >
      {/* 剩余雷数与状态概览 */}
      <View style={styles.hudRow}>
        <View style={[styles.hudCard, { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder }]}>
          <Text style={[styles.hudLabel, { color: palette.inkSubtle }]}>剩余雷数</Text>
          <Text testID="minesweeper-remaining-mines" style={[styles.hudValue, { color: palette.ink }]}>
            ⚑ {remainingMines}
          </Text>
        </View>
        <View style={[styles.hudCard, { backgroundColor: palette.surfaceElevated, borderColor: palette.cardBorder }]}>
          <Text style={[styles.hudLabel, { color: palette.inkSubtle }]}>用时</Text>
          <Text testID="minesweeper-elapsed-time" style={[styles.hudValue, { color: palette.ink }]}>
            {formatElapsedTime(elapsedMs)}
          </Text>
        </View>
      </View>

      {/* 挖雷 / 插旗模式切换 */}
      <View style={styles.controlSection}>
        <Text style={[styles.sectionLabel, { color: palette.inkMuted }]}>操作模式（长按 0.35 秒也可插旗）</Text>
        <View
          accessibilityRole="tablist"
          accessibilityLabel="操作模式"
          style={styles.modeRow}
        >
          <Pressable
            testID="minesweeper-mode-dig-btn"
            accessibilityRole="tab"
            accessibilityState={{ selected: inputMode === 'dig' }}
            onPress={() => {
              setInputMode('dig');
              safeHaptics('selection');
            }}
            style={[
              styles.modeBtn,
              {
                backgroundColor: inputMode === 'dig' ? palette.accent : palette.surfaceElevated,
                borderColor: inputMode === 'dig' ? palette.accent : palette.cardBorder,
              },
            ]}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: inputMode === 'dig' ? palette.onAccent : palette.ink },
              ]}
            >
              ⛏ 挖雷
            </Text>
          </Pressable>

          <Pressable
            testID="minesweeper-mode-flag-btn"
            accessibilityRole="tab"
            accessibilityState={{ selected: inputMode === 'flag' }}
            onPress={() => {
              setInputMode('flag');
              safeHaptics('selection');
            }}
            style={[
              styles.modeBtn,
              {
                backgroundColor: inputMode === 'flag' ? palette.danger : palette.surfaceElevated,
                borderColor: inputMode === 'flag' ? palette.danger : palette.cardBorder,
              },
            ]}
          >
            <Text
              style={[
                styles.modeBtnText,
                { color: inputMode === 'flag' ? '#FFFFFF' : palette.ink },
              ]}
            >
              ⚑ 插旗
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 难度切换（进行中二次确认） */}
      <View style={styles.controlSection}>
        <Text style={[styles.sectionLabel, { color: palette.inkMuted }]}>
          难度档位{layout.transposed ? '（竖屏已自动转置为 12×16）' : ''}
        </Text>
        <View
          accessibilityRole="tablist"
          accessibilityLabel="难度档位"
          style={styles.difficultyRow}
        >
          {MINESWEEPER_DIFFICULTY_ORDER.map((diffId) => {
            const spec = MINESWEEPER_DIFFICULTIES[diffId];
            const active = state.difficulty === diffId;
            return (
              <Pressable
                key={diffId}
                testID={`minesweeper-diff-${diffId}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => handleSelectDifficulty(diffId)}
                style={[
                  styles.diffBtn,
                  {
                    backgroundColor: active ? palette.accentSoft : palette.surfaceElevated,
                    borderColor: active ? palette.accent : palette.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.diffTitle, { color: active ? palette.accent : palette.ink }]}>
                  {spec.label}
                </Text>
                <Text style={[styles.diffMeta, { color: palette.inkSubtle }]}>
                  {spec.cols}×{spec.rows} · {spec.mines}雷
                </Text>
              </Pressable>
            );
          })}
        </View>

        {pendingDifficulty ? (
          <View
            testID="minesweeper-diff-confirm-box"
            style={[
              styles.confirmBox,
              { backgroundColor: palette.warningBg, borderColor: palette.warning },
            ]}
          >
            <Text style={[styles.confirmText, { color: palette.warningInk }]}>
              切换至「{MINESWEEPER_DIFFICULTIES[pendingDifficulty].label}」将重置当前局面，确认吗？
            </Text>
            <View style={styles.confirmActions}>
              <Pressable
                testID="minesweeper-diff-confirm-yes"
                accessibilityRole="button"
                onPress={() => startFreshGame(pendingDifficulty)}
                style={[styles.smallBtn, { backgroundColor: palette.danger }]}
              >
                <Text style={[styles.smallBtnText, { color: '#FFFFFF' }]}>确认切换</Text>
              </Pressable>
              <Pressable
                testID="minesweeper-diff-confirm-no"
                accessibilityRole="button"
                onPress={() => setPendingDifficulty(null)}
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
      </View>
    </View>
  );

  return (
    <View testID="minesweeper-game" style={[styles.root, { backgroundColor: palette.bg }]}>
      <GameShellHeader
        title={`扫雷 · ${MINESWEEPER_DIFFICULTIES[state.difficulty].label}`}
        theme={theme}
        elapsedMs={elapsedMs}
        paused={isEffectivePaused}
        requireResetConfirm={isPlaying}
        canPause={isPlaying}
        onTogglePause={handleTogglePause}
        onOpenHelp={() => setHelpOpen(true)}
        onExitToLobby={onExitToLobby}
        onResetGame={handleResetGame}
        onReturnToMain={onReturnToMain}
      />

      {/* 胜负状态明确视觉反馈条 */}
      {isFinished ? (
        <View
          testID={state.status === 'won' ? 'minesweeper-banner-won' : 'minesweeper-banner-lost'}
          style={[
            styles.resultBanner,
            state.status === 'won'
              ? { backgroundColor: palette.successBg, borderColor: palette.success }
              : { backgroundColor: palette.dangerBg, borderColor: palette.danger },
          ]}
        >
          <View style={styles.resultTextWrap}>
            <Text
              style={[
                styles.resultTitle,
                { color: state.status === 'won' ? palette.success : palette.dangerInk },
              ]}
            >
              {state.status === 'won'
                ? `排雷成功！用时 ${formatElapsedTime(elapsedMs)}`
                : '踩到地雷了！已标出踩中雷（✹）与误标旗（✕）'}
            </Text>
          </View>
          <Pressable
            testID="minesweeper-play-again-btn"
            accessibilityRole="button"
            onPress={handleResetGame}
            style={[
              styles.smallBtn,
              { backgroundColor: state.status === 'won' ? palette.success : palette.danger },
            ]}
          >
            <Text style={[styles.smallBtnText, { color: '#FFFFFF' }]}>再来一局</Text>
          </Pressable>
        </View>
      ) : null}

      {/* 主区域：横屏左右排布，竖屏上下排布 */}
      <View
        testID={`minesweeper-workspace-${layout.controlsPlacement}`}
        style={[
          styles.workspace,
          layout.controlsPlacement === 'side' ? styles.workspaceRow : styles.workspaceColumn,
        ]}
      >
        <View style={styles.boardArea}>
          <ScrollView
            testID="minesweeper-scroll-vertical"
            nestedScrollEnabled
            contentContainerStyle={styles.scrollCenter}
            showsVerticalScrollIndicator={layout.needsVerticalScroll}
          >
            <ScrollView
              testID="minesweeper-scroll-horizontal"
              horizontal
              nestedScrollEnabled
              contentContainerStyle={styles.scrollCenter}
              showsHorizontalScrollIndicator={layout.needsHorizontalScroll}
            >
              <View
                ref={boardSurfaceRef}
                testID="minesweeper-board"
                style={[
                  styles.boardContainer,
                  webBoardStyle,
                  {
                    margin: MINESWEEPER_BOARD_MARGIN,
                    backgroundColor: palette.surface,
                    borderColor: palette.cardBorder,
                    width: layout.boardWidth + 18,
                    height: layout.boardHeight + 18,
                  },
                ]}
              >
                {displayRowIndices.map((displayRow) => (
                  <View
                    key={`r-${displayRow}`}
                    style={[
                      styles.boardRow,
                      {
                        gap: layout.cellGap,
                        marginBottom: displayRow < layout.displayRows - 1 ? layout.cellGap : 0,
                      },
                    ]}
                  >
                    {displayColIndices.map((displayCol) => {
                      const { row, col } = displayToLogical(
                        displayRow,
                        displayCol,
                        state.rows,
                        state.cols,
                        layout.transposed,
                      );
                      const idx = row * state.cols + col;
                      return (
                        <MinesweeperCell
                          key={`c-${row}-${col}`}
                          row={row}
                          col={col}
                          cellSize={layout.cellSize}
                          isMine={Boolean(state.mines[idx])}
                          isRevealed={Boolean(state.revealed[idx])}
                          isFlagged={Boolean(state.flagged[idx])}
                          isExploded={state.explodedIndex === idx}
                          adjacent={state.adjacentMines[idx] ?? 0}
                          gameLost={state.status === 'lost'}
                          disabled={isEffectivePaused || isFinished}
                          palette={palette}
                          onCellTap={handleCellTap}
                          onCellLongPress={handleCellLongPress}
                          onCellError={onReportFatalError}
                        />
                      );
                    })}
                  </View>
                ))}
              </View>
            </ScrollView>
          </ScrollView>

          {/* 暂停遮罩（防止暂停看盘） */}
          {isEffectivePaused && isPlaying ? (
            <View
              testID="minesweeper-pause-overlay"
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
                  计时已暂停，盘面已自动隐藏。随时点击继续返回本局。
                </Text>
                {manualPaused ? (
                  <Pressable
                    testID="minesweeper-resume-btn"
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

      {/* 玩法说明弹窗 */}
      {helpOpen ? (
        <View
          testID="minesweeper-help-modal"
          style={[styles.helpBackdrop, { backgroundColor: palette.scrim }]}
        >
          <View
            style={[
              styles.modalCard,
              styles.helpCard,
              { backgroundColor: palette.surface, borderColor: palette.cardBorder },
            ]}
          >
            <Text style={[styles.modalTitle, { color: palette.ink }]}>扫雷玩法说明</Text>
            <Text style={[styles.modalBody, { color: palette.inkMuted }]}>
              • 首次点击安全：开局第一下必不为雷，且周围 8 格均无雷，放心起手。{'\n'}
              • 挖雷 / 插旗：切换操作模式轻点，或在任意未翻开格子上长按 0.35 秒直接插旗 / 取消旗。{'\n'}
              • 数字速开（Chord）：点击已翻开的数字格，当周围旗数等于该数字时，自动翻开周围其余安全格；若误标旗则会触发踩雷。{'\n'}
              • 三档规格：简单 9×9（10 雷）、中等 12×12（22 雷）、困难 16×12（34 雷，竖屏自动转置为 12×16 方便单屏查看，旋转不改变局面）。{'\n'}
              • 胜利条件：翻开所有非雷格即自动标完剩余地雷并判胜。
            </Text>
            <Pressable
              testID="minesweeper-help-close-btn"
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
  resultTextWrap: {
    flex: 1,
    minWidth: 180,
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: '700',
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
    padding: 8,
    borderRadius: 14,
    borderWidth: 1,
  },
  boardRow: {
    flexDirection: 'row',
  },
  cell: {
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellText: {
    fontWeight: '800',
    includeFontPadding: false,
  },
  controlsPanel: {
    padding: 14,
    gap: 12,
  },
  controlsSide: {
    width: 236,
    borderLeftWidth: 1,
    justifyContent: 'flex-start',
  },
  controlsBottom: {
    borderTopWidth: 1,
  },
  hudRow: {
    flexDirection: 'row',
    gap: 10,
  },
  hudCard: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  hudLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  hudValue: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  controlSection: {
    gap: 6,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  modeBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  difficultyRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  diffBtn: {
    flexGrow: 1,
    flexBasis: 68,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  diffTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  diffMeta: {
    fontSize: 11,
  },
  confirmBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  confirmText: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
  },
  smallBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  pauseOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  helpBackdrop: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    zIndex: V2_LAYERS.minigameBanner,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  helpCard: {
    maxWidth: 460,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalBody: {
    fontSize: 13,
    lineHeight: 21,
  },
  primaryBtn: {
    minHeight: 42,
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
