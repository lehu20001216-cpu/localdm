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
import { computeSudokuLayout, SUDOKU_BOARD_MARGIN } from './layout';

const DIFFICULTY_META: Readonly<Record<SudokuDifficulty, { label: string; clues: string }>> = {
  easy: { label: '简单', clues: '40-45提示' },
  medium: { label: '中等', clues: '34-39提示' },
  hard: { label: '困难', clues: '29-33提示' },
  expert: { label: '专家', clues: '25-28提示' },
};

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
  palette: MinigamePalette;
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
  palette,
  onPressCell,
}: SudokuCellProps) {
  const handlePress = useCallback(() => {
    if (disabled) return;
    onPressCell(index);
  }, [disabled, index, onPressCell]);

  let bgColor = palette.sudokuCellBg;
  if (isConflict) {
    bgColor = palette.sudokuConflictBg;
  } else if (isSelected) {
    bgColor = palette.sudokuSelectedBg;
  } else if (isSameDigit) {
    bgColor = palette.sudokuSameDigitBg;
  } else if (isPeer) {
    bgColor = palette.sudokuPeerBg;
  }

  let textColor = palette.sudokuEnteredInk;
  let fontWeight: '600' | '800' | '700' = '600';
  let cellKind: 'given' | 'entered' | 'conflict' | 'empty' = 'empty';
  if (value !== 0) {
    if (isConflict) {
      textColor = palette.sudokuConflictInk;
      fontWeight = '700';
      cellKind = 'conflict';
    } else if (given) {
      textColor = palette.sudokuGivenInk;
      fontWeight = '800';
      cellKind = 'given';
    } else {
      textColor = palette.sudokuEnteredInk;
      fontWeight = '600';
      cellKind = 'entered';
    }
  }

  const rightThick = col === 2 || col === 5;
  const bottomThick = row === 2 || row === 5;
  const fontSize = Math.max(16, Math.round(cellSize * 0.48));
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
          borderRightWidth: col === 8 ? 0 : rightThick ? 2.5 : 1,
          borderBottomWidth: row === 8 ? 0 : bottomThick ? 2.5 : 1,
          borderRightColor: rightThick ? palette.sudokuGridThick : palette.sudokuGridThin,
          borderBottomColor: bottomThick ? palette.sudokuGridThick : palette.sudokuGridThin,
        },
      ]}
    >
      {value !== 0 ? (
        <View style={styles.cellValueWrap}>
          <Text
            testID={`sudoku-cell-val-${index}`}
            selectable={false}
            style={[
              styles.cellValue,
              {
                color: textColor,
                fontWeight,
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
              style={[styles.enteredDot, { backgroundColor: palette.sudokuEnteredInk }]}
            />
          ) : null}
          {isConflict ? (
            <Text
              testID={`sudoku-conflict-badge-${index}`}
              selectable={false}
              style={[styles.conflictBadge, { color: palette.sudokuConflictInk }]}
            >
              !
            </Text>
          ) : null}
        </View>
      ) : noteSet ? (
        <View style={styles.notesGrid}>
          {DIGITS.map((d) => (
            <View key={d} style={styles.noteSlot}>
              <Text
                selectable={false}
                style={[styles.noteText, { color: palette.sudokuNoteInk, fontSize: noteSize }]}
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
  theme,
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
  const palette = getMinigamePalette(theme);
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();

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
  const [manualPaused, setManualPaused] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [pendingDifficulty, setPendingDifficulty] = useState<SudokuDifficulty | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const roomIdRef = useRef(roomId);
  roomIdRef.current = roomId;
  const pausedRef = useRef(paused || manualPaused);
  pausedRef.current = paused || manualPaused;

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

  const isPlaying = state.status === 'playing';
  const isWon = state.status === 'won';
  const hasProgress = state.undoStack.length > 0 || state.hintsUsed > 0;
  const isEffectivePaused = paused || manualPaused;

  useEffect(() => {
    const shouldPauseTimer = state.status !== 'playing' || manualPaused;
    onSetTimerPaused?.(shouldPauseTimer);
  }, [state.status, manualPaused, onSetTimerPaused]);

  useAndroidBack(V2_LAYERS.minigameBanner, helpOpen, () => {
    setHelpOpen(false);
    return true;
  });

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
    [clearNoticeTimer, onReportFatalError, onResetSavedState, onResetTimer, onSaveState, onSetTimerPaused],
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

  const handleTogglePause = useCallback(() => {
    if (stateRef.current.status !== 'playing') return;
    setManualPaused((prev) => !prev);
    safeHaptics('selection');
  }, []);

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
    dispatchAction({ type: 'undo' }, `已撤销上一步（剩余可撤 ${stateRef.current.undoStack.length - 1} 步）`);
  }, [dispatchAction]);

  const handleErase = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    dispatchAction({ type: 'erase' });
  }, [dispatchAction]);

  const handleHint = useCallback(() => {
    if (pausedRef.current || stateRef.current.status !== 'playing') return;
    dispatchAction({ type: 'hint' }, `已填入 1 个正确提示（累计 ${stateRef.current.hintsUsed + 1} 次）`);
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

  const controlsPanel = (
    <View
      testID={`sudoku-controls-${layout.controlsPlacement}`}
      style={[
        styles.controlsPanel,
        layout.controlsPlacement === 'side' ? styles.controlsSide : styles.controlsBottom,
        { backgroundColor: palette.surface, borderColor: palette.cardBorder },
      ]}
    >
      {/* 两种填法切换 */}
      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: palette.inkMuted }]}>填写模式</Text>
        <View style={styles.rowGap} accessibilityRole="tablist" accessibilityLabel="数独填写模式">
          <Pressable
            testID="sudoku-mode-cellFirst"
            accessibilityRole="tab"
            accessibilityState={{ selected: state.inputMode === 'cellFirst', disabled: controlsDisabled }}
            disabled={controlsDisabled}
            onPress={() => handleSetInputMode('cellFirst')}
            style={[
              styles.segBtn,
              {
                backgroundColor: state.inputMode === 'cellFirst' ? palette.accent : palette.surfaceElevated,
                borderColor: state.inputMode === 'cellFirst' ? palette.accent : palette.cardBorder,
                opacity: controlsDisabled ? 0.45 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.segBtnText,
                { color: state.inputMode === 'cellFirst' ? palette.onAccent : palette.ink },
              ]}
            >
              先选格再填数
            </Text>
          </Pressable>
          <Pressable
            testID="sudoku-mode-digitLock"
            accessibilityRole="tab"
            accessibilityState={{ selected: state.inputMode === 'digitLock', disabled: controlsDisabled }}
            disabled={controlsDisabled}
            onPress={() => handleSetInputMode('digitLock')}
            style={[
              styles.segBtn,
              {
                backgroundColor: state.inputMode === 'digitLock' ? palette.accent : palette.surfaceElevated,
                borderColor: state.inputMode === 'digitLock' ? palette.accent : palette.cardBorder,
                opacity: controlsDisabled ? 0.45 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.segBtnText,
                { color: state.inputMode === 'digitLock' ? palette.onAccent : palette.ink },
              ]}
            >
              锁定数字连填
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 工具栏：草稿、撤销、擦除、提示 */}
      <View style={styles.toolRow}>
        <Pressable
          testID="sudoku-tool-notes"
          accessibilityRole="button"
          accessibilityLabel={state.notesMode ? '草稿模式已开启' : '草稿模式已关闭'}
          accessibilityState={{ disabled: controlsDisabled }}
          disabled={controlsDisabled}
          onPress={handleToggleNotes}
          style={[
            styles.toolBtn,
            {
              backgroundColor: state.notesMode ? palette.accentSoft : palette.surfaceElevated,
              borderColor: state.notesMode ? palette.accent : palette.cardBorder,
              opacity: controlsDisabled ? 0.45 : 1,
            },
          ]}
        >
          <Text style={[styles.toolBtnText, { color: state.notesMode ? palette.accent : palette.ink }]}>
            {state.notesMode ? '草稿: 开' : '草稿: 关'}
          </Text>
        </Pressable>

        <Pressable
          testID="sudoku-tool-undo"
          accessibilityRole="button"
          accessibilityState={{ disabled: undoDisabled }}
          disabled={undoDisabled}
          onPress={handleUndo}
          style={[
            styles.toolBtn,
            {
              backgroundColor: palette.surfaceElevated,
              borderColor: palette.cardBorder,
              opacity: undoDisabled ? 0.45 : 1,
            },
          ]}
        >
          <Text style={[styles.toolBtnText, { color: palette.ink }]}>
            撤销 ({state.undoStack.length})
          </Text>
        </Pressable>

        <Pressable
          testID="sudoku-tool-erase"
          accessibilityRole="button"
          accessibilityState={{ disabled: controlsDisabled }}
          disabled={controlsDisabled}
          onPress={handleErase}
          style={[
            styles.toolBtn,
            {
              backgroundColor: palette.surfaceElevated,
              borderColor: palette.cardBorder,
              opacity: controlsDisabled ? 0.45 : 1,
            },
          ]}
        >
          <Text style={[styles.toolBtnText, { color: palette.ink }]}>擦除</Text>
        </Pressable>

        <Pressable
          testID="sudoku-tool-hint"
          accessibilityRole="button"
          accessibilityState={{ disabled: controlsDisabled }}
          disabled={controlsDisabled}
          onPress={handleHint}
          style={[
            styles.toolBtn,
            {
              backgroundColor: palette.surfaceElevated,
              borderColor: palette.cardBorder,
              opacity: controlsDisabled ? 0.45 : 1,
            },
          ]}
        >
          <Text testID="sudoku-hint-count" style={[styles.toolBtnText, { color: palette.ink }]}>
            提示 ({state.hintsUsed})
          </Text>
        </Pressable>
      </View>

      {/* 数字键盘 1-9 */}
      <View style={styles.numpadGrid}>
        {DIGITS.map((digit) => {
          const remaining = Math.max(0, 9 - digitCounts[digit]);
          const isLocked = state.inputMode === 'digitLock' && state.lockedDigit === digit;
          return (
            <Pressable
              key={digit}
              testID={`sudoku-digit-${digit}`}
              accessibilityRole="button"
              accessibilityLabel={`数字 ${digit}，剩余 ${remaining} 格${isLocked ? '，已锁定' : ''}`}
              accessibilityState={{ disabled: controlsDisabled }}
              disabled={controlsDisabled}
              onPress={() => handleDigitPress(digit)}
              style={[
                styles.numBtn,
                {
                  backgroundColor: isLocked ? palette.accent : palette.surfaceElevated,
                  borderColor: isLocked ? palette.accent : palette.cardBorder,
                  opacity: controlsDisabled ? 0.45 : remaining === 0 && !isLocked ? 0.55 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.numBtnDigit,
                  { color: isLocked ? palette.onAccent : palette.ink },
                ]}
              >
                {digit}
              </Text>
              <Text
                style={[
                  styles.numBtnSub,
                  { color: isLocked ? palette.onAccent : palette.inkSubtle },
                ]}
              >
                余{remaining}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* 难度切换（进行中二次确认） */}
      <View style={styles.section}>
        <Text style={[styles.sectionLabel, { color: palette.inkMuted }]}>难度档位</Text>
        <View style={styles.diffRow} accessibilityRole="tablist" accessibilityLabel="数独难度">
          {SUDOKU_DIFFICULTIES.map((diff) => {
            const active = state.difficulty === diff;
            const meta = DIFFICULTY_META[diff];
            return (
              <Pressable
                key={diff}
                testID={`sudoku-diff-${diff}`}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => handleSelectDifficulty(diff)}
                style={[
                  styles.diffBtn,
                  {
                    backgroundColor: active ? palette.accentSoft : palette.surfaceElevated,
                    borderColor: active ? palette.accent : palette.cardBorder,
                  },
                ]}
              >
                <Text style={[styles.diffTitle, { color: active ? palette.accent : palette.ink }]}>
                  {meta.label}
                </Text>
                <Text style={[styles.diffMeta, { color: palette.inkSubtle }]}>{meta.clues}</Text>
              </Pressable>
            );
          })}
        </View>

        {pendingDifficulty ? (
          <View
            testID="sudoku-diff-confirm-box"
            style={[
              styles.confirmBox,
              { backgroundColor: palette.warningBg, borderColor: palette.warning },
            ]}
          >
            <Text style={[styles.confirmText, { color: palette.warningInk }]}>
              切换至「{DIFFICULTY_META[pendingDifficulty].label}」将重置当前题目，确认吗？
            </Text>
            <View style={styles.confirmActions}>
              <Pressable
                testID="sudoku-diff-confirm-yes"
                accessibilityRole="button"
                onPress={() => startFreshGame(pendingDifficulty)}
                style={[styles.smallBtn, { backgroundColor: palette.danger }]}
              >
                <Text style={[styles.smallBtnText, { color: '#FFFFFF' }]}>确认切换</Text>
              </Pressable>
              <Pressable
                testID="sudoku-diff-confirm-no"
                accessibilityRole="button"
                onPress={() => setPendingDifficulty(null)}
                style={[
                  styles.smallBtn,
                  {
                    backgroundColor: palette.surfaceElevated,
                    borderColor: palette.cardBorder,
                    borderWidth: 1,
                  },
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
    <View testID="sudoku-game" style={[styles.root, { backgroundColor: palette.bg }]}>
      <GameShellHeader
        title={`数独 · ${DIFFICULTY_META[state.difficulty].label}`}
        theme={theme}
        elapsedMs={elapsedMs}
        paused={isEffectivePaused}
        requireResetConfirm={isPlaying && hasProgress}
        canPause={isPlaying}
        onTogglePause={handleTogglePause}
        onOpenHelp={() => setHelpOpen(true)}
        onExitToLobby={onExitToLobby}
        onResetGame={handleResetGame}
        onReturnToMain={onReturnToMain}
      />

      {isWon ? (
        <View
          testID="sudoku-banner-won"
          style={[
            styles.resultBanner,
            { backgroundColor: palette.successBg, borderColor: palette.success },
          ]}
        >
          <View style={styles.resultTextWrap}>
            <Text style={[styles.resultTitle, { color: palette.success }]}>
              数独通关！用时 {formatElapsedTime(elapsedMs)} · 已用提示 {state.hintsUsed} 次
            </Text>
          </View>
          <Pressable
            testID="sudoku-play-again-btn"
            accessibilityRole="button"
            onPress={handleResetGame}
            style={[styles.smallBtn, { backgroundColor: palette.success }]}
          >
            <Text style={[styles.smallBtnText, { color: '#FFFFFF' }]}>下一题</Text>
          </Pressable>
        </View>
      ) : null}

      {feedbackNotice && !isWon ? (
        <View
          testID="sudoku-feedback-bar"
          style={[
            styles.feedbackBar,
            { backgroundColor: palette.infoBg, borderBottomColor: palette.infoBorder },
          ]}
        >
          <Text style={[styles.feedbackText, { color: palette.ink }]}>{feedbackNotice}</Text>
        </View>
      ) : null}

      <View
        testID={`sudoku-workspace-${layout.controlsPlacement}`}
        style={[
          styles.workspace,
          layout.controlsPlacement === 'side' ? styles.workspaceRow : styles.workspaceColumn,
        ]}
      >
        <View style={styles.boardArea}>
          <ScrollView contentContainerStyle={styles.scrollCenter}>
            <View
              testID="sudoku-board"
              style={[
                styles.boardFrame,
                webBoardStyle,
                {
                  margin: SUDOKU_BOARD_MARGIN,
                  width: layout.boardSize + 5,
                  height: layout.boardSize + 5,
                  backgroundColor: palette.sudokuBoardBg,
                  borderColor: palette.sudokuGridThick,
                },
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
                        palette={palette}
                        onPressCell={handleCellPress}
                      />
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>

          {isEffectivePaused && isPlaying ? (
            <View
              testID="sudoku-pause-overlay"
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
                  计时已暂停，盘面已遮挡防止偷看。点击继续即可恢复作答。
                </Text>
                {manualPaused ? (
                  <Pressable
                    testID="sudoku-resume-btn"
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
          testID="sudoku-help-modal"
          style={[styles.helpBackdrop, { backgroundColor: palette.scrim }]}
        >
          <View
            style={[
              styles.modalCard,
              styles.helpCard,
              { backgroundColor: palette.surface, borderColor: palette.cardBorder },
            ]}
          >
            <Text style={[styles.modalTitle, { color: palette.ink }]}>数独玩法说明</Text>
            <Text style={[styles.modalBody, { color: palette.inkMuted }]}>
              • 目标：在 9×9 棋盘中填入 1 到 9，使每行、每列及每个 3×3 宫格内均不重复。{'\n'}
              • 双填写模式：可选择「先选格再填数」，或切换「锁定数字连填」后选中数字连续点击目标格快速填写。{'\n'}
              • 草稿联动：开启草稿后可标记候选数；填入正式数字时自动清除同行、同列、同宫的同数字草稿，撤销会一并恢复。{'\n'}
              • 冲突标记：仅标示同行、同列、同宫重复数字（红字加下划线与角标 !），不提前剧透答案。{'\n'}
              • 视觉区分：预置数字为加粗字重，玩家填入数字带底部小点标记，方便亮暗主题下快速分辨。
            </Text>
            <Pressable
              testID="sudoku-help-close-btn"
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
    minWidth: 200,
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  feedbackBar: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  feedbackText: {
    fontSize: 12,
    fontWeight: '600',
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
  boardFrame: {
    borderWidth: 2.5,
    borderRadius: 8,
    overflow: 'hidden',
  },
  boardRow: {
    flexDirection: 'row',
  },
  cell: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cellValueWrap: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cellValue: {
    fontVariant: ['tabular-nums'],
  },
  enteredDot: {
    position: 'absolute',
    bottom: 3,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  conflictBadge: {
    position: 'absolute',
    top: 1,
    right: 3,
    fontSize: 10,
    fontWeight: '800',
  },
  notesGrid: {
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 1,
  },
  noteSlot: {
    width: '33.33%',
    height: '33.33%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteText: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  controlsPanel: {
    padding: 14,
    gap: 12,
  },
  controlsSide: {
    width: 300,
    borderLeftWidth: 1,
    justifyContent: 'flex-start',
  },
  controlsBottom: {
    borderTopWidth: 1,
  },
  section: {
    gap: 6,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  rowGap: {
    flexDirection: 'row',
    gap: 8,
  },
  segBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  segBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  toolRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  toolBtn: {
    flexGrow: 1,
    flexBasis: '22%',
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  toolBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  numpadGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  numBtn: {
    width: '31%',
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  numBtnDigit: {
    fontSize: 17,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  numBtnSub: {
    fontSize: 10,
    fontWeight: '600',
  },
  diffRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  diffBtn: {
    flexGrow: 1,
    flexBasis: '22%',
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  diffTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  diffMeta: {
    fontSize: 10,
  },
  confirmBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  confirmText: {
    fontSize: 12,
    fontWeight: '600',
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
  },
  smallBtn: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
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
