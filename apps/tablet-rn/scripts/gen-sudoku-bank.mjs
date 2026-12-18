#!/usr/bin/env node
// Deterministic offline Sudoku puzzle bank generator & verifier.
// Generates 4 tiers x 300 puzzles = 1200 unique puzzles:
//   - easy:   40-45 clues, unique solution, solvable by Naked Single + Hidden Single only
//   - medium: 34-39 clues, unique solution, solvable by Naked Single + Hidden Single only
//   - hard:   29-33 clues, unique solution
//   - expert: 25-28 clues, unique solution
//
// Usage: node apps/tablet-rn/scripts/gen-sudoku-bank.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_PATH = path.resolve(
  __dirname,
  '../src/features/minigames/games/sudoku/data/sudokuBank.ts',
);

const TIERS = [
  { name: 'easy', count: 300, minClues: 40, maxClues: 45, requireBasicLogic: true },
  { name: 'medium', count: 300, minClues: 34, maxClues: 39, requireBasicLogic: true },
  { name: 'hard', count: 300, minClues: 29, maxClues: 33, requireBasicLogic: false },
  { name: 'expert', count: 300, minClues: 25, maxClues: 28, requireBasicLogic: false },
];

const ALL_DIGITS_MASK = 0x1ff; // 9 bits: bit (d - 1) for digit d in 1..9

// Precompute geometry tables
const CELL_ROW = new Uint8Array(81);
const CELL_COL = new Uint8Array(81);
const CELL_BOX = new Uint8Array(81);
const PEERS = Array.from({ length: 81 }, () => new Uint8Array(20));
const UNITS = []; // 27 units: 9 rows + 9 cols + 9 boxes

for (let i = 0; i < 81; i++) {
  CELL_ROW[i] = Math.floor(i / 9);
  CELL_COL[i] = i % 9;
  CELL_BOX[i] = Math.floor(CELL_ROW[i] / 3) * 3 + Math.floor(CELL_COL[i] / 3);
}

for (let i = 0; i < 81; i++) {
  const r = CELL_ROW[i];
  const c = CELL_COL[i];
  const b = CELL_BOX[i];
  let idx = 0;
  for (let j = 0; j < 81; j++) {
    if (j !== i && (CELL_ROW[j] === r || CELL_COL[j] === c || CELL_BOX[j] === b)) {
      PEERS[i][idx++] = j;
    }
  }
}

for (let r = 0; r < 9; r++) {
  const unit = new Uint8Array(9);
  for (let c = 0; c < 9; c++) unit[c] = r * 9 + c;
  UNITS.push(unit);
}
for (let c = 0; c < 9; c++) {
  const unit = new Uint8Array(9);
  for (let r = 0; r < 9; r++) unit[r] = r * 9 + c;
  UNITS.push(unit);
}
for (let br = 0; br < 3; br++) {
  for (let bc = 0; bc < 3; bc++) {
    const unit = new Uint8Array(9);
    let idx = 0;
    for (let dr = 0; dr < 3; dr++) {
      for (let dc = 0; dc < 3; dc++) {
        unit[idx++] = (br * 3 + dr) * 9 + (bc * 3 + dc);
      }
    }
    UNITS.push(unit);
  }
}

// Popcount lookup for 9-bit masks (0..511)
const POPCOUNT = new Uint8Array(512);
const LOWEST_BIT_DIGIT = new Uint8Array(512);
for (let m = 1; m < 512; m++) {
  POPCOUNT[m] = POPCOUNT[m >> 1] + (m & 1);
  let bit = m & -m;
  let d = 1;
  while (bit > 1) {
    bit >>= 1;
    d++;
  }
  LOWEST_BIT_DIGIT[m] = d;
}

// Deterministic Mulberry32 PRNG
function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// Generate a complete valid 9x9 solved board using randomized MRV backtracking
function generateSolvedBoard(rng) {
  const board = new Uint8Array(81);
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);

  function fill(filledCount) {
    if (filledCount === 81) return true;

    let bestCell = -1;
    let bestCand = 0;
    let bestCount = 10;

    for (let i = 0; i < 81; i++) {
      if (board[i] !== 0) continue;
      const used = rowMask[CELL_ROW[i]] | colMask[CELL_COL[i]] | boxMask[CELL_BOX[i]];
      const cand = ALL_DIGITS_MASK & ~used;
      const cnt = POPCOUNT[cand];
      if (cnt === 0) return false;
      if (cnt < bestCount) {
        bestCount = cnt;
        bestCell = i;
        bestCand = cand;
        if (cnt === 1) break;
      }
    }

    const digits = [];
    let m = bestCand;
    while (m) {
      const bit = m & -m;
      digits.push(LOWEST_BIT_DIGIT[bit]);
      m ^= bit;
    }
    if (digits.length > 1) shuffleInPlace(digits, rng);

    const r = CELL_ROW[bestCell];
    const c = CELL_COL[bestCell];
    const b = CELL_BOX[bestCell];

    for (let k = 0; k < digits.length; k++) {
      const d = digits[k];
      const bit = 1 << (d - 1);
      board[bestCell] = d;
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;

      if (fill(filledCount + 1)) return true;

      board[bestCell] = 0;
      rowMask[r] ^= bit;
      colMask[c] ^= bit;
      boxMask[b] ^= bit;
    }
    return false;
  }

  fill(0);
  return board;
}

// Independent exact solver: MRV backtracking counting up to `limit` solutions
function countSolutions(grid, limit = 2) {
  const board = new Uint8Array(81);
  const rowMask = new Uint16Array(9);
  const colMask = new Uint16Array(9);
  const boxMask = new Uint16Array(9);
  let emptyCount = 0;

  for (let i = 0; i < 81; i++) {
    const d = grid[i];
    if (d === 0) {
      emptyCount++;
      continue;
    }
    if (d < 1 || d > 9) return { count: 0, solution: null };
    const bit = 1 << (d - 1);
    const r = CELL_ROW[i];
    const c = CELL_COL[i];
    const b = CELL_BOX[i];
    if ((rowMask[r] & bit) || (colMask[c] & bit) || (boxMask[b] & bit)) {
      return { count: 0, solution: null };
    }
    board[i] = d;
    rowMask[r] |= bit;
    colMask[c] |= bit;
    boxMask[b] |= bit;
  }

  let solutions = 0;
  let firstSolution = null;

  function search(rem) {
    if (rem === 0) {
      solutions++;
      if (!firstSolution) {
        firstSolution = Uint8Array.from(board);
      }
      return;
    }

    let bestCell = -1;
    let bestCand = 0;
    let bestCount = 10;

    for (let i = 0; i < 81; i++) {
      if (board[i] !== 0) continue;
      const used = rowMask[CELL_ROW[i]] | colMask[CELL_COL[i]] | boxMask[CELL_BOX[i]];
      const cand = ALL_DIGITS_MASK & ~used;
      const cnt = POPCOUNT[cand];
      if (cnt === 0) return;
      if (cnt < bestCount) {
        bestCount = cnt;
        bestCell = i;
        bestCand = cand;
        if (cnt === 1) break;
      }
    }

    const r = CELL_ROW[bestCell];
    const c = CELL_COL[bestCell];
    const b = CELL_BOX[bestCell];

    let m = bestCand;
    while (m) {
      const bit = m & -m;
      const d = LOWEST_BIT_DIGIT[bit];
      m ^= bit;

      board[bestCell] = d;
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;

      search(rem - 1);

      board[bestCell] = 0;
      rowMask[r] ^= bit;
      colMask[c] ^= bit;
      boxMask[b] ^= bit;

      if (solutions >= limit) return;
    }
  }

  search(emptyCount);
  return { count: solutions, solution: firstSolution };
}

// Pure logic solver: ONLY Naked Single + Hidden Single (no guessing, no backtracking)
function solveWithBasicLogic(grid) {
  const board = new Uint8Array(81);
  const cands = new Uint16Array(81);
  cands.fill(ALL_DIGITS_MASK);
  let filled = 0;

  function assign(idx, d) {
    const bit = 1 << (d - 1);
    if (board[idx] !== 0) return board[idx] === d;
    if ((cands[idx] & bit) === 0) return false;
    board[idx] = d;
    cands[idx] = 0;
    filled++;
    const peers = PEERS[idx];
    for (let k = 0; k < 20; k++) {
      const p = peers[k];
      if (board[p] === 0 && (cands[p] & bit)) {
        cands[p] ^= bit;
        if (cands[p] === 0) return false;
      }
    }
    return true;
  }

  for (let i = 0; i < 81; i++) {
    const d = grid[i];
    if (d !== 0) {
      if (!assign(i, d)) return { solved: false, board };
    }
  }

  while (filled < 81) {
    let progressed = false;

    // 1. Naked Singles
    for (let i = 0; i < 81; i++) {
      if (board[i] === 0 && POPCOUNT[cands[i]] === 1) {
        const d = LOWEST_BIT_DIGIT[cands[i]];
        if (!assign(i, d)) return { solved: false, board };
        progressed = true;
      }
    }
    if (progressed) continue;

    // 2. Hidden Singles across all 27 units (rows, cols, boxes)
    for (let u = 0; u < 27; u++) {
      const unit = UNITS[u];
      for (let d = 1; d <= 9; d++) {
        const bit = 1 << (d - 1);
        let pos = -1;
        let count = 0;
        let alreadyPlaced = false;
        for (let k = 0; k < 9; k++) {
          const cell = unit[k];
          if (board[cell] === d) {
            alreadyPlaced = true;
            break;
          }
          if (board[cell] === 0 && (cands[cell] & bit)) {
            pos = cell;
            count++;
            if (count > 1) break;
          }
        }
        if (alreadyPlaced) continue;
        if (count === 0) return { solved: false, board };
        if (count === 1) {
          if (!assign(pos, d)) return { solved: false, board };
          progressed = true;
        }
      }
    }

    if (!progressed) break;
  }

  return { solved: filled === 81, board };
}

function boardToString(board) {
  let out = '';
  for (let i = 0; i < 81; i++) out += String(board[i]);
  return out;
}

function digPuzzle(solvedBoard, targetClues, requireBasicLogic, rng) {
  const puzzle = Uint8Array.from(solvedBoard);
  const order = Array.from({ length: 81 }, (_, i) => i);
  shuffleInPlace(order, rng);

  let clues = 81;
  for (let k = 0; k < 81 && clues > targetClues; k++) {
    const idx = order[k];
    const saved = puzzle[idx];
    puzzle[idx] = 0;

    let ok = false;
    if (requireBasicLogic) {
      ok = solveWithBasicLogic(puzzle).solved;
    } else {
      ok = countSolutions(puzzle, 2).count === 1;
    }

    if (ok) {
      clues--;
    } else {
      puzzle[idx] = saved;
    }
  }

  return { puzzle, clues };
}

function generateBank() {
  const startMs = Date.now();
  const rng = createRng(0x50414c45); // "PALE" deterministic seed
  const seenPuzzles = new Set();
  const bank = {
    easy: [],
    medium: [],
    hard: [],
    expert: [],
  };

  for (const tier of TIERS) {
    const tierStart = Date.now();
    const span = tier.maxClues - tier.minClues + 1;
    let attempts = 0;

    while (bank[tier.name].length < tier.count) {
      attempts++;
      const idxInTier = bank[tier.name].length;
      // Spread target clues evenly across [minClues, maxClues]
      const targetClues = tier.minClues + (idxInTier % span);
      const solved = generateSolvedBoard(rng);
      const { puzzle, clues } = digPuzzle(solved, targetClues, tier.requireBasicLogic, rng);

      if (clues < tier.minClues || clues > tier.maxClues) {
        continue;
      }

      const puzzleStr = boardToString(puzzle);
      if (seenPuzzles.has(puzzleStr)) {
        continue;
      }

      // Independent exact solver verification
      const exact = countSolutions(puzzle, 2);
      if (exact.count !== 1 || !exact.solution) {
        continue;
      }
      const solutionStr = boardToString(exact.solution);

      // For easy/medium, double-check pure basic logic solver
      if (tier.requireBasicLogic) {
        const logic = solveWithBasicLogic(puzzle);
        if (!logic.solved || boardToString(logic.board) !== solutionStr) {
          continue;
        }
      }

      seenPuzzles.add(puzzleStr);
      bank[tier.name].push(`${puzzleStr}${solutionStr}`);
    }

    const elapsed = ((Date.now() - tierStart) / 1000).toFixed(2);
    console.log(
      `[gen-sudoku-bank] ${tier.name}: generated ${bank[tier.name].length} puzzles in ${elapsed}s (${attempts} boards tried)`,
    );
  }

  // Final end-to-end verification pass
  const verifySeen = new Set();
  let total = 0;
  for (const tier of TIERS) {
    const entries = bank[tier.name];
    if (entries.length !== tier.count) {
      throw new Error(`Tier ${tier.name} expected ${tier.count}, got ${entries.length}`);
    }
    for (let i = 0; i < entries.length; i++) {
      const packed = entries[i];
      if (packed.length !== 162) {
        throw new Error(`Invalid packed length at ${tier.name}[${i}]: ${packed.length}`);
      }
      const puzzleStr = packed.slice(0, 81);
      const solutionStr = packed.slice(81, 162);
      if (verifySeen.has(puzzleStr)) {
        throw new Error(`Duplicate puzzle detected at ${tier.name}[${i}]`);
      }
      verifySeen.add(puzzleStr);

      const grid = new Uint8Array(81);
      let clues = 0;
      for (let c = 0; c < 81; c++) {
        const v = puzzleStr.charCodeAt(c) - 48;
        grid[c] = v;
        if (v !== 0) clues++;
      }
      if (clues < tier.minClues || clues > tier.maxClues) {
        throw new Error(`Clue count ${clues} out of range for ${tier.name}[${i}]`);
      }

      const exact = countSolutions(grid, 2);
      if (exact.count !== 1 || !exact.solution || boardToString(exact.solution) !== solutionStr) {
        throw new Error(`Unique solution verification failed at ${tier.name}[${i}]`);
      }

      if (tier.requireBasicLogic) {
        const logic = solveWithBasicLogic(grid);
        if (!logic.solved || boardToString(logic.board) !== solutionStr) {
          throw new Error(`Basic logic verification failed at ${tier.name}[${i}]`);
        }
      }
      total++;
    }
  }

  const lines = [
    '// AUTO-GENERATED by apps/tablet-rn/scripts/gen-sudoku-bank.mjs — DO NOT EDIT MANUALLY.',
    '// 1200 verified offline Sudoku puzzles (300 per tier: easy, medium, hard, expert).',
    '// Each entry is 162 chars: 81-char puzzle ("0" = empty) + 81-char unique solution.',
    '',
    "export type SudokuDifficulty = 'easy' | 'medium' | 'hard' | 'expert';",
    '',
    'export interface SudokuPuzzleSeed {',
    '  readonly id: string;',
    '  readonly difficulty: SudokuDifficulty;',
    '  readonly puzzle: string;',
    '  readonly solution: string;',
    '}',
    '',
    "export const SUDOKU_DIFFICULTIES: readonly SudokuDifficulty[] = ['easy', 'medium', 'hard', 'expert'];",
    '',
    'export const SUDOKU_BANK_RAW: Readonly<Record<SudokuDifficulty, readonly string[]>> = {',
  ];

  for (const tier of TIERS) {
    lines.push(`  ${tier.name}: [`);
    for (const packed of bank[tier.name]) {
      lines.push(`    '${packed}',`);
    }
    lines.push('  ],');
  }

  lines.push('};');
  lines.push('');
  lines.push('const parsedCache: Partial<Record<SudokuDifficulty, readonly SudokuPuzzleSeed[]>> = {};');
  lines.push('');
  lines.push('export function getSudokuBank(difficulty: SudokuDifficulty): readonly SudokuPuzzleSeed[] {');
  lines.push('  const cached = parsedCache[difficulty];');
  lines.push('  if (cached) return cached;');
  lines.push('  const raw = SUDOKU_BANK_RAW[difficulty];');
  lines.push('  const parsed: SudokuPuzzleSeed[] = raw.map((packed, index) => ({');
  lines.push("    id: `${difficulty}-${String(index + 1).padStart(3, '0')}`,");
  lines.push('    difficulty,');
  lines.push('    puzzle: packed.slice(0, 81),');
  lines.push('    solution: packed.slice(81, 162),');
  lines.push('  }));');
  lines.push('  parsedCache[difficulty] = parsed;');
  lines.push('  return parsed;');
  lines.push('}');
  lines.push('');

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${lines.join('\n')}`, 'utf8');

  const totalElapsed = ((Date.now() - startMs) / 1000).toFixed(2);
  console.log(
    `[gen-sudoku-bank] Verified & wrote ${total} puzzles to ${path.relative(process.cwd(), OUTPUT_PATH)} in ${totalElapsed}s`,
  );
}

generateBank();
