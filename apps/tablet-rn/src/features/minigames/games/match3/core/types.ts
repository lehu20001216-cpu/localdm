export const BOARD_ROWS = 8;
export const BOARD_COLS = 8;
export const PIECE_COUNT = 6;
export const MAX_CASCADES = 50;
export const MAX_SHUFFLE_ATTEMPTS = 100;
export const MATCH3_SAVE_VERSION = 1;

export type PieceType = 0 | 1 | 2 | 3 | 4 | 5;

export type Board = PieceType[][];

export type BoardWithEmpty = (PieceType | null)[][];

export interface CellPos {
  readonly row: number;
  readonly col: number;
}

export type Rng = () => number;

export interface MatchGroup {
  readonly piece: PieceType;
  readonly cells: readonly CellPos[];
  readonly score: number;
}

export interface TileFall {
  readonly from: CellPos;
  readonly to: CellPos;
  readonly piece: PieceType;
}

export interface TileSpawn {
  readonly to: CellPos;
  readonly piece: PieceType;
  /** 0-based order from bottom-most spawned cell in this column, useful for drop-in animation offset. */
  readonly spawnIndex: number;
}

export interface ResolveStep {
  readonly cascadeIndex: number;
  readonly matches: readonly MatchGroup[];
  readonly clearedCells: readonly CellPos[];
  readonly scoreDelta: number;
  readonly falls: readonly TileFall[];
  readonly spawns: readonly TileSpawn[];
  readonly boardAfterClear: BoardWithEmpty;
  readonly boardAfterRefill: Board;
}

export interface ResolveSwapResult {
  readonly valid: boolean;
  readonly steps: readonly ResolveStep[];
  readonly finalBoard: Board;
  readonly scoreDelta: number;
  readonly shuffled: boolean;
  readonly cascadeCount: number;
}

export interface SwapResolution extends ResolveSwapResult {
  readonly a: CellPos;
  readonly b: CellPos;
}

export interface Match3State {
  readonly board: Board;
  readonly score: number;
  readonly bestScore: number;
  readonly moves: number;
  readonly selected: CellPos | null;
  readonly lastResolution: SwapResolution | null;
}

export type Match3Action =
  | { readonly type: 'SELECT_CELL'; readonly pos: CellPos }
  | { readonly type: 'CLEAR_SELECTION' }
  | { readonly type: 'SWAP'; readonly a: CellPos; readonly b: CellPos }
  | { readonly type: 'ACK_RESOLUTION' }
  | { readonly type: 'RESTART' };

export interface Match3PersistedState {
  readonly version: typeof MATCH3_SAVE_VERSION;
  readonly board: Board;
  readonly score: number;
  readonly bestScore: number;
  readonly moves: number;
}
