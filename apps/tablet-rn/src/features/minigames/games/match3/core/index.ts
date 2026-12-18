export {
  BOARD_COLS,
  BOARD_ROWS,
  MATCH3_SAVE_VERSION,
  MAX_CASCADES,
  MAX_SHUFFLE_ATTEMPTS,
  PIECE_COUNT,
  type Board,
  type BoardWithEmpty,
  type CellPos,
  type Match3Action,
  type Match3PersistedState,
  type Match3State,
  type MatchGroup,
  type PieceType,
  type ResolveStep,
  type ResolveSwapResult,
  type Rng,
  type SwapResolution,
  type TileFall,
  type TileSpawn,
} from './types';

export {
  cloneBoard,
  createInitialBoard,
  findMatches,
  findValidMoves,
  getCell,
  hasMatches,
  hasValidMove,
  isAdjacent,
  isInBounds,
  isSameCell,
  isStableBoard,
  isValidBoard,
  isValidPiece,
  nextInt,
  randomPiece,
  scoreForMatchSize,
  setCell,
  shuffleBoard,
  type FindMatchesResult,
  type ShuffleResult,
  type ValidMove,
} from './board';

export { resolveSwap } from './resolve';

export { createMatch3State, match3Reducer } from './reducer';

export {
  deserializeMatch3State,
  serializeMatch3State,
  toPersistedMatch3State,
} from './serialize';
