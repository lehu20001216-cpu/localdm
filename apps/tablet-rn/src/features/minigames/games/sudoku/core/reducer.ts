import { pickSudokuSeed } from './picker';
import { isBoardComplete } from './queries';
import { PEER_INDICES } from './solver';
import { transformPuzzle } from './transform';
import {
  digitToBit,
  isValidCellIndex,
  isValidDifficulty,
  isValidDigit,
  isValidInputMode,
  pickRandomIndex,
  SUDOKU_BOARD_SIZE,
  SUDOKU_MAX_UNDO,
  SUDOKU_SCHEMA_VERSION,
} from './types';
import type {
  Rng,
  SudokuAction,
  SudokuCellChange,
  SudokuCellValue,
  SudokuDifficulty,
  SudokuDigit,
  SudokuPuzzleSeed,
  SudokuState,
  SudokuUndoStep,
} from './types';

export interface CreateSudokuGameOptions {
  readonly playedIds?: readonly string[];
  readonly seed?: SudokuPuzzleSeed;
  readonly bankOverride?: readonly SudokuPuzzleSeed[];
  readonly skipTransform?: boolean;
}

export function createSudokuGame(
  difficulty: SudokuDifficulty,
  rng: Rng,
  options?: CreateSudokuGameOptions,
): SudokuState {
  const safeDifficulty: SudokuDifficulty = isValidDifficulty(difficulty) ? difficulty : 'easy';
  const seed =
    options?.seed ??
    pickSudokuSeed(safeDifficulty, options?.playedIds ?? [], rng, options?.bankOverride);

  const transformed = options?.skipTransform
    ? { puzzle: seed.puzzle, solution: seed.solution }
    : transformPuzzle(seed.puzzle, seed.solution, rng);

  const givens: boolean[] = new Array<boolean>(SUDOKU_BOARD_SIZE);
  const values: SudokuCellValue[] = new Array<SudokuCellValue>(SUDOKU_BOARD_SIZE);
  const solution: SudokuDigit[] = new Array<SudokuDigit>(SUDOKU_BOARD_SIZE);
  const notes: number[] = new Array<number>(SUDOKU_BOARD_SIZE).fill(0);

  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    const pVal = (transformed.puzzle.charCodeAt(i) - 48) as SudokuCellValue;
    const sVal = (transformed.solution.charCodeAt(i) - 48) as SudokuDigit;
    givens[i] = pVal !== 0;
    values[i] = pVal;
    solution[i] = sVal;
  }

  return {
    schemaVersion: SUDOKU_SCHEMA_VERSION,
    puzzleId: seed.id,
    difficulty: seed.difficulty,
    givens,
    values,
    solution,
    notes,
    selectedCell: null,
    inputMode: 'cellFirst',
    lockedDigit: null,
    notesMode: false,
    hintsUsed: 0,
    status: isBoardComplete(values) ? 'won' : 'playing',
    undoStack: [],
  };
}

function pushUndoStep(
  undoStack: readonly SudokuUndoStep[],
  step: SudokuUndoStep,
): readonly SudokuUndoStep[] {
  const next = [...undoStack, step];
  if (next.length > SUDOKU_MAX_UNDO) {
    return next.slice(next.length - SUDOKU_MAX_UNDO);
  }
  return next;
}

function applyPlaceDigit(
  state: SudokuState,
  target: number,
  digit: SudokuDigit,
  extraHintsUsed = 0,
  nextSelectedCell: number | null = state.selectedCell,
): SudokuState {
  if (state.status !== 'playing') return state;
  if (!isValidCellIndex(target) || !isValidDigit(digit)) return state;
  if (state.givens[target] === true) return state;

  const prevValue = state.values[target] ?? 0;
  const prevNotes = state.notes[target] ?? 0;
  if (prevValue === digit && prevNotes === 0) {
    if (nextSelectedCell !== state.selectedCell) {
      return { ...state, selectedCell: nextSelectedCell };
    }
    return state;
  }

  const nextValues = state.values.slice();
  const nextNotes = state.notes.slice();
  const changes: SudokuCellChange[] = [
    { index: target, prevValue, prevNotes },
  ];

  nextValues[target] = digit;
  nextNotes[target] = 0;

  // Auto-clear the same candidate digit from all peers in the same row, col, and 3x3 box
  const bit = digitToBit(digit);
  const peers = PEER_INDICES[target] ?? [];
  for (let i = 0; i < peers.length; i++) {
    const p = peers[i];
    if (p === undefined) continue;
    const peerNotes = nextNotes[p] ?? 0;
    if ((peerNotes & bit) !== 0) {
      changes.push({
        index: p,
        prevValue: nextValues[p] ?? 0,
        prevNotes: peerNotes,
      });
      nextNotes[p] = peerNotes & ~bit;
    }
  }

  const undoStep: SudokuUndoStep = {
    changes,
    prevSelectedCell: state.selectedCell,
  };

  const won = isBoardComplete(nextValues);

  return {
    ...state,
    values: nextValues,
    notes: nextNotes,
    selectedCell: nextSelectedCell,
    hintsUsed: state.hintsUsed + extraHintsUsed,
    status: won ? 'won' : 'playing',
    undoStack: pushUndoStep(state.undoStack, undoStep),
  };
}

function applyToggleNote(
  state: SudokuState,
  target: number,
  digit: SudokuDigit,
  nextSelectedCell: number | null = state.selectedCell,
): SudokuState {
  if (state.status !== 'playing') return state;
  if (!isValidCellIndex(target) || !isValidDigit(digit)) return state;
  if (state.givens[target] === true) return state;

  const prevValue = state.values[target] ?? 0;
  if (prevValue !== 0) {
    if (nextSelectedCell !== state.selectedCell) {
      return { ...state, selectedCell: nextSelectedCell };
    }
    return state;
  }

  const prevNotes = state.notes[target] ?? 0;
  const nextNotes = state.notes.slice();
  nextNotes[target] = prevNotes ^ digitToBit(digit);

  const undoStep: SudokuUndoStep = {
    changes: [{ index: target, prevValue: 0, prevNotes }],
    prevSelectedCell: state.selectedCell,
  };

  return {
    ...state,
    notes: nextNotes,
    selectedCell: nextSelectedCell,
    undoStack: pushUndoStep(state.undoStack, undoStep),
  };
}

function applyErase(state: SudokuState, target: number): SudokuState {
  if (state.status !== 'playing') return state;
  if (!isValidCellIndex(target)) return state;
  if (state.givens[target] === true) return state;

  const prevValue = state.values[target] ?? 0;
  const prevNotes = state.notes[target] ?? 0;
  if (prevValue === 0 && prevNotes === 0) return state;

  const nextValues = state.values.slice();
  const nextNotes = state.notes.slice();
  nextValues[target] = 0;
  nextNotes[target] = 0;

  const undoStep: SudokuUndoStep = {
    changes: [{ index: target, prevValue, prevNotes }],
    prevSelectedCell: state.selectedCell,
  };

  return {
    ...state,
    values: nextValues,
    notes: nextNotes,
    undoStack: pushUndoStep(state.undoStack, undoStep),
  };
}

function applyHint(state: SudokuState, explicitIndex: number | undefined, rng: Rng): SudokuState {
  if (state.status !== 'playing') return state;

  let target: number | null = null;

  if (
    explicitIndex !== undefined &&
    isValidCellIndex(explicitIndex) &&
    state.givens[explicitIndex] !== true &&
    (state.values[explicitIndex] ?? 0) !== state.solution[explicitIndex]
  ) {
    target = explicitIndex;
  } else if (
    state.selectedCell !== null &&
    isValidCellIndex(state.selectedCell) &&
    state.givens[state.selectedCell] !== true &&
    (state.values[state.selectedCell] ?? 0) !== state.solution[state.selectedCell]
  ) {
    target = state.selectedCell;
  } else {
    const emptyCandidates: number[] = [];
    const wrongCandidates: number[] = [];
    for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
      if (state.givens[i] === true) continue;
      const v = state.values[i] ?? 0;
      if (v === 0) {
        emptyCandidates.push(i);
      } else if (v !== state.solution[i]) {
        wrongCandidates.push(i);
      }
    }
    const pool = emptyCandidates.length > 0 ? emptyCandidates : wrongCandidates;
    if (pool.length === 0) return state;
    target = pool[pickRandomIndex(pool.length, rng)] ?? null;
  }

  if (target === null) return state;
  const correctDigit = state.solution[target];
  if (!isValidDigit(correctDigit)) return state;

  return applyPlaceDigit(state, target, correctDigit, 1, target);
}

function applyUndo(state: SudokuState): SudokuState {
  if (state.status !== 'playing') return state;
  if (state.undoStack.length === 0) return state;

  const lastStep = state.undoStack[state.undoStack.length - 1];
  if (!lastStep) return state;

  const nextValues = state.values.slice();
  const nextNotes = state.notes.slice();

  for (let i = 0; i < lastStep.changes.length; i++) {
    const change = lastStep.changes[i];
    if (!change) continue;
    if (!isValidCellIndex(change.index) || state.givens[change.index] === true) continue;
    nextValues[change.index] = change.prevValue;
    nextNotes[change.index] = change.prevNotes;
  }

  return {
    ...state,
    values: nextValues,
    notes: nextNotes,
    selectedCell: lastStep.prevSelectedCell,
    undoStack: state.undoStack.slice(0, state.undoStack.length - 1),
  };
}

/**
 * Pure Sudoku state reducer: `(state, action, rng) => nextState`.
 */
export function sudokuReducer(
  state: SudokuState,
  action: SudokuAction,
  rng: Rng,
): SudokuState {
  if (!action || typeof action !== 'object') return state;

  switch (action.type) {
    case 'selectCell': {
      if (action.index === null) {
        return state.selectedCell === null ? state : { ...state, selectedCell: null };
      }
      if (!isValidCellIndex(action.index)) return state;

      if (
        state.inputMode === 'digitLock' &&
        state.lockedDigit !== null &&
        state.status === 'playing' &&
        state.givens[action.index] !== true
      ) {
        if (state.notesMode) {
          return applyToggleNote(state, action.index, state.lockedDigit, action.index);
        }
        return applyPlaceDigit(state, action.index, state.lockedDigit, 0, action.index);
      }

      if (state.selectedCell === action.index) return state;
      return { ...state, selectedCell: action.index };
    }

    case 'inputDigit': {
      if (!isValidDigit(action.digit)) return state;

      if (state.inputMode === 'digitLock') {
        if (state.lockedDigit === action.digit) return state;
        return { ...state, lockedDigit: action.digit };
      }

      if (state.selectedCell === null) return state;
      if (state.notesMode) {
        return applyToggleNote(state, state.selectedCell, action.digit);
      }
      return applyPlaceDigit(state, state.selectedCell, action.digit);
    }

    case 'toggleNote': {
      if (!isValidDigit(action.digit)) return state;
      const target = action.index !== undefined ? action.index : state.selectedCell;
      if (target === null || !isValidCellIndex(target)) return state;
      return applyToggleNote(state, target, action.digit);
    }

    case 'erase': {
      const target = action.index !== undefined ? action.index : state.selectedCell;
      if (target === null || !isValidCellIndex(target)) return state;
      return applyErase(state, target);
    }

    case 'hint': {
      if (action.index !== undefined && !isValidCellIndex(action.index)) return state;
      return applyHint(state, action.index, rng);
    }

    case 'undo': {
      return applyUndo(state);
    }

    case 'setInputMode': {
      if (!isValidInputMode(action.mode)) return state;
      if (state.inputMode === action.mode) return state;
      return { ...state, inputMode: action.mode };
    }

    case 'setLockedDigit': {
      if (action.digit !== null && !isValidDigit(action.digit)) return state;
      if (state.lockedDigit === action.digit) return state;
      return { ...state, lockedDigit: action.digit };
    }

    case 'setNotesMode': {
      if (typeof action.enabled !== 'boolean') return state;
      if (state.notesMode === action.enabled) return state;
      return { ...state, notesMode: action.enabled };
    }

    case 'toggleNotesMode': {
      return { ...state, notesMode: !state.notesMode };
    }

    case 'newGame': {
      if (!isValidDifficulty(action.difficulty)) return state;
      return createSudokuGame(action.difficulty, rng, {
        playedIds: action.playedIds,
      });
    }

    default:
      return state;
  }
}
