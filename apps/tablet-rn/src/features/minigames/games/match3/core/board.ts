import {
  BOARD_COLS,
  BOARD_ROWS,
  MAX_SHUFFLE_ATTEMPTS,
  PIECE_COUNT,
  type Board,
  type CellPos,
  type MatchGroup,
  type PieceType,
  type Rng,
} from './types';

const ALL_PIECES: readonly PieceType[] = [0, 1, 2, 3, 4, 5];

/**
 * Deterministic verified fallback board (8x8, 6 colors, zero matches, at least one valid move).
 * Swapping (0, 2) = 1 and (1, 2) = 0 creates a horizontal 3-match of 0s at row 0 cols 0..2.
 */
const FALLBACK_STABLE_BOARD: readonly (readonly PieceType[])[] = [
  [0, 0, 1, 2, 3, 4, 5, 0],
  [2, 3, 0, 4, 5, 0, 1, 2],
  [4, 5, 2, 1, 0, 3, 4, 5],
  [1, 2, 3, 5, 4, 1, 2, 3],
  [3, 4, 5, 0, 1, 2, 3, 4],
  [5, 0, 1, 2, 3, 4, 5, 1],
  [2, 1, 4, 3, 5, 0, 2, 4],
  [4, 3, 0, 1, 2, 5, 0, 3],
];

export function nextInt(rng: Rng, maxExclusive: number): number {
  if (maxExclusive <= 1) {
    return 0;
  }
  const raw = rng();
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return 0;
  }
  const clamped = raw <= 0 ? 0 : raw >= 1 ? 1 - Number.EPSILON : raw;
  const idx = Math.floor(clamped * maxExclusive);
  return idx >= maxExclusive ? maxExclusive - 1 : idx;
}

export function randomPiece(rng: Rng): PieceType {
  return ALL_PIECES[nextInt(rng, PIECE_COUNT)] ?? 0;
}

export function isValidPiece(value: unknown): value is PieceType {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < PIECE_COUNT
  );
}

export function isInBounds(pos: CellPos): boolean {
  return (
    typeof pos.row === 'number' &&
    typeof pos.col === 'number' &&
    Number.isInteger(pos.row) &&
    Number.isInteger(pos.col) &&
    pos.row >= 0 &&
    pos.row < BOARD_ROWS &&
    pos.col >= 0 &&
    pos.col < BOARD_COLS
  );
}

export function isSameCell(a: CellPos, b: CellPos): boolean {
  return a.row === b.row && a.col === b.col;
}

export function isAdjacent(a: CellPos, b: CellPos): boolean {
  if (!isInBounds(a) || !isInBounds(b)) {
    return false;
  }
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;
}

export function isValidBoard(board: unknown): board is Board {
  if (!Array.isArray(board) || board.length !== BOARD_ROWS) {
    return false;
  }
  for (let r = 0; r < BOARD_ROWS; r++) {
    const row = board[r];
    if (!Array.isArray(row) || row.length !== BOARD_COLS) {
      return false;
    }
    for (let c = 0; c < BOARD_COLS; c++) {
      if (!isValidPiece(row[c])) {
        return false;
      }
    }
  }
  return true;
}

export function cloneBoard(board: readonly (readonly PieceType[])[]): Board {
  const copy: Board = [];
  for (let r = 0; r < board.length; r++) {
    const row = board[r];
    copy.push(row ? [...row] : []);
  }
  return copy;
}

export function getCell(
  board: readonly (readonly PieceType[])[],
  row: number,
  col: number,
): PieceType | undefined {
  return board[row]?.[col];
}

export function setCell(
  board: Board,
  row: number,
  col: number,
  value: PieceType,
): void {
  const targetRow = board[row];
  if (targetRow && col >= 0 && col < targetRow.length) {
    targetRow[col] = value;
  }
}

export function scoreForMatchSize(cellCount: number): number {
  if (cellCount >= 5) {
    return 100;
  }
  if (cellCount === 4) {
    return 60;
  }
  if (cellCount === 3) {
    return 30;
  }
  return 0;
}

export interface FindMatchesResult {
  readonly groups: readonly MatchGroup[];
  readonly clearedCells: readonly CellPos[];
  readonly baseScore: number;
}

interface RawRun {
  readonly piece: PieceType;
  readonly cellKeys: readonly number[];
}

function cellKey(row: number, col: number): number {
  return row * BOARD_COLS + col;
}

function keyToPos(key: number): CellPos {
  return {
    row: Math.floor(key / BOARD_COLS),
    col: key % BOARD_COLS,
  };
}

/**
 * Finds all horizontal and vertical runs of length >= 3 and merges runs that share
 * at least one cell coordinate (L-shape, T-shape, cross-shape) so every matched cell
 * is deduplicated before clearing and scoring.
 */
export function findMatches(
  board: readonly (readonly PieceType[])[],
): FindMatchesResult {
  const runs: RawRun[] = [];

  // Horizontal runs
  for (let r = 0; r < BOARD_ROWS; r++) {
    let c = 0;
    while (c < BOARD_COLS) {
      const piece = getCell(board, r, c);
      if (piece === undefined) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < BOARD_COLS && getCell(board, r, end) === piece) {
        end++;
      }
      if (end - c >= 3) {
        const keys: number[] = [];
        for (let col = c; col < end; col++) {
          keys.push(cellKey(r, col));
        }
        runs.push({ piece, cellKeys: keys });
      }
      c = end;
    }
  }

  // Vertical runs
  for (let c = 0; c < BOARD_COLS; c++) {
    let r = 0;
    while (r < BOARD_ROWS) {
      const piece = getCell(board, r, c);
      if (piece === undefined) {
        r++;
        continue;
      }
      let end = r + 1;
      while (end < BOARD_ROWS && getCell(board, end, c) === piece) {
        end++;
      }
      if (end - r >= 3) {
        const keys: number[] = [];
        for (let row = r; row < end; row++) {
          keys.push(cellKey(row, c));
        }
        runs.push({ piece, cellKeys: keys });
      }
      r = end;
    }
  }

  if (runs.length === 0) {
    return { groups: [], clearedCells: [], baseScore: 0 };
  }

  // Union-Find over runs that share at least one cell coordinate
  const parent: number[] = [];
  for (let i = 0; i < runs.length; i++) {
    parent.push(i);
  }

  const findRoot = (x: number): number => {
    let curr = x;
    while (parent[curr] !== undefined && parent[curr] !== curr) {
      const next = parent[curr]!;
      parent[curr] = parent[next] ?? next;
      curr = next;
    }
    return curr;
  };

  const union = (a: number, b: number): void => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) {
      parent[rb] = ra;
    }
  };

  const cellOwner = new Map<number, number>();
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    for (const key of run.cellKeys) {
      const existing = cellOwner.get(key);
      if (existing === undefined) {
        cellOwner.set(key, i);
      } else {
        union(existing, i);
      }
    }
  }

  const mergedKeysByRoot = new Map<
    number,
    { piece: PieceType; keys: Set<number> }
  >();
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i]!;
    const root = findRoot(i);
    let entry = mergedKeysByRoot.get(root);
    if (!entry) {
      entry = { piece: run.piece, keys: new Set<number>() };
      mergedKeysByRoot.set(root, entry);
    }
    for (const key of run.cellKeys) {
      entry.keys.add(key);
    }
  }

  const groups: MatchGroup[] = [];
  const allClearedKeys = new Set<number>();
  let baseScore = 0;

  for (const entry of mergedKeysByRoot.values()) {
    const sortedKeys = Array.from(entry.keys).sort((a, b) => a - b);
    const cells = sortedKeys.map(keyToPos);
    const score = scoreForMatchSize(cells.length);
    groups.push({ piece: entry.piece, cells, score });
    baseScore += score;
    for (const key of sortedKeys) {
      allClearedKeys.add(key);
    }
  }

  const clearedCells = Array.from(allClearedKeys)
    .sort((a, b) => a - b)
    .map(keyToPos);

  return { groups, clearedCells, baseScore };
}

export function hasMatches(board: readonly (readonly PieceType[])[]): boolean {
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      const p = getCell(board, r, c);
      if (p === undefined) {
        continue;
      }
      if (
        c + 2 < BOARD_COLS &&
        getCell(board, r, c + 1) === p &&
        getCell(board, r, c + 2) === p
      ) {
        return true;
      }
      if (
        r + 2 < BOARD_ROWS &&
        getCell(board, r + 1, c) === p &&
        getCell(board, r + 2, c) === p
      ) {
        return true;
      }
    }
  }
  return false;
}

function formsMatchAt(
  board: readonly (readonly PieceType[])[],
  row: number,
  col: number,
): boolean {
  const piece = getCell(board, row, col);
  if (piece === undefined) {
    return false;
  }

  let horizontal = 1;
  for (let c = col - 1; c >= 0 && getCell(board, row, c) === piece; c--) {
    horizontal++;
  }
  for (let c = col + 1; c < BOARD_COLS && getCell(board, row, c) === piece; c++) {
    horizontal++;
  }
  if (horizontal >= 3) {
    return true;
  }

  let vertical = 1;
  for (let r = row - 1; r >= 0 && getCell(board, r, col) === piece; r--) {
    vertical++;
  }
  for (let r = row + 1; r < BOARD_ROWS && getCell(board, r, col) === piece; r++) {
    vertical++;
  }
  return vertical >= 3;
}

export interface ValidMove {
  readonly a: CellPos;
  readonly b: CellPos;
}

function swapCreatesMatch(
  board: Board,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
): boolean {
  const p1 = getCell(board, r1, c1);
  const p2 = getCell(board, r2, c2);
  if (p1 === undefined || p2 === undefined || p1 === p2) {
    return false;
  }

  setCell(board, r1, c1, p2);
  setCell(board, r2, c2, p1);
  const matched = formsMatchAt(board, r1, c1) || formsMatchAt(board, r2, c2);
  setCell(board, r1, c1, p1);
  setCell(board, r2, c2, p2);
  return matched;
}

export function findValidMoves(
  board: readonly (readonly PieceType[])[],
): ValidMove[] {
  if (!isValidBoard(board)) {
    return [];
  }
  const work = cloneBoard(board);
  const moves: ValidMove[] = [];

  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (c + 1 < BOARD_COLS && swapCreatesMatch(work, r, c, r, c + 1)) {
        moves.push({ a: { row: r, col: c }, b: { row: r, col: c + 1 } });
      }
      if (r + 1 < BOARD_ROWS && swapCreatesMatch(work, r, c, r + 1, c)) {
        moves.push({ a: { row: r, col: c }, b: { row: r + 1, col: c } });
      }
    }
  }

  return moves;
}

export function hasValidMove(board: readonly (readonly PieceType[])[]): boolean {
  if (!isValidBoard(board)) {
    return false;
  }
  const work = cloneBoard(board);
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (c + 1 < BOARD_COLS && swapCreatesMatch(work, r, c, r, c + 1)) {
        return true;
      }
      if (r + 1 < BOARD_ROWS && swapCreatesMatch(work, r, c, r + 1, c)) {
        return true;
      }
    }
  }
  return false;
}

export function isStableBoard(board: unknown): board is Board {
  return isValidBoard(board) && !hasMatches(board) && hasValidMove(board);
}

function generateMatchFreeBoard(rng: Rng): Board {
  const board: Board = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    const row: PieceType[] = [];
    board.push(row);
    for (let c = 0; c < BOARD_COLS; c++) {
      const forbiddenA =
        c >= 2 && row[c - 1] === row[c - 2] ? row[c - 1] : undefined;
      const forbiddenB =
        r >= 2 &&
        getCell(board, r - 1, c) === getCell(board, r - 2, c)
          ? getCell(board, r - 1, c)
          : undefined;

      const candidates: PieceType[] = [];
      for (const piece of ALL_PIECES) {
        if (piece !== forbiddenA && piece !== forbiddenB) {
          candidates.push(piece);
        }
      }
      const chosen = candidates[nextInt(rng, candidates.length)] ?? 0;
      row.push(chosen);
    }
  }
  return board;
}

/**
 * Generates an 8x8 initial board guaranteed to have no empty cells,
 * no existing matches, and at least one valid move.
 */
export function createInitialBoard(rng: Rng): Board {
  for (let attempt = 0; attempt < MAX_SHUFFLE_ATTEMPTS; attempt++) {
    const candidate = generateMatchFreeBoard(rng);
    if (!hasMatches(candidate) && hasValidMove(candidate)) {
      return candidate;
    }
  }
  return cloneBoard(FALLBACK_STABLE_BOARD);
}

export interface ShuffleResult {
  readonly board: Board;
  readonly regenerated: boolean;
  readonly attempts: number;
}

/**
 * Shuffles existing pieces up to `maxAttempts` (default 100) times until a stable board
 * (no matches and at least one valid move) is found. If all attempts fail, regenerates
 * a brand new stable board.
 */
export function shuffleBoard(
  board: readonly (readonly PieceType[])[],
  rng: Rng,
  maxAttempts: number = MAX_SHUFFLE_ATTEMPTS,
): ShuffleResult {
  const flat: PieceType[] = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      const p = getCell(board, r, c);
      flat.push(p !== undefined && isValidPiece(p) ? p : randomPiece(rng));
    }
  }

  const limit = Math.max(1, Math.floor(maxAttempts));
  for (let attempt = 1; attempt <= limit; attempt++) {
    const pool = [...flat];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = nextInt(rng, i + 1);
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }

    const candidate: Board = [];
    for (let r = 0; r < BOARD_ROWS; r++) {
      candidate.push(pool.slice(r * BOARD_COLS, (r + 1) * BOARD_COLS));
    }

    if (!hasMatches(candidate) && hasValidMove(candidate)) {
      return { board: candidate, regenerated: false, attempts: attempt };
    }
  }

  return {
    board: createInitialBoard(rng),
    regenerated: true,
    attempts: limit,
  };
}
