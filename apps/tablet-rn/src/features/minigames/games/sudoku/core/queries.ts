import { ALL_UNITS, PEER_INDICES } from './solver';
import { digitToBit, isValidCellIndex, SUDOKU_BOARD_SIZE } from './types';
import type { SudokuCellValue, SudokuDigit, SudokuHighlights, SudokuState } from './types';

/**
 * Returns all cell indices that have a duplicate non-zero digit in the same
 * row, column, or 3x3 box.
 * IMPORTANT: Never compares against `solution` — conflicts are strictly
 * peer duplicates.
 */
export function getConflictCells(values: readonly SudokuCellValue[]): ReadonlySet<number> {
  const conflicts = new Set<number>();
  if (values.length !== SUDOKU_BOARD_SIZE) return conflicts;

  for (let u = 0; u < ALL_UNITS.length; u++) {
    const unit = ALL_UNITS[u] ?? [];
    const firstSeen = new Int8Array(10);
    firstSeen.fill(-1);

    for (let k = 0; k < unit.length; k++) {
      const idx = unit[k] ?? 0;
      const v = values[idx] ?? 0;
      if (v === 0) continue;
      const prev = firstSeen[v] ?? -1;
      if (prev === -1) {
        firstSeen[v] = idx;
      } else {
        conflicts.add(prev);
        conflicts.add(idx);
      }
    }
  }

  return conflicts;
}

/**
 * A Sudoku board is complete iff all 81 cells are filled (1..9) and there are zero conflicts.
 */
export function isBoardComplete(values: readonly SudokuCellValue[]): boolean {
  if (values.length !== SUDOKU_BOARD_SIZE) return false;
  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    const v = values[i] ?? 0;
    if (v < 1 || v > 9) return false;
  }
  return getConflictCells(values).size === 0;
}

/**
 * Computes UI highlight sets for the current state:
 * - peerCells: cells in the same row, column, or 3x3 box as selectedCell (excluding selectedCell)
 * - sameDigitCells: cells sharing the active digit (selectedCell's digit, or lockedDigit in digitLock mode)
 * - conflictCells: cells involved in row/col/box duplicate conflicts
 */
export function getHighlights(state: SudokuState): SudokuHighlights {
  const selectedCell = isValidCellIndex(state.selectedCell) ? state.selectedCell : null;
  const peerCells = new Set<number>();
  const sameDigitCells = new Set<number>();
  const conflictCells = getConflictCells(state.values);

  if (selectedCell !== null) {
    const peers = PEER_INDICES[selectedCell] ?? [];
    for (let i = 0; i < peers.length; i++) {
      const p = peers[i];
      if (p !== undefined) peerCells.add(p);
    }
  }

  const selectedVal = selectedCell !== null ? (state.values[selectedCell] ?? 0) : 0;
  const activeDigit: SudokuDigit | null =
    selectedVal !== 0
      ? selectedVal
      : state.inputMode === 'digitLock'
        ? state.lockedDigit
        : null;

  if (activeDigit !== null) {
    for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
      if ((state.values[i] ?? 0) === activeDigit) {
        sameDigitCells.add(i);
      }
    }
  }

  return {
    selectedCell,
    peerCells,
    sameDigitCells,
    conflictCells,
  };
}

export function hasNote(notesMask: number, digit: SudokuDigit): boolean {
  return (notesMask & digitToBit(digit)) !== 0;
}

export function getCellNotes(notesMask: number): SudokuDigit[] {
  const result: SudokuDigit[] = [];
  for (let d = 1; d <= 9; d++) {
    const digit = d as SudokuDigit;
    if (hasNote(notesMask, digit)) {
      result.push(digit);
    }
  }
  return result;
}

export function getDigitCounts(values: readonly SudokuCellValue[]): Record<SudokuDigit, number> {
  const counts: Record<SudokuDigit, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
  };
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    if (v >= 1 && v <= 9) {
      counts[v as SudokuDigit] += 1;
    }
  }
  return counts;
}
