import { getSudokuBank } from '../data/sudokuBank';
import { pickRandomIndex } from './types';
import type { Rng, SudokuDifficulty, SudokuPuzzleSeed } from './types';

/**
 * Selects a Sudoku seed for the given difficulty.
 * Prioritizes puzzles whose `id` is not in `playedIds`.
 * Once all puzzles in the tier have been played, cycles by choosing uniformly from the full tier.
 */
export function pickSudokuSeed(
  difficulty: SudokuDifficulty,
  playedIds: readonly string[],
  rng: Rng,
  bankOverride?: readonly SudokuPuzzleSeed[],
): SudokuPuzzleSeed {
  const pool = bankOverride
    ? bankOverride.filter((item) => item.difficulty === difficulty)
    : getSudokuBank(difficulty);

  if (pool.length === 0) {
    throw new Error(`No Sudoku puzzles available for difficulty "${difficulty}".`);
  }

  const playedSet = new Set(playedIds);
  const unplayed = pool.filter((item) => !playedSet.has(item.id));
  const candidates = unplayed.length > 0 ? unplayed : pool;
  const chosen = candidates[pickRandomIndex(candidates.length, rng)];
  if (!chosen) {
    throw new Error(`Failed to select Sudoku puzzle for difficulty "${difficulty}".`);
  }
  return chosen;
}
