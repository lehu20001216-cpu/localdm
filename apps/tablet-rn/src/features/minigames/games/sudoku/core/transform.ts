import { pickRandomIndex, SUDOKU_BOARD_SIZE } from './types';
import type { Rng } from './types';

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = pickRandomIndex(i + 1, rng);
    const tmp = arr[i];
    const swap = arr[j];
    if (tmp !== undefined && swap !== undefined) {
      arr[i] = swap;
      arr[j] = tmp;
    }
  }
  return arr;
}

export interface SudokuTransformResult {
  readonly puzzle: string;
  readonly solution: string;
}

/**
 * Applies a full random solution-preserving (isomorphic) Sudoku transformation:
 * 1. Digit permutation (1..9)
 * 2. Row swaps within each 3-row band
 * 3. Column swaps within each 3-col stack
 * 4. Band swaps (3-row groups)
 * 5. Stack swaps (3-col groups)
 * 6. Matrix transpose (50% probability)
 */
export function transformPuzzle(
  puzzle: string,
  solution: string,
  rng: Rng,
): SudokuTransformResult {
  if (puzzle.length !== SUDOKU_BOARD_SIZE || solution.length !== SUDOKU_BOARD_SIZE) {
    throw new Error('Sudoku puzzle and solution must each be 81 characters long.');
  }

  // 1. Digit permutation: index 0 -> '0', index 1..9 -> permuted '1'..'9'
  const permDigits = shuffled(['1', '2', '3', '4', '5', '6', '7', '8', '9'], rng);
  const digitMap: readonly string[] = ['0', ...permDigits];

  // 2 & 4. Band permutation + intra-band row permutations -> rowMap[newR] = oldR
  const bandOrder = shuffled([0, 1, 2], rng);
  const rowMap: number[] = [];
  for (const band of bandOrder) {
    const intra = shuffled([0, 1, 2], rng);
    for (const offset of intra) {
      rowMap.push(band * 3 + offset);
    }
  }

  // 3 & 5. Stack permutation + intra-stack col permutations -> colMap[newC] = oldC
  const stackOrder = shuffled([0, 1, 2], rng);
  const colMap: number[] = [];
  for (const stack of stackOrder) {
    const intra = shuffled([0, 1, 2], rng);
    for (const offset of intra) {
      colMap.push(stack * 3 + offset);
    }
  }

  // 6. Transpose with 50% probability
  const transpose = pickRandomIndex(2, rng) === 1;

  const outPuzzle: string[] = new Array<string>(SUDOKU_BOARD_SIZE);
  const outSolution: string[] = new Array<string>(SUDOKU_BOARD_SIZE);

  for (let newR = 0; newR < 9; newR++) {
    for (let newC = 0; newC < 9; newC++) {
      const mappedR = transpose ? (rowMap[newC] ?? 0) : (rowMap[newR] ?? 0);
      const mappedC = transpose ? (colMap[newR] ?? 0) : (colMap[newC] ?? 0);
      const srcIdx = mappedR * 9 + mappedC;
      const dstIdx = newR * 9 + newC;

      const pDigit = puzzle.charCodeAt(srcIdx) - 48;
      const sDigit = solution.charCodeAt(srcIdx) - 48;

      outPuzzle[dstIdx] = digitMap[pDigit] ?? '0';
      outSolution[dstIdx] = digitMap[sDigit] ?? '0';
    }
  }

  return {
    puzzle: outPuzzle.join(''),
    solution: outSolution.join(''),
  };
}
