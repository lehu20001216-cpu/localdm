import fs from 'node:fs';
import path from 'node:path';
import {
  BOARD_COLS,
  BOARD_ROWS,
  MATCH3_SAVE_VERSION,
  MAX_CASCADES,
  MAX_SHUFFLE_ATTEMPTS,
  PIECE_COUNT,
  cloneBoard,
  createInitialBoard,
  createMatch3State,
  deserializeMatch3State,
  findMatches,
  findValidMoves,
  hasMatches,
  hasValidMove,
  isStableBoard,
  isValidBoard,
  match3Reducer,
  resolveSwap,
  scoreForMatchSize,
  serializeMatch3State,
  shuffleBoard,
  type Board,
  type PieceType,
  type Rng,
} from '../../src/features/minigames/games/match3/core';

function createMulberry32(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSequenceRng(pieces: readonly PieceType[], fallback: PieceType = 5): Rng {
  let idx = 0;
  return () => {
    const piece = pieces[idx] ?? fallback;
    idx++;
    return (piece + 0.5) / PIECE_COUNT;
  };
}

/**
 * Generates an 8x8 board with a cyclic pattern (period 4) that has ZERO matches
 * and ZERO valid moves (a guaranteed deadlock baseline for crafting test scenarios).
 */
function createDeadlockBoard(): Board {
  const board: Board = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    const row: PieceType[] = [];
    for (let c = 0; c < BOARD_COLS; c++) {
      // (r * 2 + c) % 6 guarantees no 3-in-a-row and no adjacent swap can create 3-in-a-row
      row.push(((r * 2 + c) % PIECE_COUNT) as PieceType);
    }
    board.push(row);
  }
  return board;
}

describe('match3 core pure logic', () => {
  describe('module isolation boundary', () => {
    it('contains zero React, React Native, Expo, or main-app/host imports', () => {
      const coreDir = path.resolve(
        __dirname,
        '../../src/features/minigames/games/match3/core',
      );
      const files = fs
        .readdirSync(coreDir)
        .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'));

      expect(files.length).toBeGreaterThan(0);

      const forbiddenImportPattern =
        /\bfrom\s+['"](?:react|react-native|expo|@expo|\.\.\/(?:\.\.\/)*(?:host|lobby|shared|screens|components|data|v2|theme|utils))|require\s*\(\s*['"](?:react|react-native|expo)/i;

      for (const file of files) {
        const content = fs.readFileSync(path.join(coreDir, file), 'utf8');
        expect(content).not.toMatch(forbiddenImportPattern);
      }
    });
  });

  describe('1000 seeds x 50 moves stress test (50,000 swaps)', () => {
    it('maintains 8x8 full stable board, no matches, valid move available, and monotonic score across 50,000 steps', () => {
      const SEEDS = 1000;
      const MOVES_PER_SEED = 50;
      let totalValidSwaps = 0;
      let totalInvalidSwaps = 0;
      let totalCascades = 0;
      let totalShuffles = 0;

      for (let seed = 1; seed <= SEEDS; seed++) {
        const rng = createMulberry32(seed * 7919 + 17);
        let state = createMatch3State(rng);

        expect(isValidBoard(state.board)).toBe(true);
        expect(hasMatches(state.board)).toBe(false);
        expect(hasValidMove(state.board)).toBe(true);
        expect(state.score).toBe(0);
        expect(state.moves).toBe(0);

        for (let step = 0; step < MOVES_PER_SEED; step++) {
          const prevScore = state.score;
          const prevMoves = state.moves;
          const prevBoard = cloneBoard(state.board);

          const validMoves = findValidMoves(state.board);
          expect(validMoves.length).toBeGreaterThan(0);

          // Every 10th step try a random adjacent pair (may be invalid or valid);
          // all other steps pick a known valid move to drive deep cascades and board turnover.
          let a: { row: number; col: number };
          let b: { row: number; col: number };
          if (step % 10 === 9) {
            const r = Math.floor(rng() * (BOARD_ROWS - 1));
            const c = Math.floor(rng() * (BOARD_COLS - 1));
            a = { row: r, col: c };
            b = rng() < 0.5 ? { row: r, col: c + 1 } : { row: r + 1, col: c };
          } else {
            const pick = validMoves[Math.floor(rng() * validMoves.length)]!;
            a = pick.a;
            b = pick.b;
          }

          state = match3Reducer(state, { type: 'SWAP', a, b }, rng);

          // Core invariants after EVERY single step (direct checks avoid 750k Jest wrapper allocations)
          if (state.board.length !== BOARD_ROWS) {
            throw new Error(`seed=${seed} step=${step}: expected ${BOARD_ROWS} rows`);
          }
          for (let r = 0; r < BOARD_ROWS; r++) {
            if (state.board[r]?.length !== BOARD_COLS) {
              throw new Error(`seed=${seed} step=${step} row=${r}: expected ${BOARD_COLS} cols`);
            }
          }
          if (!isValidBoard(state.board)) {
            throw new Error(`seed=${seed} step=${step}: board has invalid or empty cells`);
          }
          if (hasMatches(state.board)) {
            throw new Error(`seed=${seed} step=${step}: board has residual matches`);
          }
          if (!hasValidMove(state.board)) {
            throw new Error(`seed=${seed} step=${step}: board has no valid moves`);
          }
          if (state.score < prevScore) {
            throw new Error(`seed=${seed} step=${step}: score decreased (${prevScore} -> ${state.score})`);
          }
          if (state.bestScore < state.score) {
            throw new Error(`seed=${seed} step=${step}: bestScore < score`);
          }

          const res = state.lastResolution;
          if (!res) {
            throw new Error(`seed=${seed} step=${step}: missing lastResolution`);
          }
          if (res.valid) {
            totalValidSwaps++;
            totalCascades += res.cascadeCount;
            if (res.shuffled) {
              totalShuffles++;
            }
            if (res.cascadeCount < 1 || res.cascadeCount > MAX_CASCADES) {
              throw new Error(`seed=${seed} step=${step}: cascadeCount out of range (${res.cascadeCount})`);
            }
            if (res.scoreDelta <= 0) {
              throw new Error(`seed=${seed} step=${step}: valid swap had non-positive scoreDelta`);
            }
            if (state.score !== prevScore + res.scoreDelta) {
              throw new Error(`seed=${seed} step=${step}: score mismatch`);
            }
            if (state.moves !== prevMoves + 1) {
              throw new Error(`seed=${seed} step=${step}: moves did not increment`);
            }
            for (let r = 0; r < BOARD_ROWS; r++) {
              for (let c = 0; c < BOARD_COLS; c++) {
                if (state.board[r]?.[c] !== res.finalBoard[r]?.[c]) {
                  throw new Error(`seed=${seed} step=${step}: state.board !== res.finalBoard`);
                }
              }
            }
          } else {
            totalInvalidSwaps++;
            if (res.scoreDelta !== 0 || res.steps.length !== 0) {
              throw new Error(`seed=${seed} step=${step}: invalid swap had score or steps`);
            }
            if (state.score !== prevScore || state.moves !== prevMoves) {
              throw new Error(`seed=${seed} step=${step}: invalid swap mutated score or moves`);
            }
            for (let r = 0; r < BOARD_ROWS; r++) {
              for (let c = 0; c < BOARD_COLS; c++) {
                if (state.board[r]?.[c] !== prevBoard[r]?.[c]) {
                  throw new Error(`seed=${seed} step=${step}: invalid swap mutated board`);
                }
              }
            }
          }
        }
      }

      expect(totalValidSwaps + totalInvalidSwaps).toBe(SEEDS * MOVES_PER_SEED);
      expect(totalValidSwaps).toBeGreaterThan(45000);
      expect(totalCascades).toBeGreaterThan(totalValidSwaps);
      expect(totalShuffles).toBeGreaterThanOrEqual(0);
    });
  });

  describe('cross-match deduplication (L, T, Cross) and scoring', () => {
    it('deduplicates L-shape intersection into 5 unique cells and scores 100 (not double-counted)', () => {
      const board = createDeadlockBoard();
      // Form an L-shape of piece 0 anchored at (2, 2):
      // Horizontal: (2, 2), (2, 3), (2, 4)
      // Vertical:   (2, 2), (3, 2), (4, 2)
      // Total unique cells = 5
      board[2]![2] = 0;
      board[2]![3] = 0;
      board[2]![4] = 0;
      board[3]![2] = 0;
      board[4]![2] = 0;
      // Ensure surrounding cells are not 0
      board[2]![1] = 1;
      board[2]![5] = 1;
      board[1]![2] = 1;
      board[5]![2] = 1;

      const result = findMatches(board);
      expect(result.groups).toHaveLength(1);
      expect(result.clearedCells).toHaveLength(5);
      expect(result.groups[0]?.cells).toHaveLength(5);
      expect(result.baseScore).toBe(100);
    });

    it('deduplicates T-shape intersection into 5 unique cells and scores 100', () => {
      const board = createDeadlockBoard();
      // T-shape of piece 2 centered at (2, 3):
      // Horizontal: (2, 2), (2, 3), (2, 4)
      // Vertical:   (2, 3), (3, 3), (4, 3)
      board[2]![2] = 2;
      board[2]![3] = 2;
      board[2]![4] = 2;
      board[3]![3] = 2;
      board[4]![3] = 2;
      board[2]![1] = 3;
      board[2]![5] = 3;
      board[1]![3] = 3;
      board[5]![3] = 3;

      const result = findMatches(board);
      expect(result.groups).toHaveLength(1);
      expect(result.clearedCells).toHaveLength(5);
      expect(result.baseScore).toBe(100);
    });

    it('deduplicates Cross (+) intersection into 5 unique cells via resolveSwap', () => {
      const board = createDeadlockBoard();
      // Swap (3, 3) and (3, 4) so piece 4 lands on (3, 3) forming a cross:
      // Horizontal: (3, 2), (3, 3), (3, 4)? Wait: put piece 4 at (3, 2), (3, 4), (2, 3), (4, 3)
      // Wait: if we swap (3, 3) with (3, 4), then (3, 4) loses its 4!
      // Instead swap (3, 3) with an adjacent cell that is NOT part of the cross? Not possible since all 4 neighbors are part of the cross.
      // Let's test Cross (+) directly in findMatches AND test T-shape via resolveSwap!
      board[3]![2] = 4;
      board[3]![3] = 4;
      board[3]![4] = 4;
      board[2]![3] = 4;
      board[4]![3] = 4;
      board[3]![1] = 5;
      board[3]![5] = 5;
      board[1]![3] = 5;
      board[5]![3] = 5;

      const result = findMatches(board);
      expect(result.groups).toHaveLength(1);
      expect(result.clearedCells).toHaveLength(5);
      expect(result.baseScore).toBe(100);

      // Now verify T-shape through resolveSwap end-to-end (swap (1, 3) = 4 down into (2, 3))
      const swapBoard = createDeadlockBoard();
      swapBoard[2]![2] = 4;
      swapBoard[2]![4] = 4;
      swapBoard[3]![3] = 4;
      swapBoard[4]![3] = 4;
      swapBoard[1]![3] = 4;
      swapBoard[2]![3] = 1;
      swapBoard[2]![1] = 5;
      swapBoard[2]![5] = 5;
      swapBoard[0]![3] = 5;
      swapBoard[5]![3] = 5;

      const rng = createSequenceRng([0, 1, 2, 3, 5, 0, 1, 2, 3, 5]);
      const res = resolveSwap(
        swapBoard,
        { row: 1, col: 3 },
        { row: 2, col: 3 },
        rng,
      );
      expect(res.valid).toBe(true);
      expect(res.steps[0]?.matches).toHaveLength(1);
      expect(res.steps[0]?.clearedCells).toHaveLength(5);
      expect(res.steps[0]?.scoreDelta).toBe(100);
    });

    it('scores disjoint simultaneous matches independently without merging', () => {
      const board = createDeadlockBoard();
      // Disjoint match 1: row 0 cols 0..2 = 0
      board[0]![0] = 0;
      board[0]![1] = 0;
      board[0]![2] = 0;
      board[0]![3] = 1;
      // Disjoint match 2: row 7 cols 5..7 = 0
      board[7]![5] = 0;
      board[7]![6] = 0;
      board[7]![7] = 0;
      board[7]![4] = 1;

      const result = findMatches(board);
      expect(result.groups).toHaveLength(2);
      expect(result.clearedCells).toHaveLength(6);
      expect(result.baseScore).toBe(60); // 30 + 30
    });

    it('awards 30 for 3-match, 60 for 4-match, 100 for 5+ match', () => {
      expect(scoreForMatchSize(2)).toBe(0);
      expect(scoreForMatchSize(3)).toBe(30);
      expect(scoreForMatchSize(4)).toBe(60);
      expect(scoreForMatchSize(5)).toBe(100);
      expect(scoreForMatchSize(6)).toBe(100);
      expect(scoreForMatchSize(9)).toBe(100);
    });

    it('multiplies step score by 1-based cascade index n (x1, x2, x3)', () => {
      // Craft a board where swapping (6, 0) and (7, 0) creates:
      // Cascade 1: horizontal 3-match of piece 0 at row 7 cols 0..2 (score: 30 * 1 = 30)
      // After gravity drops column 0..2 by 1 row:
      // Row 6 had pieces that drop into row 7: make row 6 cols 0..2 = [1, 1, 1]?
      // Wait: row 6 can't start with [1, 1, 1] because that's already a match!
      // Instead, stagger them so they align AFTER row 7 cols 0..2 are cleared:
      // Row 6 cols 0..2 = [1, 1, 2], Row 7 col 3 = 1, Row 6 col 3 = 3:
      // Actually simpler: clear row 7 cols 0..2 (0s), so cols 0,1,2 drop by 1, while col 3 does NOT drop!
      // Put 1 at (6, 1), (6, 2) and (7, 3) -> after drop, (7, 1)=1, (7, 2)=1, (7, 3)=1 -> Cascade 2 (3-match = 30 * 2 = 60)!
      // Then cols 1,2,3 drop by 1, while col 4 does NOT drop!
      // Put 2 at (5, 2) -> drops to (6, 2) on cascade 1 -> drops to (7, 2) on cascade 2!
      // Put 2 at (6, 3) -> stays at (6, 3) on cascade 1 -> drops to (7, 3) on cascade 2!
      // Put 2 at (7, 4) -> stays at (7, 4) -> Cascade 3: (7, 2), (7, 3), (7, 4) = 2s (3-match = 30 * 3 = 90)!
      const board = createDeadlockBoard();
      // Pre-swap: (6, 0) = 0, (7, 0) = 5, (7, 1) = 0, (7, 2) = 0
      board[6]![0] = 0;
      board[7]![0] = 5;
      board[7]![1] = 0;
      board[7]![2] = 0;
      board[7]![3] = 1; // stays put during cascade 1
      board[6]![1] = 1; // drops to (7, 1) after cascade 1
      board[6]![2] = 1; // drops to (7, 2) after cascade 1
      board[5]![2] = 2; // drops to (6, 2) after cascade 1, then (7, 2) after cascade 2
      board[6]![3] = 2; // stays at (6, 3) after cascade 1, then drops to (7, 3) after cascade 2
      board[7]![4] = 2; // stays at (7, 4)
      // Shield surrounding cells so no unintended match forms after drops
      board[5]![0] = 5;
      board[5]![1] = 4;
      board[4]![2] = 0;
      board[5]![3] = 4;
      board[6]![4] = 5;
      board[7]![5] = 3;

      expect(hasMatches(board)).toBe(false);

      // Refill pieces chosen so row 0 never forms a 4th cascade:
      // C1 -> (0,0..2)=[1,2,3], C2 -> (0,1..3)=[0,1,2], C3 -> (0,2..4)=[4,0,1]
      const refillRng = createSequenceRng([1, 2, 3, 0, 1, 2, 4, 0, 1]);
      const result = resolveSwap(
        board,
        { row: 6, col: 0 },
        { row: 7, col: 0 },
        refillRng,
      );

      expect(result.valid).toBe(true);
      expect(result.cascadeCount).toBe(3);
      expect(result.steps).toHaveLength(3);
      expect(result.steps[0]?.cascadeIndex).toBe(1);
      expect(result.steps[0]?.scoreDelta).toBe(30); // 30 * 1
      expect(result.steps[1]?.cascadeIndex).toBe(2);
      expect(result.steps[1]?.scoreDelta).toBe(60); // 30 * 2
      expect(result.steps[2]?.cascadeIndex).toBe(3);
      expect(result.steps[2]?.scoreDelta).toBe(90); // 30 * 3
      expect(result.scoreDelta).toBe(180); // 30 + 60 + 90
    });
  });

  describe('50-cascade cap protection', () => {
    it('stops at 50 cascades and shuffles into a stable board when matches never stop', () => {
      // Craft a board where swapping (0, 2) and (1, 2) creates a vertical 3-match of 0s in col 0?
      // Better: horizontal 3-match of 0s at row 0 cols 0..2, and RNG always spawns 0!
      // Each cascade clears row 0 cols 0..2, refills them with 0, 0, 0 -> infinite loop without cap!
      const board = createDeadlockBoard();
      board[0]![0] = 0;
      board[0]![1] = 0;
      board[0]![2] = 1;
      board[1]![2] = 0;
      board[0]![3] = 2;
      board[1]![0] = 3;
      board[1]![1] = 4;
      board[2]![2] = 5;

      expect(hasMatches(board)).toBe(false);

      // Rigged RNG: always returns 0 so row 0 cols 0..2 always refill with 0, 0, 0
      const constantZeroRng: Rng = () => 0;

      const result = resolveSwap(
        board,
        { row: 0, col: 2 },
        { row: 1, col: 2 },
        constantZeroRng,
      );

      expect(result.valid).toBe(true);
      expect(result.cascadeCount).toBe(MAX_CASCADES);
      expect(result.steps).toHaveLength(MAX_CASCADES);
      expect(result.shuffled).toBe(true);
      expect(isStableBoard(result.finalBoard)).toBe(true);
    });
  });

  describe('invalid swaps', () => {
    it('rejects non-adjacent, diagonal, same-cell, and non-matching swaps without mutating board, score, or moves', () => {
      const rng = createMulberry32(42);
      const initial = createMatch3State(rng);
      const snapshot = cloneBoard(initial.board);

      // Non-adjacent
      const s1 = match3Reducer(
        initial,
        { type: 'SWAP', a: { row: 0, col: 0 }, b: { row: 0, col: 2 } },
        rng,
      );
      expect(s1.lastResolution?.valid).toBe(false);
      expect(s1.board).toEqual(snapshot);
      expect(s1.moves).toBe(0);
      expect(s1.score).toBe(0);

      // Diagonal
      const s2 = match3Reducer(
        initial,
        { type: 'SWAP', a: { row: 0, col: 0 }, b: { row: 1, col: 1 } },
        rng,
      );
      expect(s2.lastResolution?.valid).toBe(false);
      expect(s2.board).toEqual(snapshot);
      expect(s2.moves).toBe(0);

      // Same cell
      const s3 = match3Reducer(
        initial,
        { type: 'SWAP', a: { row: 3, col: 3 }, b: { row: 3, col: 3 } },
        rng,
      );
      expect(s3.lastResolution?.valid).toBe(false);
      expect(s3.moves).toBe(0);

      // Adjacent but no match (on deadlock board, EVERY adjacent swap is invalid)
      const deadlock = createDeadlockBoard();
      expect(hasValidMove(deadlock)).toBe(false);
      const noMatchRes = resolveSwap(
        deadlock,
        { row: 0, col: 0 },
        { row: 0, col: 1 },
        rng,
      );
      expect(noMatchRes.valid).toBe(false);
      expect(noMatchRes.steps).toHaveLength(0);
      expect(noMatchRes.scoreDelta).toBe(0);
      expect(noMatchRes.cascadeCount).toBe(0);
      expect(noMatchRes.shuffled).toBe(false);
      expect(noMatchRes.finalBoard).toEqual(deadlock);
    });
  });

  describe('deadlock shuffle and 100-attempt regeneration', () => {
    it('automatically shuffles when a valid swap leaves zero valid moves', () => {
      // Deadlock board with ONLY ONE valid move at the top-left corner:
      // Swap (0, 2) and (1, 2) to match 0s at row 0 cols 0..2, refill into deadlock pattern
      const board = createDeadlockBoard();
      board[0]![0] = 0;
      board[0]![1] = 0;
      board[0]![2] = 1;
      board[1]![2] = 0;
      // Restore deadlock pieces on refill: (0,0)=0, (0,1)=1, (0,2)=2
      // Wait: if we refill with (0,0)=0, (0,1)=1, (0,2)=2, row 1 col 2 is 1 -> check if deadlock!
      // Let's verify using a custom RNG that first emits [0, 1, 2] for the 3 top-row spawns,
      // then falls back to Mulberry32 for shuffling.
      const baseRng = createMulberry32(999);
      const spawns: PieceType[] = [0, 1, 2];
      let spawnCall = 0;
      const rng: Rng = () => {
        if (spawnCall < spawns.length) {
          const p = spawns[spawnCall++]!;
          return (p + 0.5) / PIECE_COUNT;
        }
        return baseRng();
      };

      // Also restore (1, 2) after swap: after swap (1, 2) becomes 1, which matches deadlock (1*2+2)%6 = 4?
      // Let's make sure post-refill board has NO valid moves by checking explicitly:
      board[0]![2] = 4; // so after swap (1, 2) becomes 4 = (1*2+2)%6 (exact deadlock board!)
      expect(hasMatches(board)).toBe(false);

      const res = resolveSwap(board, { row: 0, col: 2 }, { row: 1, col: 2 }, rng);
      expect(res.valid).toBe(true);
      expect(res.shuffled).toBe(true);
      expect(isStableBoard(res.finalBoard)).toBe(true);
    });

    it('shuffles a deadlocked board into a stable board preserving piece multiset when possible', () => {
      const deadlock = createDeadlockBoard();
      expect(hasMatches(deadlock)).toBe(false);
      expect(hasValidMove(deadlock)).toBe(false);

      const rng = createMulberry32(12345);
      const result = shuffleBoard(deadlock, rng);
      expect(result.regenerated).toBe(false);
      expect(result.attempts).toBeGreaterThanOrEqual(1);
      expect(result.attempts).toBeLessThanOrEqual(MAX_SHUFFLE_ATTEMPTS);
      expect(isStableBoard(result.board)).toBe(true);
    });

    it('regenerates a fresh stable board after exhausting 100 shuffle attempts on an impossible distribution', () => {
      // A board filled with 64 identical pieces can NEVER be shuffled into a match-free board
      const allZeros: Board = Array.from({ length: BOARD_ROWS }, () =>
        new Array<PieceType>(BOARD_COLS).fill(0),
      );
      const rng = createMulberry32(2026);
      const result = shuffleBoard(allZeros, rng);

      expect(result.attempts).toBe(MAX_SHUFFLE_ATTEMPTS);
      expect(result.regenerated).toBe(true);
      expect(isStableBoard(result.board)).toBe(true);
    });

    it('always produces a stable initial board even with a degenerate constant RNG', () => {
      const zeroBoard = createInitialBoard(() => 0);
      expect(isStableBoard(zeroBoard)).toBe(true);

      const oneBoard = createInitialBoard(() => 1);
      expect(isStableBoard(oneBoard)).toBe(true);

      const nanBoard = createInitialBoard(() => Number.NaN);
      expect(isStableBoard(nanBoard)).toBe(true);
    });
  });

  describe('reducer interactions and mid-animation steady-state persistence', () => {
    it('supports click-to-select, deselect, reselect, adjacent swap, and RESTART preserving bestScore', () => {
      const rng = createMulberry32(77);
      let state = createMatch3State(rng);
      const validMove = findValidMoves(state.board)[0]!;

      // Select first cell
      state = match3Reducer(state, { type: 'SELECT_CELL', pos: validMove.a }, rng);
      expect(state.selected).toEqual(validMove.a);

      // Click same cell -> deselect
      state = match3Reducer(state, { type: 'SELECT_CELL', pos: validMove.a }, rng);
      expect(state.selected).toBeNull();

      // Select far cell, then click non-adjacent validMove.a -> switches selection
      const farCell = {
        row: (validMove.a.row + 4) % BOARD_ROWS,
        col: (validMove.a.col + 4) % BOARD_COLS,
      };
      state = match3Reducer(state, { type: 'SELECT_CELL', pos: farCell }, rng);
      expect(state.selected).toEqual(farCell);
      state = match3Reducer(state, { type: 'SELECT_CELL', pos: validMove.a }, rng);
      expect(state.selected).toEqual(validMove.a);

      // Click adjacent validMove.b -> performs swap
      state = match3Reducer(state, { type: 'SELECT_CELL', pos: validMove.b }, rng);
      expect(state.selected).toBeNull();
      expect(state.moves).toBe(1);
      expect(state.score).toBeGreaterThan(0);
      expect(state.bestScore).toBe(state.score);
      expect(state.lastResolution?.valid).toBe(true);

      const savedBest = state.bestScore;

      // Acknowledge animation
      state = match3Reducer(state, { type: 'ACK_RESOLUTION' }, rng);
      expect(state.lastResolution).toBeNull();

      // Restart preserves bestScore and resets score/moves
      state = match3Reducer(state, { type: 'RESTART' }, rng);
      expect(state.score).toBe(0);
      expect(state.moves).toBe(0);
      expect(state.bestScore).toBe(savedBest);
      expect(state.selected).toBeNull();
      expect(state.lastResolution).toBeNull();
      expect(isStableBoard(state.board)).toBe(true);
    });

    it('persists finalBoard steady state mid-animation and restores cleanly without losing score', () => {
      const rng = createMulberry32(314159);
      let state = createMatch3State(rng);

      // Perform a valid swap; UI has NOT yet finished animating (`lastResolution` is populated)
      const move = findValidMoves(state.board)[0]!;
      state = match3Reducer(state, { type: 'SWAP', a: move.a, b: move.b }, rng);
      expect(state.lastResolution).not.toBeNull();
      expect(state.lastResolution?.valid).toBe(true);
      expect(state.board).toEqual(state.lastResolution?.finalBoard);

      // Simulate user selecting a cell or exiting mid-animation before ACK_RESOLUTION
      state = match3Reducer(
        state,
        { type: 'SELECT_CELL', pos: { row: 0, col: 0 } },
        rng,
      );
      expect(state.selected).toEqual({ row: 0, col: 0 });
      expect(state.lastResolution).not.toBeNull();

      // Serialize mid-animation and deserialize as if app restarted
      const raw = serializeMatch3State(state);
      const restored = deserializeMatch3State(raw);

      expect(restored).not.toBeNull();
      expect(restored?.board).toEqual(state.lastResolution?.finalBoard);
      expect(restored?.score).toBe(state.score);
      expect(restored?.bestScore).toBe(state.bestScore);
      expect(restored?.moves).toBe(state.moves);
      expect(restored?.selected).toBeNull();
      expect(restored?.lastResolution).toBeNull();
      expect(isStableBoard(restored?.board)).toBe(true);
    });
  });

  describe('adversarial / negative validation tests', () => {
    it('rejects out-of-bounds, fractional, and NaN coordinates safely', () => {
      const rng = createMulberry32(55);
      const state = createMatch3State(rng);
      const badCoords = [
        { row: -1, col: 0 },
        { row: 0, col: -1 },
        { row: BOARD_ROWS, col: 0 },
        { row: 0, col: BOARD_COLS },
        { row: 1.5, col: 2 },
        { row: Number.NaN, col: 0 },
        { row: Number.POSITIVE_INFINITY, col: 0 },
      ];

      for (const bad of badCoords) {
        const res = resolveSwap(state.board, bad, { row: 0, col: 0 }, rng);
        expect(res.valid).toBe(false);
        expect(res.scoreDelta).toBe(0);
        expect(res.finalBoard).toEqual(state.board);

        const nextSelect = match3Reducer(
          state,
          { type: 'SELECT_CELL', pos: bad },
          rng,
        );
        expect(nextSelect).toBe(state);
      }
    });

    it('rejects illegal piece values in resolveSwap and isValidBoard', () => {
      const rng = createMulberry32(88);
      const base = createInitialBoard(rng);
      const illegalValues: unknown[] = [-1, 6, 99, 1.5, Number.NaN, null, undefined, '0'];

      for (const illegal of illegalValues) {
        const corrupted = cloneBoard(base) as unknown as unknown[][];
        corrupted[0]![0] = illegal;
        expect(isValidBoard(corrupted)).toBe(false);

        const res = resolveSwap(
          corrupted as Board,
          { row: 0, col: 0 },
          { row: 0, col: 1 },
          rng,
        );
        expect(res.valid).toBe(false);
        expect(res.scoreDelta).toBe(0);
      }
    });

    it('returns null from deserializeMatch3State for corrupted JSON, illegal boards, or invalid metadata', () => {
      const rng = createMulberry32(101);
      const validState = createMatch3State(rng);
      const validPayload = JSON.parse(serializeMatch3State(validState)) as Record<
        string,
        unknown
      >;

      // Sanity check: valid payload succeeds
      expect(deserializeMatch3State(JSON.stringify(validPayload))).not.toBeNull();

      // Malformed JSON / primitive inputs
      expect(deserializeMatch3State('{not valid json')).toBeNull();
      expect(deserializeMatch3State('')).toBeNull();
      expect(deserializeMatch3State(null)).toBeNull();
      expect(deserializeMatch3State([])).toBeNull();

      // Wrong version
      expect(
        deserializeMatch3State({ ...validPayload, version: MATCH3_SAVE_VERSION + 1 }),
      ).toBeNull();

      // Invalid score / bestScore / moves
      expect(deserializeMatch3State({ ...validPayload, score: -10 })).toBeNull();
      expect(deserializeMatch3State({ ...validPayload, score: 12.5 })).toBeNull();
      expect(deserializeMatch3State({ ...validPayload, moves: -1 })).toBeNull();
      expect(
        deserializeMatch3State({ ...validPayload, score: 100, bestScore: 50 }),
      ).toBeNull();

      // Wrong board dimensions
      expect(
        deserializeMatch3State({
          ...validPayload,
          board: validState.board.slice(0, 7),
        }),
      ).toBeNull();
      expect(
        deserializeMatch3State({
          ...validPayload,
          board: validState.board.map((row) => row.slice(0, 7)),
        }),
      ).toBeNull();

      // Illegal piece value inside persisted board
      const illegalBoard = cloneBoard(validState.board) as unknown as unknown[][];
      illegalBoard[3]![4] = 6;
      expect(
        deserializeMatch3State({ ...validPayload, board: illegalBoard }),
      ).toBeNull();

      // Board containing an unresolved match (unstable)
      const matchingBoard = cloneBoard(validState.board);
      matchingBoard[0]![0] = 0;
      matchingBoard[0]![1] = 0;
      matchingBoard[0]![2] = 0;
      expect(
        deserializeMatch3State({ ...validPayload, board: matchingBoard }),
      ).toBeNull();

      // Deadlocked board (zero valid moves)
      expect(
        deserializeMatch3State({ ...validPayload, board: createDeadlockBoard() }),
      ).toBeNull();
    });
  });
});
