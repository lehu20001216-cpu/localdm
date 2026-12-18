import {
  cloneBoard,
  findMatches,
  getCell,
  hasMatches,
  hasValidMove,
  isAdjacent,
  isValidBoard,
  randomPiece,
  setCell,
  shuffleBoard,
} from './board';
import {
  BOARD_COLS,
  BOARD_ROWS,
  MAX_CASCADES,
  type Board,
  type BoardWithEmpty,
  type CellPos,
  type PieceType,
  type ResolveStep,
  type ResolveSwapResult,
  type Rng,
  type TileFall,
  type TileSpawn,
} from './types';

function clearAndRefill(
  board: Board,
  clearedCells: readonly CellPos[],
  rng: Rng,
): {
  boardAfterClear: BoardWithEmpty;
  boardAfterRefill: Board;
  falls: TileFall[];
  spawns: TileSpawn[];
} {
  const boardAfterClear: BoardWithEmpty = board.map((row) => [...row]);

  for (const pos of clearedCells) {
    const targetRow = boardAfterClear[pos.row];
    if (targetRow) {
      targetRow[pos.col] = null;
    }
  }

  const nextBoard: Board = Array.from({ length: BOARD_ROWS }, () =>
    new Array<PieceType>(BOARD_COLS).fill(0),
  );
  const falls: TileFall[] = [];
  const spawns: TileSpawn[] = [];

  for (let c = 0; c < BOARD_COLS; c++) {
    let writeRow = BOARD_ROWS - 1;

    // Gravity: compact surviving pieces downward
    for (let r = BOARD_ROWS - 1; r >= 0; r--) {
      const piece = boardAfterClear[r]?.[c];
      if (piece !== null && piece !== undefined) {
        setCell(nextBoard, writeRow, c, piece);
        if (writeRow !== r) {
          falls.push({
            from: { row: r, col: c },
            to: { row: writeRow, col: c },
            piece,
          });
        }
        writeRow--;
      }
    }

    // Refill empty slots at top of column
    let spawnIndex = 0;
    for (let r = writeRow; r >= 0; r--) {
      const piece = randomPiece(rng);
      setCell(nextBoard, r, c, piece);
      spawns.push({
        to: { row: r, col: c },
        piece,
        spawnIndex,
      });
      spawnIndex++;
    }
  }

  return {
    boardAfterClear,
    boardAfterRefill: nextBoard,
    falls,
    spawns,
  };
}

/**
 * Synchronously resolves a swap between cells `a` and `b`, including all cascades,
 * cross-match deduplication, scoring, cascade cap protection (max 50), and
 * deadlock shuffling to guarantee a stable `finalBoard`.
 */
export function resolveSwap(
  board: readonly (readonly PieceType[])[],
  a: CellPos,
  b: CellPos,
  rng: Rng,
): ResolveSwapResult {
  const original = cloneBoard(board);

  if (!isValidBoard(board) || !isAdjacent(a, b)) {
    return {
      valid: false,
      steps: [],
      finalBoard: original,
      scoreDelta: 0,
      shuffled: false,
      cascadeCount: 0,
    };
  }

  const pieceA = getCell(board, a.row, a.col);
  const pieceB = getCell(board, b.row, b.col);
  if (pieceA === undefined || pieceB === undefined) {
    return {
      valid: false,
      steps: [],
      finalBoard: original,
      scoreDelta: 0,
      shuffled: false,
      cascadeCount: 0,
    };
  }

  let current = cloneBoard(board);
  setCell(current, a.row, a.col, pieceB);
  setCell(current, b.row, b.col, pieceA);

  let matchResult = findMatches(current);
  if (matchResult.groups.length === 0) {
    return {
      valid: false,
      steps: [],
      finalBoard: original,
      scoreDelta: 0,
      shuffled: false,
      cascadeCount: 0,
    };
  }

  const steps: ResolveStep[] = [];
  let totalScoreDelta = 0;
  let cascadeCount = 0;
  let shuffled = false;

  while (matchResult.groups.length > 0 && cascadeCount < MAX_CASCADES) {
    cascadeCount++;
    const stepScore = matchResult.baseScore * cascadeCount;
    totalScoreDelta += stepScore;

    const { boardAfterClear, boardAfterRefill, falls, spawns } = clearAndRefill(
      current,
      matchResult.clearedCells,
      rng,
    );

    steps.push({
      cascadeIndex: cascadeCount,
      matches: matchResult.groups,
      clearedCells: matchResult.clearedCells,
      scoreDelta: stepScore,
      falls,
      spawns,
      boardAfterClear,
      boardAfterRefill: cloneBoard(boardAfterRefill),
    });

    current = boardAfterRefill;
    matchResult = findMatches(current);
  }

  // Cascade cap exceeded (still has matches after MAX_CASCADES) OR no valid moves left -> stabilize via shuffle
  if (hasMatches(current) || !hasValidMove(current)) {
    const shuffleResult = shuffleBoard(current, rng);
    current = shuffleResult.board;
    shuffled = true;
  }

  return {
    valid: true,
    steps,
    finalBoard: current,
    scoreDelta: totalScoreDelta,
    shuffled,
    cascadeCount,
  };
}
