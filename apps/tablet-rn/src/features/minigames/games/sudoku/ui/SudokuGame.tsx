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
import { IconButton, Seg, T } from '../../../../../v3/kit';
import { INK, MARK, SONG } from '../../../../../v3/theme';
import { GameFrame, Key, MenuConfirm, useGameViewport } from '../../../shared/GameFrame';
import { PALETTE } from '../../../shared/palette';
import { useMinigameOverlays } from '../../../shared/useMinigameOverlays';
import type { GameProps } from '../../../types';
import {
  createSudokuGame,
  deserializeSudokuState,
  getCellNotes,
  getDigitCounts,
  getHighlights,
  SUDOKU_DIFFICULTIES,
  sudokuReducer,
  type SudokuAction,
  type SudokuCellValue,
  type SudokuDifficulty,
  type SudokuDigit,
  type SudokuState,
} from '../core';
import { computeSudokuLayout, KEY_GAP, KEY_GAP_ROW } from './layout';

const DIFFICULTY_LABEL: Readonly<Record<SudokuDifficulty, string>> = { easy: '简单', medium: '中等', hard: '困难', expert: '专家' };
const DIFFICULTY_ITEMS = SUDOKU_DIFFICULTIES.map((id) => [id, DIFFICULTY_LABEL[id]] as const);

const DIGITS: readonly SudokuDigit[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const GRID_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const MAX_CACHED_SUDOKU_ROOMS = 8;
const usedPuzzleIdsByRoom = new Map<string, Set<string>>();

function getRoomUsedPuzzleSet(roomId: string): Set<string> {
  const existing = usedPuzzleIdsByRoom.get(roomId);
  if (existing) {
    usedPuzzleIdsByRoom.delete(roomId);
    usedPuzzleIdsByRoom.set(roomId, existing);
    return existing;
  }
  const created = new Set<string>();
  usedPuzzleIdsByRoom.set(roomId, created);
  while (usedPuzzleIdsByRoom.size > MAX_CACHED_SUDOKU_ROOMS) {
    const oldestKey = usedPuzzleIdsByRoom.keys().next().value;
    if (oldestKey !== undefined) {
      usedPuzzleIdsByRoom.delete(oldestKey);
    } else {
      break;
    }
  }
  return created;
}

function recordUsedPuzzleId(roomId: string, puzzleId: string): void {
  getRoomUsedPuzzleSet(roomId).add(puzzleId);
}

interface SudokuCellProps {
  index: number;
  row: number;
  col: number;
  cellSize: number;
  value: SudokuCellValue;
  given: boolean;
  notesMask: number;
  isSelected: boolean;
  isPeer: boolean;
  isSameDigit: boolean;
  isConflict: boolean;
  disabled: boolean;
  onPressCell: (index: number) => void;
}

const SudokuCell = React.memo(function SudokuCell({
  index,
  row,
  col,
  cellSize,
  value,
  given,
  notesMask,
  isSelected,
  isPeer,
  isSameDigit,
  isConflict,
  disabled,
  onPressCell,
}: SudokuCellProps) {
  const handlePress = useCallback(() => {
    if (disabled) return;
    onPressCell(index);
  }, [disabled, index, onPressCell]);

  let bgColor: string = PALETTE.sudokuCellBg;
  if (isConflict) {
    bgColor = PALETTE.sudokuConflictBg;
  } else if (isSelected) {
    bgColor = MARK;
  } else if (isSameDigit) {
    bgColor = PALETTE.sudokuSameDigitBg;
  } else if (isPeer) {
    bgColor = PALETTE.sudokuPeerBg;
  }

  let textColor: string = PALETTE.sudokuEnteredInk;
  let cellKind: 'given' | 'entered' | 'conflict' | 'empty' = 'empty';
  if (value !== 0) {
    if (isConflict) {
      textColor = PALETTE.sudokuConflictInk;
      cellKind = 'conflict';
    } else if (given) {
      textColor = PALETTE.sudokuGivenInk;
      cellKind = 'given';
    } else {
      textColor = PALETTE.sudokuEnteredInk;
      cellKind = 'entered';
    }
  }

  const onMark = isSelected && !isConflict;
  if (onMark) textColor = INK;

  const rightThick = col === 2 || col === 5;
  const bottomThick = row === 2 || row === 5;
  const fontSize = Math.max(16, Math.round(cellSize * 0.45));
  const noteSize = Math.max(8, Math.floor(cellSize * 0.22));
  const noteDigits = value === 0 && notesMask !== 0 ? getCellNotes(notesMask) : [];
  const noteSet = noteDigits.length > 0 ? new Set<number>(noteDigits) : null;

  const stateDesc =
    value !== 0
      ? `${given ? '预置' : '填入'}数字 ${value}${isConflict ? '，存在重复冲突' : ''}`
      : noteDigits.length > 0
        ? `草稿 ${noteDigits.join(' ')}`
        : '空格';

  return (
    <Pressable
      testID={`sudoku-cell-${index}`}
      accessibilityRole="button"
      accessibilityLabel={`第 ${row + 1} 行第 ${col + 1} 列，${stateDesc}`}
      accessibilityHint={cellKind}
      onPress={handlePress}
      style={[
        styles.cell,
        {
          width: cellSize,
          height: cellSize,
          backgroundColor: bgColor,
          borderRightWidth: col === 8 ? 0 : rightThick ? 2 : 1,
          borderBottomWidth: row === 8 ? 0 : bottomThick ? 2 : 1,
          borderRightColor: rightThick ? PALETTE.sudokuGridThick : PALETTE.sudokuGridThin,
          borderBottomColor: bottomThick ? PALETTE.sudokuGridThick : PALETTE.sudokuGridThin,
        },
      ]}
    >
      {value !== 0 ? (
        <>
          <Text
            testID={`sudoku-cell-val-${index}`}
            selectable={false}
            style={[
              styles.cellValue,
              {
                color: textColor,
                fontWeight: given ? '800' : '600',
                fontSize,
                textDecorationLine: isConflict ? 'underline' : 'none',
              },
            ]}
          >
            {value}
          </Text>
          {cellKind === 'entered' ? (
            <View
              testID={`sudoku-entered-dot-${index}`}
              style={[styles.enteredDot, { backgroundColor: textColor }]}
            />
          ) : null}
          {isConflict ? (
            <Text
              testID={`sudoku-conflict-badge-${index}`}
              selectable={false}
              style={[styles.conflictBadge, { color: PALETTE.sudokuConflictInk }]}
            >
              !
            </Text>
          ) : null}
        </>
      ) : noteSet ? (
        <View style={styles.notesGrid}>
          {DIGITS.map((d) => (
            <View key={d} style={styles.noteSlot}>
              <Text
                selectable={false}
                style={[styles.noteText, { color: onMark ? INK : PALETTE.sudokuNoteInk, fontSize: noteSize }]}
              >
                {noteSet.has(d) ? d : ''}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </Pressable>
  );
});

export function SudokuGame({
  roomId,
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
}: GameProps<SudokuState>) {
  const { viewportWidth, viewportHeight } = useGameViewport();

  const [state, setState] = useState<SudokuState>(() => {
    const restored = initialState ? deserializeSudokuState(initialState) : null;
    if (restored) {
      recordUsedPuzzleId(roomId, restored.puzzleId);
      return restored;
    }
    const playedIds = Array.from(getRoomUsedPuzzleSet(roomId));
    const fresh = createSudokuGame('easy', Math.random, { playedIds });
    recordUsedPuzzleId(roomId, fresh.puzzleId);
    return fresh;
  });
  const [pendingDifficulty, setPendingDifficulty] = useState<SudokuDifficulty | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const isPlaying = state.status === 'playing';
  const isWon = state.status === 'won';
  const hasProgress = state.undoStack.length > 0 || state.hintsUsed > 0;
  const overlays = useMinigameOverlays({
    paused,
    canPause: isPlaying,
    onSetTimerPaused,
  });
  const { setManualPaused, isEffectivePaused, setMenuOpen } = overlays;

  const stateRef = useRef(state);
  stateRef.current = state;
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  const pausedRef = useRef(isEffectivePaused);
  pausedRef.current = isEffectivePaused;

  // 同房间跨大厅记忆已做过的题目，优先出新题
  useEffect(() => {
    recordUsedPuzzleId(roomId, state.puzzleId);
  }, [roomId, state.puzzleId]);

  const noticeTimerRef = useRef<(() => void) | null>(null);
  const clearNoticeTimer = useCallback(() => {
    noticeTimerRef.current?.();
    noticeTimerRef.current = null;
  }, []);

  useEffect(() => clearNoticeTimer, [clearNoticeTimer]);

  const showNotice = useCallback(
    (msg: string) => {
      clearNoticeTimer();
      setFeedbackNotice(msg);
      noticeTimerRef.current = safeTimeout(
        () => {
          noticeTimerRef.current = null;
          setFeedbackNotice(null);
        },
        2200,
        onReportFatalError,
      );
    },
    [clearNoticeTimer, onReportFatalError],
  );

  const layout = useMemo(
    () => computeSudokuLayout({ viewportWidth, viewportHeight }),
    [viewportWidth, viewportHeight],
  );

  const highlights = useMemo(() => getHighlights(state), [state]);
  const digitCounts = useMemo(() => getDigitCounts(state.values), [state.values]);

  const dispatchAction = useCallback(
    (action: SudokuAction, noticeText?: string) => {
      if (pausedRef.current) return;
      const prev = stateRef.current;
      const res = safeDispatch(
        () => sudokuReducer(prev, action, Math.random),
        onReportFatalError,
      );
      if (!res.ok) return;
      const next = res.value;
      if (next === prev) return;

      stateRef.current = next;
      setState(next);
      onSaveState(next);

      if (noticeText) {
        showNotice(noticeText);
      }

      if (next.status === 'won' && prev.status !== 'won') {
        safeHaptics('success');
      } else if (action.type === 'undo') {
        safeHaptics('light');
      } else if (action.type === 'hint') {
        safeHaptics('medium');
      } else {
        safeHaptics('selection');
      }
    },
    [onReportFatalError, onSaveState, showNotice],
  );

  const startFreshGame = useCallback(
    (difficulty: SudokuDifficulty) => {
      const currentRoomId = roomIdRef.current;
      const playedIds = Array.from(getRoomUsedPuzzleSet(currentRoomId));
      const res = safeDispatch(
        () => createSudokuGame(difficulty, Math.random, { playedIds }),
        onReportFatalError,
      );
      if (!res.ok) return;

      const fresh = res.value;
      recordUsedPuzzleId(currentRoomId, fresh.puzzleId);
      stateRef.current = fresh;
      setState(fresh);
      setManualPaused(false);
      setPendingDifficulty(null);
      setMenuOpen(false);
      clearNoticeTimer();
      setFeedbackNotice(null);

      // 同步重置计时器后再异步清空旧存档并落盘新局
      onSetTimerPaused?.(false);
      onResetTimer();
      void onResetSavedState()
        .then(() => {
          if (stateRef.current === fresh) {
            onSaveState(fresh);
          }
        })
        .catch(() => {});
      safeHaptics('selection');
    },
    [clearNoticeTimer, onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused, setManualPaused, setMenuOpen],
  );

  const handleResetGame = useCallback(() => {
    startFreshGame(stateRef.current.difficulty);
  }, [startFreshGame]);

  const handleSelectDifficulty = useCallback(
    (diff: SudokuDifficulty) => {
      if (diff === stateRef.current.difficulty) {
        setPendingDifficulty(null);
        return;
      }
      if (stateRef.current.status === 'playing' && (stateRef.current.undoStack.length > 0 || stateRef.current.hintsUsed > 0)) {
        setPendingDifficulty(diff);
      } else {
        startFreshGame(diff);
      }
    },
    [startFreshGame],
  );

  const handleCellPress = useCallback(
    (index: number) => {
      dispatchAction({ type: 'selectCell', index });
    },
    [dispatchAction],
  );

  const handleDigitPress = useCallback(
    (digit: SudokuDigit) => {
      if (pausedRef.current || stateRef.current.status !== 'playing') return;
      if (stateRef.current.inputMode === 'digitLock') {
        const nextLocked = stateRef.current.lockedDigit === digit ? null : digit;
        dispatchAction({ type: 'setLockedDigit', digit: nextLocked });
      } else {
        dispatchAction({ type: 'inputDigit', digit });
      }
    },
    [dispatchAction],
  );

  const handleSetInputMode = useCallback(
    (mode: 'cellFirst' | 'digitLock') => {
      if (pausedRef.current || stateRef.current.status !== 'playing') return;
      dispatchAction({ type: 'setInputMode', mode });
    },
    [dispatchAction],
  );

  const handleToggleNotes = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    dispatchAction({ type: 'toggleNotesMode' });
  }, [dispatchAction]);

  const handleUndo = useCallback(() => {
    if (pausedRef.current || stateRef.current.undoStack.length === 0 || stateRef.current.status !== 'playing') return;
    dispatchAction({ type: 'undo' }, '已撤销');
  }, [dispatchAction]);

  const handleErase = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    dispatchAction({ type: 'erase' });
  }, [dispatchAction]);

  const handleHint = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    dispatchAction({ type: 'hint' }, '填好了一格');
  }, [dispatchAction]);

  const webBoardStyle =
    Platform.OS === 'web'
      ? ({
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          touchAction: 'manipulation',
        } as unknown as ViewStyle)
      : null;

  const controlsDisabled = isEffectivePaused || !isPlaying;
  const undoDisabled = controlsDisabled || state.undoStack.length === 0;
  const side = layout.controlsPlacement === 'side';

  const digitKeys = DIGITS.map((digit) => {
    const remaining = Math.max(0, 9 - digitCounts[digit]);
    const locked = state.inputMode === 'digitLock' && state.lockedDigit === digit;
    return (
      <Key
        key={digit}
        testID={`sudoku-digit-${digit}`}
        accessibilityLabel={`数字 ${digit}，还差 ${remaining} 个${locked ? '，已锁定' : ''}`}
        disabled={controlsDisabled}
        on={locked}
        faded={remaining === 0}
        height={layout.keyHeight}
        style={{ width: layout.keyWidth }}
        onPress={() => handleDigitPress(digit)}
      >
        {(color) => <Text style={[styles.digit, { fontSize: Math.min(34, layout.keyHeight * 0.42), color }]}>{digit}</Text>}
      </Key>
    );
  });

  return (
    <GameFrame
      id="sudoku"
      title="数独"
      placement={layout.controlsPlacement}
      pad={layout.pad}
      overlays={overlays}
      elapsedMs={elapsedMs}
      status={<T dim={2}>{DIFFICULTY_LABEL[state.difficulty]}</T>}
      notice={feedbackNotice}
      noticeTestID="sudoku-feedback-bar"
      requireResetConfirm={isPlaying && hasProgress}
      onExitToLobby={onExitToLobby}
      onResetGame={handleResetGame}
      onReturnToMain={onReturnToMain}
      help={HELP}
      result={isWon ? {
        testID: 'sudoku-banner-won',
        title: '解开了',
        detail: `用时 ${formatElapsedTime(elapsedMs)}${state.hintsUsed > 0 ? `，用了 ${state.hintsUsed} 次提示` : ''}`,
        action: '下一题',
        actionTestID: 'sudoku-play-again-btn',
        onAction: handleResetGame,
      } : null}
      menu={
        <View style={styles.menu}>
          <Seg testID="sudoku-diff" label="难度" value={state.difficulty} onChange={handleSelectDifficulty} items={DIFFICULTY_ITEMS} />
          {pendingDifficulty ? (
            <MenuConfirm
              testID="sudoku-diff-confirm"
              ask={`换成${DIFFICULTY_LABEL[pendingDifficulty]}的，这一题就不留了`}
              yes="换"
              onYes={() => startFreshGame(pendingDifficulty)}
              onNo={() => setPendingDifficulty(null)}
            />
          ) : null}
          {controlsDisabled ? null : (
            <Seg
              testID="sudoku-mode"
              label="填法"
              value={state.inputMode}
              onChange={(mode) => { handleSetInputMode(mode); setMenuOpen(false); }}
              items={[['cellFirst', '先点格子'], ['digitLock', '先点数字']]}
            />
          )}
        </View>
      }
      board={
        <ScrollView contentContainerStyle={styles.scrollCenter}>
          <View
            testID="sudoku-board"
            style={[
              webBoardStyle,
              { borderWidth: 2, borderColor: PALETTE.sudokuGridThick, width: layout.boardSize + 4, height: layout.boardSize + 4 },
            ]}
          >
            {GRID_INDICES.map((row) => (
              <View key={`row-${row}`} style={styles.boardRow}>
                {GRID_INDICES.map((col) => {
                  const idx = row * 9 + col;
                  return (
                    <SudokuCell
                      key={`cell-${idx}`}
                      index={idx}
                      row={row}
                      col={col}
                      cellSize={layout.cellSize}
                      value={state.values[idx] ?? 0}
                      given={Boolean(state.givens[idx])}
                      notesMask={state.notes[idx] ?? 0}
                      isSelected={highlights.selectedCell === idx}
                      isPeer={highlights.peerCells.has(idx)}
                      isSameDigit={highlights.sameDigitCells.has(idx)}
                      isConflict={highlights.conflictCells.has(idx)}
                      disabled={isEffectivePaused || isWon}
                      onPressCell={handleCellPress}
                    />
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      }
    >
      <View style={[styles.keys, { gap: side ? KEY_GAP : KEY_GAP_ROW }]}>{digitKeys}</View>
      <View style={[styles.tools, side ? { marginLeft: -10 } : { justifyContent: 'center' }]}>
        <IconButton testID="sudoku-tool-undo" icon="undo" label="撤销" disabled={undoDisabled} onPress={handleUndo} />
        <IconButton testID="sudoku-tool-erase" icon="rub" label="擦掉" disabled={controlsDisabled} onPress={handleErase} />
        <IconButton testID="sudoku-tool-notes" icon="pen" label="打草稿" on={state.notesMode} disabled={controlsDisabled} onPress={handleToggleNotes} />
        <IconButton testID="sudoku-tool-hint" icon="hint" label={`给一格，用过 ${state.hintsUsed} 次`} disabled={controlsDisabled} onPress={handleHint} />
      </View>
    </GameFrame>
  );
}

const HELP = [
  '每一行、每一列、每个粗线围住的九格里，1 到 9 都只出现一次。',
  '先点格子再点数字。连着填同一个数时，在更多里换成「先点数字」，点亮一个数字，再挨个点格子。',
  '打草稿时可以在一格里记几个候选数字。填进正式数字后，同行、同列、同一块里相同的草稿会自己擦掉，撤销时一起回来。',
  '重复的数字会标红、加下划线，只说重复，不会告诉你答案对不对。',
].join('\n');

const styles = StyleSheet.create({
  scrollCenter: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  boardRow: { flexDirection: 'row' },
  cell: { alignItems: 'center', justifyContent: 'center' },
  cellValue: { fontFamily: SONG, fontVariant: ['tabular-nums'] },
  enteredDot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2 },
  conflictBadge: { position: 'absolute', top: 2, right: 5, fontSize: 12, fontWeight: '800' },
  notesGrid: { width: '100%', height: '100%', flexDirection: 'row', flexWrap: 'wrap', padding: 3 },
  noteSlot: { width: '33.33%', height: '33.33%', alignItems: 'center', justifyContent: 'center' },
  noteText: { fontFamily: SONG, fontWeight: '600', fontVariant: ['tabular-nums'] },
  keys: { flexDirection: 'row', flexWrap: 'wrap' },
  digit: { fontFamily: SONG, fontWeight: '600' },
  tools: { flexDirection: 'row', gap: 8, marginTop: 14 },
  menu: { gap: 8, padding: 4, paddingBottom: 8 },
});
