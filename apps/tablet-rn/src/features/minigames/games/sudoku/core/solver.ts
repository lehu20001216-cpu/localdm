import { ALL_NOTES_MASK, SUDOKU_BOARD_SIZE } from './types';
import type { SudokuCellValue, SudokuDigit } from './types';

// Precomputed geometry tables for 9x9 Sudoku
export const CELL_ROW: readonly number[] = Array.from({ length: SUDOKU_BOARD_SIZE }, (_, i) =>
  Math.floor(i / 9),
);
export const CELL_COL: readonly number[] = Array.from({ length: SUDOKU_BOARD_SIZE }, (_, i) => i % 9);
export const CELL_BOX: readonly number[] = Array.from(
  { length: SUDOKU_BOARD_SIZE },
  (_, i) => Math.floor(Math.floor(i / 9) / 3) * 3 + Math.floor((i % 9) / 3),
);

export const ROW_INDICES: readonly (readonly number[])[] = Array.from({ length: 9 }, (_, r) =>
  Array.from({ length: 9 }, (_, c) => r * 9 + c),
);

export const COL_INDICES: readonly (readonly number[])[] = Array.from({ length: 9 }, (_, c) =>
  Array.from({ length: 9 }, (_, r) => r * 9 + c),
);

export const BOX_INDICES: readonly (readonly number[])[] = Array.from({ length: 9 }, (_, b) => {
  const br = Math.floor(b / 3) * 3;
  const bc = (b % 3) * 3;
  const cells: number[] = [];
  for (let dr = 0; dr < 3; dr++) {
    for (let dc = 0; dc < 3; dc++) {
      cells.push((br + dr) * 9 + (bc + dc));
    }
  }
  return cells;
});

export const ALL_UNITS: readonly (readonly number[])[] = [
  ...ROW_INDICES,
  ...COL_INDICES,
  ...BOX_INDICES,
];

export const PEER_INDICES: readonly (readonly number[])[] = Array.from(
  { length: SUDOKU_BOARD_SIZE },
  (_, i) => {
    const r = Math.floor(i / 9);
    const c = i % 9;
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    const peers: number[] = [];
    for (let j = 0; j < SUDOKU_BOARD_SIZE; j++) {
      if (j === i) continue;
      const jr = Math.floor(j / 9);
      const jc = j % 9;
      const jb = Math.floor(jr / 3) * 3 + Math.floor(jc / 3);
      if (jr === r || jc === c || jb === b) {
        peers.push(j);
      }
    }
    return peers;
  },
);

export function getPeerIndices(index: number): readonly number[] {
  return PEER_INDICES[index] ?? [];
}

// 9-bit lookup tables for fast MRV & logic solving
const POPCOUNT = new Uint8Array(512);
const LOWEST_BIT_DIGIT = new Uint8Array(512);
for (let m = 1; m < 512; m++) {
  POPCOUNT[m] = (POPCOUNT[m >> 1] ?? 0) + (m & 1);
  let bit = m & -m;
  let d = 1;
  while (bit > 1) {
    bit >>= 1;
    d++;
  }
  LOWEST_BIT_DIGIT[m] = d;
}

export function parseGridInput(grid: readonly number[] | string): Uint8Array | null {
  if (grid.length !== SUDOKU_BOARD_SIZE) return null;
  const out = new Uint8Array(SUDOKU_BOARD_SIZE);
  if (typeof grid === 'string') {
    for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
      const code = grid.charCodeAt(i) - 48;
      if (code < 0 || code > 9) return null;
      out[i] = code;
    }
  } else {
    for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
      const v = grid[i];
      if (v === undefined || !Number.isInteger(v) || v < 0 || v > 9) return null;
      out[i] = v;
    }
  }
  return out;
}

export function isValidSolvedBoard(grid: readonly number[] | string): boolean {
  const parsed = parseGridInput(grid);
  if (!parsed) return false;
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);

  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    const d = parsed[i] ?? 0;
    if (d < 1 || d > 9) return false;
    const bit = 1 << (d - 1);
    const r = CELL_ROW[i] ?? 0;
    const c = CELL_COL[i] ?? 0;
    const b = CELL_BOX[i] ?? 0;
    if (((rowMask[r] ?? 0) & bit) !== 0) return false;
    if (((colMask[c] ?? 0) & bit) !== 0) return false;
    if (((boxMask[b] ?? 0) & bit) !== 0) return false;
    rowMask[r] = (rowMask[r] ?? 0) | bit;
    colMask[c] = (colMask[c] ?? 0) | bit;
    boxMask[b] = (boxMask[b] ?? 0) | bit;
  }
  return true;
}

export interface ExactSolveResult {
  readonly count: number;
  readonly solution: SudokuDigit[] | null;
}

/**
 * Independent exact solver using bitmask MRV backtracking.
 * Counts solutions up to `limit` (default 2) and returns the first solution found.
 */
export function countSolutions(grid: readonly number[] | string, limit = 2): ExactSolveResult {
  const parsed = parseGridInput(grid);
  if (!parsed || limit <= 0) return { count: 0, solution: null };

  const board = new Uint8Array(SUDOKU_BOARD_SIZE);
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  let emptyCount = 0;

  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    const d = parsed[i] ?? 0;
    if (d === 0) {
      emptyCount++;
      continue;
    }
    const bit = 1 << (d - 1);
    const r = CELL_ROW[i] ?? 0;
    const c = CELL_COL[i] ?? 0;
    const b = CELL_BOX[i] ?? 0;
    if (
      ((rowMask[r] ?? 0) & bit) !== 0 ||
      ((colMask[c] ?? 0) & bit) !== 0 ||
      ((boxMask[b] ?? 0) & bit) !== 0
    ) {
      return { count: 0, solution: null };
    }
    board[i] = d;
    rowMask[r] = (rowMask[r] ?? 0) | bit;
    colMask[c] = (colMask[c] ?? 0) | bit;
    boxMask[b] = (boxMask[b] ?? 0) | bit;
  }

  let solutions = 0;
  let firstSolution: SudokuDigit[] | null = null;

  function search(rem: number): void {
    if (rem === 0) {
      solutions++;
      if (!firstSolution) {
        firstSolution = Array.from(board) as SudokuDigit[];
      }
      return;
    }

    let bestCell = -1;
    let bestCand = 0;
    let bestCount = 10;

    for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
      if ((board[i] ?? 0) !== 0) continue;
      const r = CELL_ROW[i] ?? 0;
      const c = CELL_COL[i] ?? 0;
      const b = CELL_BOX[i] ?? 0;
      const used = (rowMask[r] ?? 0) | (colMask[c] ?? 0) | (boxMask[b] ?? 0);
      const cand = ALL_NOTES_MASK & ~used;
      const cnt = POPCOUNT[cand] ?? 0;
      if (cnt === 0) return;
      if (cnt < bestCount) {
        bestCount = cnt;
        bestCell = i;
        bestCand = cand;
        if (cnt === 1) break;
      }
    }

    if (bestCell === -1) return;

    const r = CELL_ROW[bestCell] ?? 0;
    const c = CELL_COL[bestCell] ?? 0;
    const b = CELL_BOX[bestCell] ?? 0;

    let m = bestCand;
    while (m !== 0) {
      const bit = m & -m;
      const d = LOWEST_BIT_DIGIT[bit] ?? 0;
      m ^= bit;

      board[bestCell] = d;
      rowMask[r] = (rowMask[r] ?? 0) | bit;
      colMask[c] = (colMask[c] ?? 0) | bit;
      boxMask[b] = (boxMask[b] ?? 0) | bit;

      search(rem - 1);

      board[bestCell] = 0;
      rowMask[r] = (rowMask[r] ?? 0) ^ bit;
      colMask[c] = (colMask[c] ?? 0) ^ bit;
      boxMask[b] = (boxMask[b] ?? 0) ^ bit;

      if (solutions >= limit) return;
    }
  }

  search(emptyCount);
  return { count: solutions, solution: firstSolution };
}

export interface BasicLogicSolveResult {
  readonly solved: boolean;
  readonly grid: SudokuCellValue[];
  readonly nakedSingles: number;
  readonly hiddenSingles: number;
}

/**
 * Pure logic solver using ONLY Naked Single and Hidden Single (no guessing/backtracking).
 */
export function solveWithBasicLogic(grid: readonly number[] | string): BasicLogicSolveResult {
  const parsed = parseGridInput(grid);
  if (!parsed) {
    return {
      solved: false,
      grid: Array.from({ length: SUDOKU_BOARD_SIZE }, () => 0),
      nakedSingles: 0,
      hiddenSingles: 0,
    };
  }

  const board = new Uint8Array(SUDOKU_BOARD_SIZE);
  const cands = new Uint16Array(SUDOKU_BOARD_SIZE);
  cands.fill(ALL_NOTES_MASK);
  let filled = 0;
  let nakedSingles = 0;
  let hiddenSingles = 0;

  function assign(idx: number, d: number): boolean {
    const bit = 1 << (d - 1);
    const current = board[idx] ?? 0;
    if (current !== 0) return current === d;
    if (((cands[idx] ?? 0) & bit) === 0) return false;
    board[idx] = d;
    cands[idx] = 0;
    filled++;

    const peers = PEER_INDICES[idx] ?? [];
    for (let k = 0; k < peers.length; k++) {
      const p = peers[k] ?? 0;
      if ((board[p] ?? 0) === 0 && ((cands[p] ?? 0) & bit) !== 0) {
        const nextMask = (cands[p] ?? 0) ^ bit;
        cands[p] = nextMask;
        if (nextMask === 0) return false;
      }
    }
    return true;
  }

  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    const d = parsed[i] ?? 0;
    if (d !== 0) {
      if (!assign(i, d)) {
        return {
          solved: false,
          grid: Array.from(board) as SudokuCellValue[],
          nakedSingles,
          hiddenSingles,
        };
      }
    }
  }

  while (filled < SUDOKU_BOARD_SIZE) {
    let progressed = false;

    // 1. Naked Singles
    for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
      const mask = cands[i] ?? 0;
      if ((board[i] ?? 0) === 0 && (POPCOUNT[mask] ?? 0) === 1) {
        const d = LOWEST_BIT_DIGIT[mask] ?? 0;
        if (!assign(i, d)) {
          return {
            solved: false,
            grid: Array.from(board) as SudokuCellValue[],
            nakedSingles,
            hiddenSingles,
          };
        }
        nakedSingles++;
        progressed = true;
      }
    }
    if (progressed) continue;

    // 2. Hidden Singles across all 27 units (9 rows, 9 cols, 9 boxes)
    for (let u = 0; u < ALL_UNITS.length; u++) {
      const unit = ALL_UNITS[u] ?? [];
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << (d - 1);
        let pos = -1;
        let count = 0;
        let alreadyPlaced = false;
        for (let k = 0; k < unit.length; k++) {
          const cell = unit[k] ?? 0;
          if ((board[cell] ?? 0) === d) {
            alreadyPlaced = true;
            break;
          }
          if ((board[cell] ?? 0) === 0 && ((cands[cell] ?? 0) & bit) !== 0) {
            pos = cell;
            count++;
            if (count > 1) break;
          }
        }
        if (alreadyPlaced) continue;
        if (count === 0) {
          return {
            solved: false,
            grid: Array.from(board) as SudokuCellValue[],
            nakedSingles,
            hiddenSingles,
          };
        }
        if (count === 1 && pos !== -1) {
          if (!assign(pos, d)) {
            return {
              solved: false,
              grid: Array.from(board) as SudokuCellValue[],
              nakedSingles,
              hiddenSingles,
            };
          }
          hiddenSingles++;
          progressed = true;
        }
      }
    }

    if (!progressed) break;
  }

  return {
    solved: filled === SUDOKU_BOARD_SIZE,
    grid: Array.from(board) as SudokuCellValue[],
    nakedSingles,
    hiddenSingles,
  };
}
