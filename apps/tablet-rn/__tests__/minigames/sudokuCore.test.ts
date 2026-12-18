import fs from 'node:fs';
import path from 'node:path';
import {
  CELL_BOX,
  CELL_COL,
  CELL_ROW,
  countSolutions,
  createSudokuGame,
  deserializeSudokuState,
  getCellNotes,
  getConflictCells,
  getDigitCounts,
  getHighlights,
  getPeerIndices,
  hasNote,
  isBoardComplete,
  isValidSolvedBoard,
  pickSudokuSeed,
  serializeSudokuState,
  solveWithBasicLogic,
  SUDOKU_BOARD_SIZE,
  SUDOKU_DIFFICULTIES,
  SUDOKU_MAX_UNDO,
  SUDOKU_SCHEMA_VERSION,
  sudokuReducer,
  transformPuzzle,
} from '../../src/features/minigames/games/sudoku/core';
import type {
  Rng,
  SudokuAction,
  SudokuCellValue,
  SudokuDifficulty,
  SudokuDigit,
  SudokuState,
} from '../../src/features/minigames/games/sudoku/core';
import { getSudokuBank } from '../../src/features/minigames/games/sudoku/data/sudokuBank';

function createDeterministicRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function countClues(puzzle: string): number {
  let clues = 0;
  for (let i = 0; i < puzzle.length; i++) {
    if (puzzle[i] !== '0') clues++;
  }
  return clues;
}

function assertStateInvariants(
  state: SudokuState,
  initialGivens: readonly boolean[],
  initialGivenValues: readonly SudokuCellValue[],
  stepLabel: string,
): void {
  if (state.schemaVersion !== SUDOKU_SCHEMA_VERSION) {
    throw new Error(`${stepLabel}: invalid schemaVersion ${String(state.schemaVersion)}`);
  }
  if (
    state.givens.length !== SUDOKU_BOARD_SIZE ||
    state.values.length !== SUDOKU_BOARD_SIZE ||
    state.solution.length !== SUDOKU_BOARD_SIZE ||
    state.notes.length !== SUDOKU_BOARD_SIZE
  ) {
    throw new Error(`${stepLabel}: invalid board array length`);
  }
  if (!Number.isInteger(state.hintsUsed) || state.hintsUsed < 0) {
    throw new Error(`${stepLabel}: invalid hintsUsed ${String(state.hintsUsed)}`);
  }
  if (state.undoStack.length > SUDOKU_MAX_UNDO) {
    throw new Error(`${stepLabel}: undoStack exceeded max (${state.undoStack.length})`);
  }

  for (let i = 0; i < SUDOKU_BOARD_SIZE; i++) {
    if (state.givens[i] !== initialGivens[i]) {
      throw new Error(`${stepLabel}: givens[${i}] mutated`);
    }
    const v = state.values[i] ?? -1;
    const n = state.notes[i] ?? -1;
    if (!Number.isInteger(v) || v < 0 || v > 9) {
      throw new Error(`${stepLabel}: invalid value ${v} at ${i}`);
    }
    if (!Number.isInteger(n) || n < 0 || n > 0x1ff) {
      throw new Error(`${stepLabel}: invalid notes mask ${n} at ${i}`);
    }
    if (initialGivens[i]) {
      if (v !== initialGivenValues[i] || n !== 0) {
        throw new Error(`${stepLabel}: given cell ${i} was modified`);
      }
    }
    if (v !== 0 && n !== 0) {
      throw new Error(`${stepLabel}: filled cell ${i} still has notes ${n}`);
    }
  }

  const complete = isBoardComplete(state.values);
  if ((state.status === 'won') !== complete) {
    throw new Error(`${stepLabel}: status=${state.status} disagrees with isBoardComplete=${String(complete)}`);
  }
}

describe('Sudoku offline bank (1200 puzzles)', () => {
  const tierSpecs: ReadonlyArray<{
    difficulty: SudokuDifficulty;
    minClues: number;
    maxClues: number;
    requireBasicLogic: boolean;
  }> = [
    { difficulty: 'easy', minClues: 40, maxClues: 45, requireBasicLogic: true },
    { difficulty: 'medium', minClues: 34, maxClues: 39, requireBasicLogic: true },
    { difficulty: 'hard', minClues: 29, maxClues: 33, requireBasicLogic: false },
    { difficulty: 'expert', minClues: 25, maxClues: 28, requireBasicLogic: false },
  ];

  test('verifies all 1200 puzzles: 4x300 counts, 0 duplicates, exact clue ranges, unique solutions, and basic-logic solvability for easy & medium', () => {
    const seenPuzzles = new Set<string>();
    const seenIds = new Set<string>();
    let totalCount = 0;

    for (const spec of tierSpecs) {
      const bank = getSudokuBank(spec.difficulty);
      expect(bank).toHaveLength(300);

      for (const seed of bank) {
        totalCount++;
        if (seed.difficulty !== spec.difficulty) {
          throw new Error(`Difficulty mismatch on ${seed.id}: ${seed.difficulty}`);
        }
        if (seed.puzzle.length !== 81 || seed.solution.length !== 81) {
          throw new Error(`Invalid length on ${seed.id}`);
        }
        if (seenIds.has(seed.id) || seenPuzzles.has(seed.puzzle)) {
          throw new Error(`Duplicate id or puzzle detected: ${seed.id}`);
        }
        seenIds.add(seed.id);
        seenPuzzles.add(seed.puzzle);

        const clues = countClues(seed.puzzle);
        if (clues < spec.minClues || clues > spec.maxClues) {
          throw new Error(`Clue count ${clues} out of range [${spec.minClues}, ${spec.maxClues}] on ${seed.id}`);
        }

        // Verify stored solution is a valid solved board and agrees with all clues
        if (!isValidSolvedBoard(seed.solution)) {
          throw new Error(`Invalid solved board on ${seed.id}`);
        }
        for (let i = 0; i < 81; i++) {
          if (seed.puzzle[i] !== '0' && seed.puzzle[i] !== seed.solution[i]) {
            throw new Error(`Clue mismatch at ${i} on ${seed.id}`);
          }
        }

        // Independent exact MRV solver must confirm strictly 1 unique solution
        const exact = countSolutions(seed.puzzle, 2);
        if (exact.count !== 1 || exact.solution?.join('') !== seed.solution) {
          throw new Error(`Unique solution check failed on ${seed.id} (count=${exact.count})`);
        }

        // Easy and medium must be 100% solvable using ONLY Naked Single + Hidden Single
        if (spec.requireBasicLogic) {
          const logic = solveWithBasicLogic(seed.puzzle);
          if (!logic.solved || logic.grid.join('') !== seed.solution) {
            throw new Error(`Basic logic (Naked+Hidden Single) check failed on ${seed.id}`);
          }
        }
      }
    }

    expect(totalCount).toBe(1200);
    expect(seenPuzzles.size).toBe(1200);
    expect(seenIds.size).toBe(1200);
  });
});

describe('Sudoku isomorphic transformations & room selection', () => {
  test('transformPuzzle preserves clue count, unique solution, and produces diverse boards', () => {
    const rng = createDeterministicRng(20261218);
    const sampleSeeds = [
      getSudokuBank('easy')[0]!,
      getSudokuBank('medium')[42]!,
      getSudokuBank('hard')[123]!,
      getSudokuBank('expert')[299]!,
    ];

    for (const seed of sampleSeeds) {
      const variants = new Set<string>();
      const expectedClues = countClues(seed.puzzle);

      for (let t = 0; t < 12; t++) {
        const transformed = transformPuzzle(seed.puzzle, seed.solution, rng);
        variants.add(transformed.puzzle);

        expect(countClues(transformed.puzzle)).toBe(expectedClues);
        expect(isValidSolvedBoard(transformed.solution)).toBe(true);

        const exact = countSolutions(transformed.puzzle, 2);
        expect(exact.count).toBe(1);
        expect(exact.solution?.join('')).toBe(transformed.solution);
      }

      // 12 random transforms should produce multiple distinct puzzles
      expect(variants.size).toBeGreaterThanOrEqual(10);
    }
  });

  test('pickSudokuSeed prioritizes unplayed puzzles and cycles cleanly after all 300 are played', () => {
    const rng = createDeterministicRng(99001);
    const played: string[] = [];
    const seen = new Set<string>();

    // Draw 300 times passing all previously played IDs -> every single puzzle in easy appears once
    for (let i = 0; i < 300; i++) {
      const seed = pickSudokuSeed('easy', played, rng);
      expect(seen.has(seed.id)).toBe(false);
      seen.add(seed.id);
      played.push(seed.id);
    }
    expect(seen.size).toBe(300);

    // 301st draw after all 300 are played must cycle cleanly without throwing
    const cycled = pickSudokuSeed('easy', played, rng);
    expect(cycled.difficulty).toBe('easy');
    expect(seen.has(cycled.id)).toBe(true);
  });
});

describe('Sudoku core reducer mechanics', () => {
  test('supports cellFirst and digitLock input modes', () => {
    const rng = createDeterministicRng(12345);
    let state = createSudokuGame('easy', rng, { skipTransform: true });
    const emptyCells: number[] = [];
    for (let i = 0; i < 81; i++) {
      if (!state.givens[i]) emptyCells.push(i);
    }
    const c0 = emptyCells[0]!;
    const c1 = emptyCells[1]!;
    const c2 = emptyCells[2]!;

    // cellFirst: select cell then input digit
    state = sudokuReducer(state, { type: 'selectCell', index: c0 }, rng);
    state = sudokuReducer(state, { type: 'inputDigit', digit: 7 }, rng);
    expect(state.values[c0]).toBe(7);

    // Switch to digitLock, lock digit 4, then tap c1 and c2 continuously
    state = sudokuReducer(state, { type: 'setInputMode', mode: 'digitLock' }, rng);
    state = sudokuReducer(state, { type: 'inputDigit', digit: 4 }, rng);
    expect(state.lockedDigit).toBe(4);

    state = sudokuReducer(state, { type: 'selectCell', index: c1 }, rng);
    expect(state.values[c1]).toBe(4);
    state = sudokuReducer(state, { type: 'selectCell', index: c2 }, rng);
    expect(state.values[c2]).toBe(4);

    // In digitLock + notesMode, tapping an empty cell toggles the locked digit note
    const c3 = emptyCells[3]!;
    state = sudokuReducer(state, { type: 'setNotesMode', enabled: true }, rng);
    state = sudokuReducer(state, { type: 'selectCell', index: c3 }, rng);
    expect(hasNote(state.notes[c3] ?? 0, 4)).toBe(true);
    state = sudokuReducer(state, { type: 'selectCell', index: c3 }, rng);
    expect(hasNote(state.notes[c3] ?? 0, 4)).toBe(false);
  });

  test('auto-clears peer notes in same row, col, and 3x3 box and restores them completely on undo', () => {
    const rng = createDeterministicRng(54321);
    let state = createSudokuGame('medium', rng, { skipTransform: true });

    // Find an empty cell that has empty peers in same row, same col, and same box
    let target = -1;
    let rowPeer = -1;
    let colPeer = -1;
    let boxPeer = -1;
    let nonPeer = -1;

    for (let i = 0; i < 81; i++) {
      if (state.givens[i]) continue;
      const r = CELL_ROW[i]!;
      const c = CELL_COL[i]!;
      const b = CELL_BOX[i]!;
      let rp = -1;
      let cp = -1;
      let bp = -1;
      let np = -1;
      for (let j = 0; j < 81; j++) {
        if (j === i || state.givens[j]) continue;
        const jr = CELL_ROW[j]!;
        const jc = CELL_COL[j]!;
        const jb = CELL_BOX[j]!;
        if (jr === r && jb !== b && rp === -1) rp = j;
        else if (jc === c && jb !== b && cp === -1) cp = j;
        else if (jb === b && jr !== r && jc !== c && bp === -1) bp = j;
        else if (jr !== r && jc !== c && jb !== b && np === -1) np = j;
      }
      if (rp !== -1 && cp !== -1 && bp !== -1 && np !== -1) {
        target = i;
        rowPeer = rp;
        colPeer = cp;
        boxPeer = bp;
        nonPeer = np;
        break;
      }
    }

    expect(target).toBeGreaterThanOrEqual(0);
    const placedDigit: SudokuDigit = 5;
    const otherDigit: SudokuDigit = 8;

    // Add notes (5 and 8) to target, rowPeer, colPeer, boxPeer, and nonPeer
    for (const idx of [target, rowPeer, colPeer, boxPeer, nonPeer]) {
      state = sudokuReducer(state, { type: 'toggleNote', index: idx, digit: placedDigit }, rng);
      state = sudokuReducer(state, { type: 'toggleNote', index: idx, digit: otherDigit }, rng);
    }

    const notesBeforePlace = state.notes.slice();

    // Place digit 5 in target
    state = sudokuReducer(state, { type: 'selectCell', index: target }, rng);
    state = sudokuReducer(state, { type: 'inputDigit', digit: placedDigit }, rng);

    expect(state.values[target]).toBe(placedDigit);
    expect(state.notes[target]).toBe(0);

    // Peers must have digit 5 cleared, while keeping digit 8
    for (const peer of [rowPeer, colPeer, boxPeer]) {
      expect(hasNote(state.notes[peer] ?? 0, placedDigit)).toBe(false);
      expect(hasNote(state.notes[peer] ?? 0, otherDigit)).toBe(true);
    }
    // Non-peer must remain untouched (keeps both 5 and 8)
    expect(getCellNotes(state.notes[nonPeer] ?? 0)).toEqual([placedDigit, otherDigit]);

    // Undo MUST restore target value/notes AND every auto-cleared peer note
    state = sudokuReducer(state, { type: 'undo' }, rng);
    expect(state.values[target]).toBe(0);
    expect(state.notes).toEqual(notesBeforePlace);
  });

  test('retains at least 100 undo steps and accurately restores step-by-step', () => {
    const rng = createDeterministicRng(77777);
    let state = createSudokuGame('easy', rng, { skipTransform: true });
    const target = state.givens.findIndex((g) => !g);
    expect(target).toBeGreaterThanOrEqual(0);

    state = sudokuReducer(state, { type: 'selectCell', index: target }, rng);

    // Record 115 distinct digit placements (exceeds 100, below SUDOKU_MAX_UNDO = 120)
    const history: SudokuCellValue[] = [0];
    for (let step = 0; step < 115; step++) {
      const digit = ((step % 9) + 1) as SudokuDigit;
      state = sudokuReducer(state, { type: 'inputDigit', digit }, rng);
      history.push(state.values[target]!);
    }

    expect(state.undoStack.length).toBeGreaterThanOrEqual(100);
    expect(state.undoStack.length).toBe(115);

    for (let step = 115; step > 0; step--) {
      expect(state.values[target]).toBe(history[step]);
      state = sudokuReducer(state, { type: 'undo' }, rng);
    }
    expect(state.values[target]).toBe(0);
    expect(state.undoStack.length).toBe(0);

    // Exceeding SUDOKU_MAX_UNDO caps stack length at SUDOKU_MAX_UNDO (>= 100)
    for (let step = 0; step < SUDOKU_MAX_UNDO + 25; step++) {
      const digit = ((step % 9) + 1) as SudokuDigit;
      state = sudokuReducer(state, { type: 'inputDigit', digit }, rng);
    }
    expect(state.undoStack.length).toBe(SUDOKU_MAX_UNDO);
    expect(SUDOKU_MAX_UNDO).toBeGreaterThanOrEqual(100);
  });

  test('conflict detection checks ONLY row/col/box duplicates and never compares against solution', () => {
    const rng = createDeterministicRng(88888);
    let state = createSudokuGame('expert', rng, { skipTransform: true });

    // Find an empty cell where we can place a WRONG digit (not equal to solution)
    // that does NOT appear in its row, column, or 3x3 box.
    let foundCell = -1;
    let wrongLegalDigit: SudokuDigit | null = null;

    for (let i = 0; i < 81; i++) {
      if (state.givens[i]) continue;
      const peers = getPeerIndices(i);
      const peerVals = new Set(peers.map((p) => state.values[p]));
      for (let d = 1; d <= 9; d++) {
        const digit = d as SudokuDigit;
        if (digit !== state.solution[i] && !peerVals.has(digit)) {
          foundCell = i;
          wrongLegalDigit = digit;
          break;
        }
      }
      if (foundCell !== -1) break;
    }

    expect(foundCell).toBeGreaterThanOrEqual(0);
    expect(wrongLegalDigit).not.toBeNull();

    state = sudokuReducer(state, { type: 'selectCell', index: foundCell }, rng);
    state = sudokuReducer(state, { type: 'inputDigit', digit: wrongLegalDigit! }, rng);

    // Wrong relative to solution, but NO row/col/box duplicate => ZERO conflicts!
    expect(state.values[foundCell]).not.toBe(state.solution[foundCell]);
    expect(getConflictCells(state.values).size).toBe(0);

    // Now place a duplicate of an existing peer given => BOTH cells are flagged as conflicts
    const peerGiven = getPeerIndices(foundCell).find((p) => state.givens[p])!;
    const dupDigit = state.values[peerGiven] as SudokuDigit;
    state = sudokuReducer(state, { type: 'inputDigit', digit: dupDigit }, rng);

    const conflicts = getConflictCells(state.values);
    expect(conflicts.has(foundCell)).toBe(true);
    expect(conflicts.has(peerGiven)).toBe(true);
  });

  test('hint fills correct digit, increments hintsUsed, and completion transitions to won', () => {
    const rng = createDeterministicRng(33333);
    let state = createSudokuGame('easy', rng, { skipTransform: true });

    const emptyCells: number[] = [];
    for (let i = 0; i < 81; i++) {
      if (!state.givens[i]) emptyCells.push(i);
    }

    // Use hint on the first empty cell
    const firstEmpty = emptyCells[0]!;
    state = sudokuReducer(state, { type: 'hint', index: firstEmpty }, rng);
    expect(state.values[firstEmpty]).toBe(state.solution[firstEmpty]);
    expect(state.hintsUsed).toBe(1);

    // Erase works on non-given cell
    state = sudokuReducer(state, { type: 'erase', index: firstEmpty }, rng);
    expect(state.values[firstEmpty]).toBe(0);
    expect(state.hintsUsed).toBe(1);

    // Highlights check
    state = sudokuReducer(state, { type: 'selectCell', index: firstEmpty }, rng);
    const hl = getHighlights(state);
    expect(hl.selectedCell).toBe(firstEmpty);
    expect(hl.peerCells.size).toBe(20);
    expect(hl.conflictCells.size).toBe(0);

    // Fill all remaining empty cells with solution digits -> reaches won state
    for (const idx of emptyCells) {
      state = sudokuReducer(state, { type: 'selectCell', index: idx }, rng);
      state = sudokuReducer(state, { type: 'inputDigit', digit: state.solution[idx]! }, rng);
    }

    expect(state.status).toBe('won');
    expect(isBoardComplete(state.values)).toBe(true);
    const counts = getDigitCounts(state.values);
    for (let d = 1; d <= 9; d++) {
      expect(counts[d as SudokuDigit]).toBe(9);
    }
  });
});

describe('Sudoku serialization & strict deserialization', () => {
  test('round-trips valid state accurately and rejects corrupted or tampered payloads', () => {
    const rng = createDeterministicRng(44444);
    let state = createSudokuGame('hard', rng);
    const empties = state.givens
      .map((g, i) => (g ? -1 : i))
      .filter((i) => i >= 0);

    state = sudokuReducer(state, { type: 'toggleNote', index: empties[0]!, digit: 3 }, rng);
    state = sudokuReducer(state, { type: 'toggleNote', index: empties[0]!, digit: 7 }, rng);
    state = sudokuReducer(state, { type: 'selectCell', index: empties[1]! }, rng);
    state = sudokuReducer(state, { type: 'inputDigit', digit: 5 }, rng);
    state = sudokuReducer(state, { type: 'hint', index: empties[2]! }, rng);
    state = sudokuReducer(state, { type: 'setInputMode', mode: 'digitLock' }, rng);
    state = sudokuReducer(state, { type: 'setLockedDigit', digit: 9 }, rng);

    const serialized = serializeSudokuState(state);
    const restored = deserializeSudokuState(serialized);
    expect(restored).toEqual(state);

    // Corrupted inputs must all return null
    expect(deserializeSudokuState('')).toBeNull();
    expect(deserializeSudokuState('{broken json')).toBeNull();
    expect(deserializeSudokuState(null)).toBeNull();
    expect(deserializeSudokuState(12345)).toBeNull();
    expect(deserializeSudokuState([])).toBeNull();

    const baseObj = JSON.parse(serialized) as Record<string, unknown>;

    // Wrong schemaVersion
    expect(deserializeSudokuState({ ...baseObj, schemaVersion: 999 })).toBeNull();
    // Invalid difficulty
    expect(deserializeSudokuState({ ...baseObj, difficulty: 'impossible' })).toBeNull();
    // Wrong array length
    expect(deserializeSudokuState({ ...baseObj, values: [0, 1, 2] })).toBeNull();
    // Out-of-range cell value
    const badValues = (baseObj.values as number[]).slice();
    badValues[empties[0]!] = 10;
    expect(deserializeSudokuState({ ...baseObj, values: badValues })).toBeNull();
    // Tampered given cell (differs from solution)
    const givenIdx = state.givens.findIndex((g) => g);
    const tamperedValues = (baseObj.values as number[]).slice();
    tamperedValues[givenIdx] = 0;
    expect(deserializeSudokuState({ ...baseObj, values: tamperedValues })).toBeNull();
    // Invalid notes bitmask (> 511)
    const badNotes = (baseObj.notes as number[]).slice();
    badNotes[empties[0]!] = 512;
    expect(deserializeSudokuState({ ...baseObj, notes: badNotes })).toBeNull();
    // Tampered won status on incomplete board
    expect(deserializeSudokuState({ ...baseObj, status: 'won' })).toBeNull();
    // Negative hintsUsed
    expect(deserializeSudokuState({ ...baseObj, hintsUsed: -1 })).toBeNull();
    // Invalid undoStack entry targeting a given cell
    expect(
      deserializeSudokuState({
        ...baseObj,
        undoStack: [{ prevSelectedCell: null, changes: [{ index: givenIdx, prevValue: 0, prevNotes: 0 }] }],
      }),
    ).toBeNull();
  });
});

describe('Sudoku 10,000-step fuzz stress test & illegal-action counter-proofs', () => {
  test('survives 10,000 random actions across difficulties while preserving all invariants', () => {
    const rng = createDeterministicRng(20260101);
    let state = createSudokuGame('medium', rng);
    let initialGivens = state.givens.slice();
    let initialGivenValues = state.values.slice();

    for (let step = 0; step < 10000; step++) {
      // Periodically start a fresh game on a different difficulty
      if (step > 0 && step % 2500 === 0) {
        const diff = SUDOKU_DIFFICULTIES[(step / 2500) % SUDOKU_DIFFICULTIES.length]!;
        state = sudokuReducer(state, { type: 'newGame', difficulty: diff }, rng);
        initialGivens = state.givens.slice();
        initialGivenValues = state.values.slice();
      }

      const roll = Math.floor(rng() * 10);
      const cell = Math.floor(rng() * 81);
      const digit = (Math.floor(rng() * 9) + 1) as SudokuDigit;

      let action: SudokuAction;
      switch (roll) {
        case 0:
        case 1:
          action = { type: 'selectCell', index: rng() < 0.05 ? null : cell };
          break;
        case 2:
        case 3:
          action = { type: 'inputDigit', digit };
          break;
        case 4:
          action = { type: 'toggleNote', digit, index: rng() < 0.5 ? cell : undefined };
          break;
        case 5:
          action = { type: 'erase', index: rng() < 0.5 ? cell : undefined };
          break;
        case 6:
          action = { type: 'undo' };
          break;
        case 7:
          action = { type: 'setInputMode', mode: rng() < 0.5 ? 'cellFirst' : 'digitLock' };
          break;
        case 8:
          action = rng() < 0.5 ? { type: 'toggleNotesMode' } : { type: 'setLockedDigit', digit };
          break;
        default:
          action = { type: 'hint' };
          break;
      }

      state = sudokuReducer(state, action, rng);
      assertStateInvariants(state, initialGivens, initialGivenValues, `fuzz-step-${step}`);
    }
    expect(state.schemaVersion).toBe(SUDOKU_SCHEMA_VERSION);
  });

  test('rejects injected illegal actions without mutating state or givens (counter-proof)', () => {
    const rng = createDeterministicRng(65432);
    const initial = createSudokuGame('hard', rng);
    const givenIdx = initial.givens.findIndex((g) => g);
    expect(givenIdx).toBeGreaterThanOrEqual(0);

    const illegalActions: unknown[] = [
      { type: 'selectCell', index: -1 },
      { type: 'selectCell', index: 81 },
      { type: 'selectCell', index: 999 },
      { type: 'selectCell', index: Number.NaN },
      { type: 'selectCell', index: 3.5 },
      { type: 'inputDigit', digit: 0 },
      { type: 'inputDigit', digit: 10 },
      { type: 'inputDigit', digit: -2 },
      { type: 'inputDigit', digit: Number.NaN },
      { type: 'toggleNote', index: givenIdx, digit: 5 },
      { type: 'toggleNote', index: -5, digit: 5 },
      { type: 'toggleNote', index: 0, digit: 12 },
      { type: 'erase', index: givenIdx },
      { type: 'erase', index: 100 },
      { type: 'hint', index: -1 },
      { type: 'setInputMode', mode: 'hackedMode' },
      { type: 'setLockedDigit', digit: 0 },
      { type: 'setNotesMode', enabled: 'yes' },
      { type: 'newGame', difficulty: 'nonexistent' },
      { type: 'unknownAction' },
      null,
      undefined,
    ];

    let state = initial;
    for (const bad of illegalActions) {
      const next = sudokuReducer(state, bad as SudokuAction, rng);
      expect(next).toBe(state);
      state = next;
    }

    // Attempting to overwrite a given cell in cellFirst mode must never modify it
    const selectedGiven = sudokuReducer(state, { type: 'selectCell', index: givenIdx }, rng);
    expect(selectedGiven.selectedCell).toBe(givenIdx);
    const originalGivenVal = selectedGiven.values[givenIdx];
    const otherDigit = ((originalGivenVal! % 9) + 1) as SudokuDigit;

    const afterOverwrite = sudokuReducer(selectedGiven, { type: 'inputDigit', digit: otherDigit }, rng);
    expect(afterOverwrite.values[givenIdx]).toBe(originalGivenVal);
    expect(afterOverwrite.undoStack).toHaveLength(0);

    const afterErase = sudokuReducer(selectedGiven, { type: 'erase' }, rng);
    expect(afterErase.values[givenIdx]).toBe(originalGivenVal);

    // Attempting to overwrite a given cell in digitLock mode must never modify it
    let lockState = sudokuReducer(state, { type: 'setInputMode', mode: 'digitLock' }, rng);
    lockState = sudokuReducer(lockState, { type: 'setLockedDigit', digit: otherDigit }, rng);
    lockState = sudokuReducer(lockState, { type: 'selectCell', index: givenIdx }, rng);
    expect(lockState.values[givenIdx]).toBe(originalGivenVal);
    expect(lockState.undoStack).toHaveLength(0);
  });
});

describe('Sudoku core isolation boundary', () => {
  test('core/ files contain zero React, React Native, Expo, host, main-app imports, or Math.random calls', () => {
    const coreDir = path.resolve(
      __dirname,
      '../../src/features/minigames/games/sudoku/core',
    );
    const files = fs.readdirSync(coreDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(7);

    const forbiddenPatterns = [
      /from\s+['"]react(?:-native|-dom)?(?:\/|['"])/,
      /from\s+['"]expo(?:-|\b)/,
      /from\s+['"]@react-native/,
      /from\s+['"].*\/host\b/,
      /from\s+['"].*\/store\b/,
      /\bMath\.random\s*\(/,
    ];

    for (const file of files) {
      const content = fs.readFileSync(path.join(coreDir, file), 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(content).not.toMatch(pattern);
      }
    }
  });
});
