import type {
  DisplayCoord,
  DisplayDimensions,
  LogicalCoord,
  MinesweeperAction,
  MinesweeperDifficulty,
  MinesweeperDifficultySpec,
  MinesweeperState,
} from './types';

export const MINESWEEPER_DIFFICULTIES: Readonly<
  Record<MinesweeperDifficulty, MinesweeperDifficultySpec>
> = {
  easy: {
    id: 'easy',
    label: '简单',
    rows: 9,
    cols: 9,
    mines: 10,
  },
  medium: {
    id: 'medium',
    label: '中等',
    rows: 12,
    cols: 12,
    mines: 22,
  },
  hard: {
    id: 'hard',
    label: '困难',
    rows: 12,
    cols: 16,
    mines: 34,
  },
};

export const MINESWEEPER_DIFFICULTY_ORDER: readonly MinesweeperDifficulty[] = [
  'easy',
  'medium',
  'hard',
];

const NEIGHBOR_DELTAS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

function isValidDifficulty(value: unknown): value is MinesweeperDifficulty {
  return value === 'easy' || value === 'medium' || value === 'hard';
}

function assertCoordInBounds(rows: number, cols: number, row: number, col: number): void {
  if (
    typeof row !== 'number' ||
    typeof col !== 'number' ||
    !Number.isInteger(row) ||
    !Number.isInteger(col) ||
    row < 0 ||
    row >= rows ||
    col < 0 ||
    col >= cols
  ) {
    throw new Error(
      `Minesweeper: coordinate (${String(row)}, ${String(col)}) out of bounds for ${rows}x${cols}`,
    );
  }
}

function normalizeRngValue(rng: () => number): number {
  const raw = rng();
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0;
  }
  if (raw <= 0) return 0;
  if (raw >= 1) return 0.999999999999;
  return raw;
}

export function createInitialMinesweeperState(
  difficulty: MinesweeperDifficulty = 'easy',
): MinesweeperState {
  if (!isValidDifficulty(difficulty)) {
    throw new Error(`Minesweeper: unsupported difficulty ${String(difficulty)}`);
  }
  const spec = MINESWEEPER_DIFFICULTIES[difficulty];
  const total = spec.rows * spec.cols;
  return {
    version: 1,
    difficulty: spec.id,
    rows: spec.rows,
    cols: spec.cols,
    mineCount: spec.mines,
    status: 'ready',
    minesPlaced: false,
    mines: new Array<boolean>(total).fill(false),
    revealed: new Array<boolean>(total).fill(false),
    flagged: new Array<boolean>(total).fill(false),
    adjacentMines: new Array<number>(total).fill(0),
    explodedIndex: null,
    moves: 0,
  };
}

export function countFlaggedCells(state: MinesweeperState): number {
  let count = 0;
  for (let i = 0; i < state.flagged.length; i += 1) {
    if (state.flagged[i]) count += 1;
  }
  return count;
}

export function getRemainingMines(state: MinesweeperState): number {
  return state.mineCount - countFlaggedCells(state);
}

function computeAdjacentMines(
  rows: number,
  cols: number,
  mines: readonly boolean[],
): number[] {
  const total = rows * cols;
  const counts = new Array<number>(total).fill(0);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      if (mines[idx]) continue;
      let n = 0;
      for (let d = 0; d < NEIGHBOR_DELTAS.length; d += 1) {
        const nr = r + NEIGHBOR_DELTAS[d]![0];
        const nc = c + NEIGHBOR_DELTAS[d]![1];
        if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && mines[nr * cols + nc]) {
          n += 1;
        }
      }
      counts[idx] = n;
    }
  }
  return counts;
}

/**
 * 首次点击后布雷：
 * - 点击格及其周围 8 格（3×3 安全区，含四角与边缘）严格无雷；
 * - 雷数严格等于档位雷数；
 * - 随机数完全由参数 rng 注入，便于确定性复现。
 */
function placeMinesSafely(
  rows: number,
  cols: number,
  mineCount: number,
  safeRow: number,
  safeCol: number,
  rng: () => number,
): { mines: boolean[]; adjacentMines: number[] } {
  const total = rows * cols;
  const candidates: number[] = [];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (Math.abs(r - safeRow) <= 1 && Math.abs(c - safeCol) <= 1) {
        continue;
      }
      candidates.push(r * cols + c);
    }
  }

  if (candidates.length < mineCount) {
    throw new Error(
      `Minesweeper: insufficient safe candidates (${candidates.length}) for ${mineCount} mines`,
    );
  }

  // Partial Fisher-Yates shuffle to select exact mineCount distinct positions
  for (let i = 0; i < mineCount; i += 1) {
    const remaining = candidates.length - i;
    const pickOffset = Math.floor(normalizeRngValue(rng) * remaining);
    const swapIdx = i + pickOffset;
    const tmp = candidates[i]!;
    candidates[i] = candidates[swapIdx]!;
    candidates[swapIdx] = tmp;
  }

  const mines = new Array<boolean>(total).fill(false);
  for (let i = 0; i < mineCount; i += 1) {
    mines[candidates[i]!] = true;
  }

  const adjacentMines = computeAdjacentMines(rows, cols, mines);
  return { mines, adjacentMines };
}

/**
 * 显式队列迭代 BFS 展开空白区及数字边界（严格禁止递归）。
 */
function revealIterativeBfs(
  rows: number,
  cols: number,
  mines: readonly boolean[],
  adjacentMines: readonly number[],
  revealed: boolean[],
  flagged: readonly boolean[],
  startRow: number,
  startCol: number,
): void {
  const startIdx = startRow * cols + startCol;
  if (revealed[startIdx] || flagged[startIdx] || mines[startIdx]) {
    return;
  }

  revealed[startIdx] = true;
  if (adjacentMines[startIdx] !== 0) {
    return;
  }

  const queue: number[] = [startIdx];
  let head = 0;

  while (head < queue.length) {
    const idx = queue[head]!;
    head += 1;
    const r = Math.floor(idx / cols);
    const c = idx % cols;

    for (let d = 0; d < NEIGHBOR_DELTAS.length; d += 1) {
      const nr = r + NEIGHBOR_DELTAS[d]![0];
      const nc = c + NEIGHBOR_DELTAS[d]![1];
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) {
        continue;
      }
      const nIdx = nr * cols + nc;
      if (revealed[nIdx] || flagged[nIdx] || mines[nIdx]) {
        continue;
      }
      revealed[nIdx] = true;
      if (adjacentMines[nIdx] === 0) {
        queue.push(nIdx);
      }
    }
  }
}

function hasRevealedAllSafeCells(
  mines: readonly boolean[],
  revealed: readonly boolean[],
): boolean {
  for (let i = 0; i < mines.length; i += 1) {
    if (!mines[i] && !revealed[i]) {
      return false;
    }
  }
  return true;
}

function finalizeWinFlags(
  mines: readonly boolean[],
  flagged: boolean[],
): void {
  for (let i = 0; i < mines.length; i += 1) {
    if (mines[i]) {
      flagged[i] = true;
    }
  }
}

export function minesweeperReducer(
  state: MinesweeperState,
  action: MinesweeperAction,
  rng: () => number = Math.random,
): MinesweeperState {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    throw new Error('Minesweeper: invalid action object');
  }
  if (typeof rng !== 'function') {
    throw new Error('Minesweeper: rng must be a function');
  }

  switch (action.type) {
    case 'newGame': {
      const nextDifficulty = action.difficulty ?? state.difficulty;
      return createInitialMinesweeperState(nextDifficulty);
    }

    case 'reset': {
      return createInitialMinesweeperState(state.difficulty);
    }

    case 'toggleFlag': {
      assertCoordInBounds(state.rows, state.cols, action.row, action.col);
      if (state.status === 'won' || state.status === 'lost') {
        return state;
      }
      const idx = action.row * state.cols + action.col;
      if (state.revealed[idx]) {
        return state;
      }
      const nextFlagged = state.flagged.slice();
      nextFlagged[idx] = !nextFlagged[idx];
      return {
        ...state,
        flagged: nextFlagged,
        moves: state.moves + 1,
      };
    }

    case 'reveal': {
      assertCoordInBounds(state.rows, state.cols, action.row, action.col);
      if (state.status === 'won' || state.status === 'lost') {
        return state;
      }
      const idx = action.row * state.cols + action.col;
      if (state.flagged[idx] || state.revealed[idx]) {
        return state;
      }

      let mines: readonly boolean[] = state.mines;
      let adjacentMines: readonly number[] = state.adjacentMines;
      let minesPlaced = state.minesPlaced;

      if (!minesPlaced) {
        const placed = placeMinesSafely(
          state.rows,
          state.cols,
          state.mineCount,
          action.row,
          action.col,
          rng,
        );
        mines = placed.mines;
        adjacentMines = placed.adjacentMines;
        minesPlaced = true;
      }

      const nextRevealed = state.revealed.slice();
      const nextFlagged = state.flagged.slice();

      if (mines[idx]) {
        nextRevealed[idx] = true;
        return {
          ...state,
          mines,
          adjacentMines,
          minesPlaced,
          revealed: nextRevealed,
          flagged: nextFlagged,
          status: 'lost',
          explodedIndex: idx,
          moves: state.moves + 1,
        };
      }

      revealIterativeBfs(
        state.rows,
        state.cols,
        mines,
        adjacentMines,
        nextRevealed,
        nextFlagged,
        action.row,
        action.col,
      );

      if (hasRevealedAllSafeCells(mines, nextRevealed)) {
        finalizeWinFlags(mines, nextFlagged);
        return {
          ...state,
          mines,
          adjacentMines,
          minesPlaced,
          revealed: nextRevealed,
          flagged: nextFlagged,
          status: 'won',
          explodedIndex: null,
          moves: state.moves + 1,
        };
      }

      return {
        ...state,
        mines,
        adjacentMines,
        minesPlaced,
        revealed: nextRevealed,
        flagged: nextFlagged,
        status: 'playing',
        explodedIndex: null,
        moves: state.moves + 1,
      };
    }

    case 'chord': {
      assertCoordInBounds(state.rows, state.cols, action.row, action.col);
      if (state.status !== 'playing' || !state.minesPlaced) {
        return state;
      }
      const idx = action.row * state.cols + action.col;
      if (!state.revealed[idx]) {
        return state;
      }
      const targetNumber = state.adjacentMines[idx]!;
      if (targetNumber <= 0) {
        return state;
      }

      let surroundingFlags = 0;
      const hiddenUnflaggedNeighbors: Array<{ r: number; c: number; nIdx: number }> = [];

      for (let d = 0; d < NEIGHBOR_DELTAS.length; d += 1) {
        const nr = action.row + NEIGHBOR_DELTAS[d]![0];
        const nc = action.col + NEIGHBOR_DELTAS[d]![1];
        if (nr < 0 || nr >= state.rows || nc < 0 || nc >= state.cols) {
          continue;
        }
        const nIdx = nr * state.cols + nc;
        if (state.flagged[nIdx]) {
          surroundingFlags += 1;
        } else if (!state.revealed[nIdx]) {
          hiddenUnflaggedNeighbors.push({ r: nr, c: nc, nIdx });
        }
      }

      if (surroundingFlags !== targetNumber || hiddenUnflaggedNeighbors.length === 0) {
        return state;
      }

      const nextRevealed = state.revealed.slice();
      const nextFlagged = state.flagged.slice();
      let explodedIndex: number | null = null;

      for (let i = 0; i < hiddenUnflaggedNeighbors.length; i += 1) {
        const { r, c, nIdx } = hiddenUnflaggedNeighbors[i]!;
        if (state.mines[nIdx]) {
          nextRevealed[nIdx] = true;
          if (explodedIndex === null) {
            explodedIndex = nIdx;
          }
        } else {
          revealIterativeBfs(
            state.rows,
            state.cols,
            state.mines,
            state.adjacentMines,
            nextRevealed,
            nextFlagged,
            r,
            c,
          );
        }
      }

      if (explodedIndex !== null) {
        return {
          ...state,
          revealed: nextRevealed,
          flagged: nextFlagged,
          status: 'lost',
          explodedIndex,
          moves: state.moves + 1,
        };
      }

      if (hasRevealedAllSafeCells(state.mines, nextRevealed)) {
        finalizeWinFlags(state.mines, nextFlagged);
        return {
          ...state,
          revealed: nextRevealed,
          flagged: nextFlagged,
          status: 'won',
          explodedIndex: null,
          moves: state.moves + 1,
        };
      }

      return {
        ...state,
        revealed: nextRevealed,
        flagged: nextFlagged,
        moves: state.moves + 1,
      };
    }

    default: {
      throw new Error(
        `Minesweeper: unsupported action ${(action as { type?: unknown }).type}`,
      );
    }
  }
}

/**
 * 横竖屏显示尺寸计算：
 * 困难档横屏显示 16 列 × 12 行，竖屏转置为 12 列 × 16 行；
 * 旋转仅改变显示映射，绝不修改底层状态。
 */
export function getDisplayDimensions(
  rows: number,
  cols: number,
  isPortrait: boolean,
): DisplayDimensions {
  const transposed = isPortrait && cols > rows;
  return {
    displayRows: transposed ? cols : rows,
    displayCols: transposed ? rows : cols,
    transposed,
  };
}

export function displayToLogical(
  displayRow: number,
  displayCol: number,
  rows: number,
  cols: number,
  transposed: boolean,
): LogicalCoord {
  const displayRows = transposed ? cols : rows;
  const displayCols = transposed ? rows : cols;
  assertCoordInBounds(displayRows, displayCols, displayRow, displayCol);
  if (transposed) {
    return { row: displayCol, col: displayRow };
  }
  return { row: displayRow, col: displayCol };
}

export function logicalToDisplay(
  row: number,
  col: number,
  rows: number,
  cols: number,
  transposed: boolean,
): DisplayCoord {
  assertCoordInBounds(rows, cols, row, col);
  if (transposed) {
    return { displayRow: col, displayCol: row };
  }
  return { displayRow: row, displayCol: col };
}

export function isValidMinesweeperState(raw: unknown): raw is MinesweeperState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return false;
  if (!isValidDifficulty(obj.difficulty)) return false;

  const spec = MINESWEEPER_DIFFICULTIES[obj.difficulty];
  if (obj.rows !== spec.rows || obj.cols !== spec.cols || obj.mineCount !== spec.mines) {
    return false;
  }

  const status = obj.status;
  if (status !== 'ready' && status !== 'playing' && status !== 'won' && status !== 'lost') {
    return false;
  }

  if (typeof obj.minesPlaced !== 'boolean') return false;
  if (
    typeof obj.moves !== 'number' ||
    !Number.isSafeInteger(obj.moves) ||
    obj.moves < 0
  ) {
    return false;
  }

  const total = spec.rows * spec.cols;
  const { mines, revealed, flagged, adjacentMines } = obj;
  if (
    !Array.isArray(mines) ||
    !Array.isArray(revealed) ||
    !Array.isArray(flagged) ||
    !Array.isArray(adjacentMines) ||
    mines.length !== total ||
    revealed.length !== total ||
    flagged.length !== total ||
    adjacentMines.length !== total
  ) {
    return false;
  }

  let mineCounter = 0;
  let revealedCounter = 0;

  for (let i = 0; i < total; i += 1) {
    const isMine = mines[i];
    const isRev = revealed[i];
    const isFlag = flagged[i];
    const adj = adjacentMines[i];

    if (typeof isMine !== 'boolean' || typeof isRev !== 'boolean' || typeof isFlag !== 'boolean') {
      return false;
    }
    if (typeof adj !== 'number' || !Number.isInteger(adj) || adj < 0 || adj > 8) {
      return false;
    }
    if (isRev && isFlag) {
      return false;
    }
    if (isMine) mineCounter += 1;
    if (isRev) revealedCounter += 1;
  }

  if (!obj.minesPlaced) {
    if (status !== 'ready' || mineCounter !== 0 || revealedCounter !== 0) {
      return false;
    }
    if (obj.explodedIndex !== null) {
      return false;
    }
    for (let i = 0; i < total; i += 1) {
      if (adjacentMines[i] !== 0) return false;
    }
    return true;
  }

  if (mineCounter !== spec.mines) {
    return false;
  }

  // 校验 adjacentMines 与实际雷位完全一致
  const expectedAdj = computeAdjacentMines(spec.rows, spec.cols, mines as boolean[]);
  for (let i = 0; i < total; i += 1) {
    if (adjacentMines[i] !== expectedAdj[i]) {
      return false;
    }
  }

  if (status === 'lost') {
    if (
      typeof obj.explodedIndex !== 'number' ||
      !Number.isInteger(obj.explodedIndex) ||
      obj.explodedIndex < 0 ||
      obj.explodedIndex >= total ||
      !mines[obj.explodedIndex] ||
      !revealed[obj.explodedIndex]
    ) {
      return false;
    }
  } else {
    if (obj.explodedIndex !== null) {
      return false;
    }
    for (let i = 0; i < total; i += 1) {
      if (mines[i] && revealed[i]) {
        return false;
      }
    }
  }

  if (status === 'won') {
    if (!hasRevealedAllSafeCells(mines as boolean[], revealed as boolean[])) {
      return false;
    }
  }

  return true;
}

export function serializeMinesweeperState(state: MinesweeperState): string {
  return JSON.stringify(state);
}

export function deserializeMinesweeperState(raw: string): MinesweeperState | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidMinesweeperState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
