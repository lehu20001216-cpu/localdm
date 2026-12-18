import type { SudokuDifficulty, SudokuPuzzleSeed } from '../data/sudokuBank';

export type { SudokuDifficulty, SudokuPuzzleSeed };
export { SUDOKU_DIFFICULTIES } from '../data/sudokuBank';

export type SudokuDigit = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type SudokuCellValue = 0 | SudokuDigit;
export type SudokuInputMode = 'cellFirst' | 'digitLock';
export type SudokuGameStatus = 'playing' | 'won';
export type Rng = () => number;

export const SUDOKU_SCHEMA_VERSION = 1 as const;
export const SUDOKU_BOARD_SIZE = 81 as const;
export const SUDOKU_MAX_UNDO = 120 as const;
export const ALL_NOTES_MASK = 0x1ff as const; // 9 bits: bit (d - 1) for digit d in 1..9

export interface SudokuCellChange {
  readonly index: number;
  readonly prevValue: SudokuCellValue;
  readonly prevNotes: number;
}

export interface SudokuUndoStep {
  readonly changes: readonly SudokuCellChange[];
  readonly prevSelectedCell: number | null;
}

export interface SudokuState {
  readonly schemaVersion: typeof SUDOKU_SCHEMA_VERSION;
  readonly puzzleId: string;
  readonly difficulty: SudokuDifficulty;
  readonly givens: readonly boolean[];
  readonly values: readonly SudokuCellValue[];
  readonly solution: readonly SudokuDigit[];
  readonly notes: readonly number[];
  readonly selectedCell: number | null;
  readonly inputMode: SudokuInputMode;
  readonly lockedDigit: SudokuDigit | null;
  readonly notesMode: boolean;
  readonly hintsUsed: number;
  readonly status: SudokuGameStatus;
  readonly undoStack: readonly SudokuUndoStep[];
}

export interface SudokuHighlights {
  readonly selectedCell: number | null;
  readonly peerCells: ReadonlySet<number>;
  readonly sameDigitCells: ReadonlySet<number>;
  readonly conflictCells: ReadonlySet<number>;
}

export type SudokuAction =
  | { readonly type: 'selectCell'; readonly index: number | null }
  | { readonly type: 'inputDigit'; readonly digit: SudokuDigit }
  | { readonly type: 'toggleNote'; readonly digit: SudokuDigit; readonly index?: number }
  | { readonly type: 'erase'; readonly index?: number }
  | { readonly type: 'hint'; readonly index?: number }
  | { readonly type: 'undo' }
  | { readonly type: 'setInputMode'; readonly mode: SudokuInputMode }
  | { readonly type: 'setLockedDigit'; readonly digit: SudokuDigit | null }
  | { readonly type: 'setNotesMode'; readonly enabled: boolean }
  | { readonly type: 'toggleNotesMode' }
  | {
      readonly type: 'newGame';
      readonly difficulty: SudokuDifficulty;
      readonly playedIds?: readonly string[];
    };

export function isValidCellIndex(index: unknown): index is number {
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < SUDOKU_BOARD_SIZE;
}

export function isValidDigit(digit: unknown): digit is SudokuDigit {
  return typeof digit === 'number' && Number.isInteger(digit) && digit >= 1 && digit <= 9;
}

export function isValidCellValue(value: unknown): value is SudokuCellValue {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9;
}

export function isValidDifficulty(value: unknown): value is SudokuDifficulty {
  return value === 'easy' || value === 'medium' || value === 'hard' || value === 'expert';
}

export function isValidInputMode(value: unknown): value is SudokuInputMode {
  return value === 'cellFirst' || value === 'digitLock';
}

export function digitToBit(digit: SudokuDigit): number {
  return 1 << (digit - 1);
}

export function pickRandomIndex(length: number, rng: Rng): number {
  if (length <= 1) return 0;
  const raw = rng();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999999999, Math.max(0, raw)) : 0;
  return Math.floor(clamped * length);
}
