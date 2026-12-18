import { isBoardComplete } from './queries';
import { isValidSolvedBoard } from './solver';
import {
  ALL_NOTES_MASK,
  isValidCellIndex,
  isValidCellValue,
  isValidDifficulty,
  isValidDigit,
  isValidInputMode,
  SUDOKU_BOARD_SIZE,
  SUDOKU_MAX_UNDO,
  SUDOKU_SCHEMA_VERSION,
} from './types';
import type {
  SudokuCellChange,
  SudokuCellValue,
  SudokuDigit,
  SudokuState,
  SudokuUndoStep,
} from './types';

function isValidNotesMask(mask: unknown): mask is number {
  return typeof mask === 'number' && Number.isInteger(mask) && mask >= 0 && mask <= ALL_NOTES_MASK;
}

export function serializeSudokuState(state: SudokuState): string {
  return JSON.stringify(state);
}

/**
 * Strictly validates and deserializes a saved SudokuState from a JSON string or raw object.
 * Returns `null` on any parse error, schema version mismatch, invalid field, or broken invariant.
 */
export function deserializeSudokuState(raw: unknown): SudokuState | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.trim().length === 0) return null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const obj = parsed as Record<string, unknown>;

  if (obj.schemaVersion !== SUDOKU_SCHEMA_VERSION) return null;
  if (typeof obj.puzzleId !== 'string' || obj.puzzleId.trim().length === 0) return null;
  if (!isValidDifficulty(obj.difficulty)) return null;

  if (
    !Array.isArray(obj.givens) ||
    !Array.isArray(obj.values) ||
    !Array.isArray(obj.solution) ||
    !Array.isArray(obj.notes)
  ) {
    return null;
  }

  if (
    obj.givens.length !== SUDOKU_BOARD_SIZE ||
    obj.values.length !== SUDOKU_BOARD_SIZE ||
    obj.solution.length !== SUDOKU_BOARD_SIZE ||
    obj.notes.length !== SUDOKU_BOARD_SIZE
  ) {
    return null;
  }

  const givens: boolean[] = new Array<boolean>(SUDOKU_BOARD_SIZE);
  const values: SudokuCellValue[] = new Array<SudokuCellValue>(SUDOKU_BOARD_SIZE);
  const solution: SudokuDigit[] = new Array<SudokuDigit>(SUDOKU_BOARD_SIZE);
  const notes: number[] = new Array<number>(SUDOKU_BOARD_SIZE);

  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    const g = obj.givens[i];
    const v = obj.values[i];
    const s = obj.solution[i];
    const n = obj.notes[i];

    if (typeof g !== 'boolean') return null;
    if (!isValidCellValue(v)) return null;
    if (!isValidDigit(s)) return null;
    if (!isValidNotesMask(n)) return null;

    // Given cells must always equal their solution digit and have no notes
    if (g && (v !== s || n !== 0)) return null;
    // Filled cells must have no notes
    if (v !== 0 && n !== 0) return null;

    givens[i] = g;
    values[i] = v;
    solution[i] = s;
    notes[i] = n;
  }

  if (!isValidSolvedBoard(solution)) return null;

  const selectedCell = obj.selectedCell;
  if (selectedCell !== null && !isValidCellIndex(selectedCell)) return null;

  if (!isValidInputMode(obj.inputMode)) return null;

  const lockedDigit = obj.lockedDigit;
  if (lockedDigit !== null && !isValidDigit(lockedDigit)) return null;

  if (typeof obj.notesMode !== 'boolean') return null;

  if (typeof obj.hintsUsed !== 'number' || !Number.isInteger(obj.hintsUsed) || obj.hintsUsed < 0) {
    return null;
  }

  if (obj.status !== 'playing' && obj.status !== 'won') return null;
  const boardComplete = isBoardComplete(values);
  if (obj.status === 'won' && !boardComplete) return null;
  if (obj.status === 'playing' && boardComplete) return null;

  if (!Array.isArray(obj.undoStack) || obj.undoStack.length > SUDOKU_MAX_UNDO) {
    return null;
  }

  const undoStack: SudokuUndoStep[] = [];
  for (let i = 0; i < obj.undoStack.length; i++) {
    const rawStep = obj.undoStack[i];
    if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) return null;
    const stepObj = rawStep as Record<string, unknown>;

    const prevSelectedCell = stepObj.prevSelectedCell;
    if (prevSelectedCell !== null && !isValidCellIndex(prevSelectedCell)) return null;

    if (!Array.isArray(stepObj.changes) || stepObj.changes.length === 0) return null;

    const changes: SudokuCellChange[] = [];
    for (let j = 0; j < stepObj.changes.length; j++) {
      const rawChange = stepObj.changes[j];
      if (!rawChange || typeof rawChange !== 'object' || Array.isArray(rawChange)) return null;
      const cObj = rawChange as Record<string, unknown>;
      if (!isValidCellIndex(cObj.index)) return null;
      if (givens[cObj.index] === true) return null;
      if (!isValidCellValue(cObj.prevValue)) return null;
      if (!isValidNotesMask(cObj.prevNotes)) return null;
      if (cObj.prevValue !== 0 && cObj.prevNotes !== 0) return null;

      changes.push({
        index: cObj.index,
        prevValue: cObj.prevValue,
        prevNotes: cObj.prevNotes,
      });
    }

    undoStack.push({
      changes,
      prevSelectedCell,
    });
  }

  return {
    schemaVersion: SUDOKU_SCHEMA_VERSION,
    puzzleId: obj.puzzleId,
    difficulty: obj.difficulty,
    givens,
    values,
    solution,
    notes,
    selectedCell,
    inputMode: obj.inputMode,
    lockedDigit,
    notesMode: obj.notesMode,
    hintsUsed: obj.hintsUsed,
    status: obj.status,
    undoStack,
  };
}
