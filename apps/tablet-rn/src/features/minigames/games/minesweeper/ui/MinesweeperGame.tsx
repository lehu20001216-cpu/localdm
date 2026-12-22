import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { Icon, Seg, T } from '../../../../../v3/kit';
import { INK, MARK, SONG } from '../../../../../v3/theme';
import { GameFrame, Key, MenuConfirm, useGameViewport } from '../../../shared/GameFrame';
import { PALETTE } from '../../../shared/palette';
import { useMinigameOverlays } from '../../../shared/useMinigameOverlays';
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
import { computeMinesweeperLayout } from './layout';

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

  let backgroundColor: string = PALETTE.mineCellHiddenBg;
  let glyph = '';
  let glyphColor: string = PALETTE.ink;
  let a11yState = '未翻开';

  if (isExploded) {
    backgroundColor = PALETTE.mineCellMineBg;
    glyph = '✹';
    glyphColor = PALETTE.danger;
    a11yState = '踩中地雷';
  } else if (isWrongFlag) {
    backgroundColor = PALETTE.mineCellWrongFlagBg;
    glyph = '✕';
    glyphColor = PALETTE.warningInk;
    a11yState = '误标旗';
  } else if (showUnflaggedMine) {
    backgroundColor = PALETTE.mineCellRevealedBg;
    glyph = '●';
    glyphColor = PALETTE.ink;
    a11yState = '地雷';
  } else if (isRevealed) {
    backgroundColor = PALETTE.mineCellRevealedBg;
    if (adjacent > 0) {
      glyph = String(adjacent);
      glyphColor = PALETTE.mineNumbers[adjacent - 1] ?? PALETTE.ink;
      a11yState = `数字 ${adjacent}`;
    } else {
      a11yState = '空白已翻开';
    }
  } else if (isFlagged) {
    backgroundColor = MARK;
    glyph = '⚑';
    glyphColor = INK;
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
          borderRadius: cellSize * 0.2,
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
  const { viewportWidth, viewportHeight } = useGameViewport();

  const [state, setState] = useState<MinesweeperState>(
    () => initialState ?? createInitialMinesweeperState('easy'),
  );
  const [inputMode, setInputMode] = useState<InputMode>('dig');
  const [pendingDifficulty, setPendingDifficulty] = useState<MinesweeperDifficulty | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;

  const boardSurfaceRef = useRef<any>(null);

  const isPlaying = state.status === 'playing';
  const isFinished = state.status === 'won' || state.status === 'lost';
  const overlays = useMinigameOverlays({
    paused,
    canPause: isPlaying,
    onSetTimerPaused,
  });
  const { setManualPaused, isEffectivePaused, setMenuOpen } = overlays;
  const remainingMines = useMemo(() => getRemainingMines(state), [state]);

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
      setMenuOpen(false);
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
    [onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused, setManualPaused, setMenuOpen],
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

  const modeKey = (mode: InputMode, icon: 'dig' | 'flag', label: string) => (
    <Key
      testID={`minesweeper-mode-${mode}-btn`}
      accessibilityLabel={label}
      on={inputMode === mode}
      height={layout.controlsPlacement === 'side' ? 104 : 72}
      style={styles.modeKey}
      onPress={() => {
        setInputMode(mode);
        safeHaptics('selection');
      }}
    >
      {(color) => (
        <View style={layout.controlsPlacement === 'side' ? styles.modeStack : styles.modeRow}>
          <Icon name={icon} size={26} color={color} />
          <T bold size={18} style={{ color }}>{label}</T>
        </View>
      )}
    </Key>
  );

  return (
    <GameFrame
      id="minesweeper"
      title="扫雷"
      placement={layout.controlsPlacement}
      pad={layout.pad}
      overlays={overlays}
      elapsedMs={elapsedMs}
      status={
        <View style={styles.modeRow}>
          <T testID="minesweeper-remaining-mines" dim={2}>{`还剩 ${remainingMines} 个雷`}</T>
        </View>
      }
      requireResetConfirm={isPlaying}
      onExitToLobby={onExitToLobby}
      onResetGame={handleResetGame}
      onReturnToMain={onReturnToMain}
      help={HELP}
      result={isFinished ? {
        testID: state.status === 'won' ? 'minesweeper-banner-won' : 'minesweeper-banner-lost',
        title: state.status === 'won' ? '排雷成功' : '踩到雷了',
        detail: state.status === 'won' ? `用时 ${formatElapsedTime(elapsedMs)}` : '✹ 是踩中的，✕ 是插错的旗',
        action: '再来一局',
        actionTestID: 'minesweeper-play-again-btn',
        onAction: handleResetGame,
      } : null}
      menu={
        <View style={styles.menu}>
          <Seg
            testID="minesweeper-diff"
            label="难度"
            value={state.difficulty}
            onChange={handleSelectDifficulty}
            items={MINESWEEPER_DIFFICULTY_ORDER.map((id) => [id, MINESWEEPER_DIFFICULTIES[id].label] as const)}
          />
          {pendingDifficulty ? (
            <MenuConfirm
              testID="minesweeper-diff-confirm"
              ask={`换成${MINESWEEPER_DIFFICULTIES[pendingDifficulty].label}的，这一局就不留了`}
              yes="换"
              onYes={() => startFreshGame(pendingDifficulty)}
              onNo={() => setPendingDifficulty(null)}
            />
          ) : null}
        </View>
      }
      board={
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
              style={[webBoardStyle, { width: layout.boardWidth, height: layout.boardHeight, gap: layout.cellGap }]}
            >
              {displayRowIndices.map((displayRow) => (
                <View key={`r-${displayRow}`} style={[styles.boardRow, { gap: layout.cellGap }]}>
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
      }
    >
      <View style={styles.modes}>
        {modeKey('dig', 'dig', '挖开')}
        {modeKey('flag', 'flag', '插旗')}
      </View>
    </GameFrame>
  );
}

const HELP = [
  '格子上的数字，是它周围八格里一共有几个雷。',
  '第一下一定安全，放心点。',
  '觉得是雷就插旗。不用切换，按住格子不放也能插上或拔掉。',
  '数字周围的旗插够了，点一下数字，剩下的格子会一起翻开；旗插错了就会踩雷。',
  '把没有雷的格子全翻开就赢了。',
].join('\n');

const styles = StyleSheet.create({
  scrollCenter: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  boardRow: { flexDirection: 'row' },
  cell: { alignItems: 'center', justifyContent: 'center' },
  cellText: { fontFamily: SONG, fontWeight: '700' },
  modes: { flexDirection: 'row', gap: 12 },
  modeKey: { flex: 1 },
  modeStack: { alignItems: 'center', gap: 8 },
  modeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  menu: { gap: 8, padding: 4, paddingBottom: 8 },
});
