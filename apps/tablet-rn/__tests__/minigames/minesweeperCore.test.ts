import {
  createInitialMinesweeperState,
  deserializeMinesweeperState,
  displayToLogical,
  getDisplayDimensions,
  getRemainingMines,
  isValidMinesweeperState,
  logicalToDisplay,
  MINESWEEPER_DIFFICULTIES,
  MINESWEEPER_DIFFICULTY_ORDER,
  minesweeperReducer,
  serializeMinesweeperState,
} from '../../src/features/minigames/games/minesweeper/core/minesweeperCore';
import type {
  MinesweeperAction,
  MinesweeperDifficulty,
  MinesweeperState,
} from '../../src/features/minigames/games/minesweeper/core/types';
import { safeDispatch } from '../../src/features/minigames/host/safeDispatch';
import { MINIGAME_PALETTE } from '../../src/features/minigames/shared/palette';

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function parseHexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '');
  if (clean.length !== 6) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function wcagContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function buildCustomPlayingState(
  difficulty: MinesweeperDifficulty,
  mineCoords: Array<[number, number]>,
): MinesweeperState {
  const spec = MINESWEEPER_DIFFICULTIES[difficulty];
  const total = spec.rows * spec.cols;
  const mines = new Array<boolean>(total).fill(false);
  for (const [r, c] of mineCoords) {
    mines[r * spec.cols + c] = true;
  }
  const adjacentMines = new Array<number>(total).fill(0);
  for (let r = 0; r < spec.rows; r += 1) {
    for (let c = 0; c < spec.cols; c += 1) {
      const idx = r * spec.cols + c;
      if (mines[idx]) continue;
      let n = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < spec.rows && nc >= 0 && nc < spec.cols && mines[nr * spec.cols + nc]) {
            n += 1;
          }
        }
      }
      adjacentMines[idx] = n;
    }
  }
  return {
    version: 1,
    difficulty,
    rows: spec.rows,
    cols: spec.cols,
    mineCount: spec.mines,
    status: 'playing',
    minesPlaced: true,
    mines,
    revealed: new Array<boolean>(total).fill(false),
    flagged: new Array<boolean>(total).fill(false),
    adjacentMines,
    explodedIndex: null,
    moves: 1,
  };
}

describe('minesweeperCore pure logic', () => {
  it('guarantees first-click 3x3 safety and exact mine count across 1000 seeds per difficulty (corners, edges, interior)', () => {
    for (const difficulty of MINESWEEPER_DIFFICULTY_ORDER) {
      const spec = MINESWEEPER_DIFFICULTIES[difficulty];
      const probePoints: Array<[number, number]> = [
        [0, 0], // top-left corner
        [0, spec.cols - 1], // top-right corner
        [spec.rows - 1, 0], // bottom-left corner
        [spec.rows - 1, spec.cols - 1], // bottom-right corner
        [0, Math.floor(spec.cols / 2)], // top edge
        [spec.rows - 1, Math.floor(spec.cols / 2)], // bottom edge
        [Math.floor(spec.rows / 2), 0], // left edge
        [Math.floor(spec.rows / 2), spec.cols - 1], // right edge
        [Math.floor(spec.rows / 2), Math.floor(spec.cols / 2)], // interior center
        [1, 1], // near-corner interior
      ];

      for (let seed = 1; seed <= 1000; seed += 1) {
        const [firstRow, firstCol] = probePoints[(seed - 1) % probePoints.length]!;
        const rng = createSeededRng(seed * 9973 + spec.mines * 31);
        const initial = createInitialMinesweeperState(difficulty);
        const next = minesweeperReducer(
          initial,
          { type: 'reveal', row: firstRow, col: firstCol },
          rng,
        );

        expect(next.minesPlaced).toBe(true);
        expect(next.status).toBe('playing');
        expect(isValidMinesweeperState(next)).toBe(true);

        // Total mines strictly equal spec.mines
        let mineTotal = 0;
        for (let i = 0; i < next.mines.length; i += 1) {
          if (next.mines[i]) mineTotal += 1;
        }
        expect(mineTotal).toBe(spec.mines);

        // 3x3 neighborhood around first click has zero mines
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            const nr = firstRow + dr;
            const nc = firstCol + dc;
            if (nr >= 0 && nr < spec.rows && nc >= 0 && nc < spec.cols) {
              expect(next.mines[nr * spec.cols + nc]).toBe(false);
            }
          }
        }
        expect(next.adjacentMines[firstRow * spec.cols + firstCol]).toBe(0);
        expect(next.revealed[firstRow * spec.cols + firstCol]).toBe(true);
      }
    }
  });

  it('expands connected blank regions and stops at numbered boundaries using iterative BFS', () => {
    // Place 10 mines all along the bottom two rows of easy 9x9 so top area is a large connected zero zone
    const mineCoords: Array<[number, number]> = [
      [7, 0], [7, 1], [7, 2], [7, 3], [7, 4],
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4],
    ];
    const base = buildCustomPlayingState('easy', mineCoords);
    expect(isValidMinesweeperState(base)).toBe(true);

    const next = minesweeperReducer(base, { type: 'reveal', row: 0, col: 0 });
    expect(isValidMinesweeperState(next)).toBe(true);

    // Rows 0..5 should be fully revealed (all 0s), row 6 cols 0..5 are number boundaries (also revealed)
    for (let r = 0; r <= 6; r += 1) {
      for (let c = 0; c < 9; c += 1) {
        expect(next.revealed[r * 9 + c]).toBe(true);
      }
    }
    // No mine is revealed
    for (const [mr, mc] of mineCoords) {
      expect(next.revealed[mr * 9 + mc]).toBe(false);
    }
  });

  it('handles chord quick-open: no-op when flags mismatch, expands when flags match, loses on misplaced flag', () => {
    // 10 mines in easy 9x9; put 1 mine at (0, 1) and remaining 9 mines at row 8
    const mineCoords: Array<[number, number]> = [
      [0, 1],
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 6], [8, 7], [8, 8],
    ];
    let state = buildCustomPlayingState('easy', mineCoords);
    // Reveal (0, 0) which has adjacentMines === 1 (from (0, 1))
    state = minesweeperReducer(state, { type: 'reveal', row: 0, col: 0 });
    expect(state.adjacentMines[0]).toBe(1);
    expect(state.revealed[0]).toBe(true);

    // 1) Insufficient flags -> chord is a no-op
    const noOpState = minesweeperReducer(state, { type: 'chord', row: 0, col: 0 });
    expect(noOpState).toBe(state);

    // 2) Correct flag at (0, 1) -> chord reveals (1, 0) and (1, 1)
    let flaggedCorrect = minesweeperReducer(state, { type: 'toggleFlag', row: 0, col: 1 });
    expect(getRemainingMines(flaggedCorrect)).toBe(9);
    flaggedCorrect = minesweeperReducer(flaggedCorrect, { type: 'chord', row: 0, col: 0 });
    expect(flaggedCorrect.status).toBe('playing');
    expect(flaggedCorrect.revealed[1 * 9 + 0]).toBe(true);
    expect(flaggedCorrect.revealed[1 * 9 + 1]).toBe(true);
    expect(flaggedCorrect.revealed[0 * 9 + 1]).toBe(false);

    // 3) Misplaced flag at (1, 0) instead of (0, 1) -> chord hits mine at (0, 1) and loses
    let flaggedWrong = minesweeperReducer(state, { type: 'toggleFlag', row: 1, col: 0 });
    flaggedWrong = minesweeperReducer(flaggedWrong, { type: 'chord', row: 0, col: 0 });
    expect(flaggedWrong.status).toBe('lost');
    expect(flaggedWrong.explodedIndex).toBe(0 * 9 + 1);
    expect(flaggedWrong.flagged[1 * 9 + 0]).toBe(true);
    expect(flaggedWrong.mines[1 * 9 + 0]).toBe(false);
    expect(isValidMinesweeperState(flaggedWrong)).toBe(true);
  });

  it('detects win when all safe cells are revealed and auto-flags all remaining mines', () => {
    const mineCoords: Array<[number, number]> = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4],
      [8, 5], [8, 6], [8, 7], [8, 8], [7, 8],
    ];
    let state = buildCustomPlayingState('easy', mineCoords);
    // Revealing (0, 0) expands rows 0..7 except cells cut off or mines; reveal all remaining non-mines
    for (let r = 0; r < state.rows; r += 1) {
      for (let c = 0; c < state.cols; c += 1) {
        const idx = r * state.cols + c;
        if (!state.mines[idx] && !state.revealed[idx]) {
          state = minesweeperReducer(state, { type: 'reveal', row: r, col: c });
        }
      }
    }

    expect(state.status).toBe('won');
    expect(getRemainingMines(state)).toBe(0);
    for (let i = 0; i < state.mines.length; i += 1) {
      if (state.mines[i]) {
        expect(state.flagged[i]).toBe(true);
      } else {
        expect(state.revealed[i]).toBe(true);
      }
    }
    expect(isValidMinesweeperState(state)).toBe(true);
  });

  it('serializes/deserializes valid states and rejects corrupted or tampered payloads', () => {
    const rng = createSeededRng(42);
    let state = createInitialMinesweeperState('medium');
    expect(deserializeMinesweeperState(serializeMinesweeperState(state))).toEqual(state);

    state = minesweeperReducer(state, { type: 'reveal', row: 5, col: 5 }, rng);
    state = minesweeperReducer(state, { type: 'toggleFlag', row: 0, col: 0 }, rng);
    expect(deserializeMinesweeperState(serializeMinesweeperState(state))).toEqual(state);

    // Corrupted / tampered payloads must return null
    expect(deserializeMinesweeperState('{not-json')).toBeNull();
    expect(deserializeMinesweeperState(JSON.stringify(null))).toBeNull();
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, version: 2 }))).toBeNull();
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, difficulty: 'insane' }))).toBeNull();
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, rows: 99 }))).toBeNull();
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, moves: -1 }))).toBeNull();

    // Tamper adjacentMines
    const badAdj = state.adjacentMines.slice();
    badAdj[0] = (badAdj[0]! + 1) % 9;
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, adjacentMines: badAdj }))).toBeNull();

    // Cell both revealed and flagged
    const badFlagged = state.flagged.slice();
    badFlagged[5 * state.cols + 5] = true;
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, flagged: badFlagged }))).toBeNull();

    // Wrong mine count
    const badMines = state.mines.slice();
    const firstMineIdx = badMines.indexOf(true);
    badMines[firstMineIdx] = false;
    expect(deserializeMinesweeperState(JSON.stringify({ ...state, mines: badMines }))).toBeNull();

    // Lost without valid explodedIndex
    expect(
      deserializeMinesweeperState(JSON.stringify({ ...state, status: 'lost', explodedIndex: null })),
    ).toBeNull();
  });

  it('maps landscape/portrait transposed coordinates bijectively without mutating underlying state', () => {
    const rng = createSeededRng(777);
    const state = minesweeperReducer(
      createInitialMinesweeperState('hard'),
      { type: 'reveal', row: 4, col: 7 },
      rng,
    );
    const snapshotBefore = serializeMinesweeperState(state);

    const landscape = getDisplayDimensions(state.rows, state.cols, false);
    expect(landscape).toEqual({ displayRows: 12, displayCols: 16, transposed: false });

    const portrait = getDisplayDimensions(state.rows, state.cols, true);
    expect(portrait).toEqual({ displayRows: 16, displayCols: 12, transposed: true });

    // Bijection check in both orientations
    for (const dims of [landscape, portrait]) {
      const seenLogical = new Set<string>();
      for (let dr = 0; dr < dims.displayRows; dr += 1) {
        for (let dc = 0; dc < dims.displayCols; dc += 1) {
          const logical = displayToLogical(dr, dc, state.rows, state.cols, dims.transposed);
          const back = logicalToDisplay(
            logical.row,
            logical.col,
            state.rows,
            state.cols,
            dims.transposed,
          );
          expect(back).toEqual({ displayRow: dr, displayCol: dc });
          seenLogical.add(`${logical.row},${logical.col}`);
        }
      }
      expect(seenLogical.size).toBe(state.rows * state.cols);
    }

    // Underlying state untouched
    expect(serializeMinesweeperState(state)).toBe(snapshotBefore);
  });

  it('survives 12,000 seeded random operations preserving all state invariants', () => {
    const rng = createSeededRng(20261218);
    let state = createInitialMinesweeperState('easy');

    for (let step = 0; step < 12_000; step += 1) {
      const pick = rng();
      let action: MinesweeperAction;
      if (state.status === 'won' || state.status === 'lost' || pick < 0.03) {
        const diff =
          MINESWEEPER_DIFFICULTY_ORDER[Math.floor(rng() * MINESWEEPER_DIFFICULTY_ORDER.length)]!;
        action = pick < 0.015 ? { type: 'reset' } : { type: 'newGame', difficulty: diff };
      } else {
        const row = Math.floor(rng() * state.rows);
        const col = Math.floor(rng() * state.cols);
        if (pick < 0.55) {
          action = { type: 'reveal', row, col };
        } else if (pick < 0.82) {
          action = { type: 'toggleFlag', row, col };
        } else {
          action = { type: 'chord', row, col };
        }
      }

      state = minesweeperReducer(state, action, rng);
      expect(isValidMinesweeperState(state)).toBe(true);
    }

    expect(deserializeMinesweeperState(serializeMinesweeperState(state))).toEqual(state);
  });

  it('rejects illegal coordinates and actions via safeDispatch (反证拦截)', () => {
    const state = createInitialMinesweeperState('easy');
    const errors: Error[] = [];

    const illegalCases: unknown[] = [
      { type: 'reveal', row: -1, col: 0 },
      { type: 'reveal', row: 0, col: 9 },
      { type: 'reveal', row: 9, col: 0 },
      { type: 'reveal', row: 1.5, col: 2 },
      { type: 'toggleFlag', row: Number.NaN, col: 0 },
      { type: 'chord', row: 0, col: Number.POSITIVE_INFINITY },
      { type: 'newGame', difficulty: 'expert' },
      { type: 'unknownAction' },
      null,
      undefined,
    ];

    for (const badAction of illegalCases) {
      const res = safeDispatch(
        () => minesweeperReducer(state, badAction as MinesweeperAction),
        (err) => errors.push(err),
      );
      expect(res.ok).toBe(false);
    }

    expect(errors.length).toBe(illegalCases.length);
  });

  it('guarantees WCAG 2.1 >= 4.5:1 contrast for mine numbers 1-8 against revealed cell background in light and dark themes', () => {
    for (const mode of ['light', 'dark'] as const) {
      const palette = MINIGAME_PALETTE[mode];
      expect(palette.mineNumbers.length).toBe(8);
      for (let i = 0; i < palette.mineNumbers.length; i += 1) {
        const fg = palette.mineNumbers[i]!;
        const ratio = wcagContrastRatio(fg, palette.mineCellRevealedBg);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
