export type MinesweeperDifficulty = 'easy' | 'medium' | 'hard';

export interface MinesweeperDifficultySpec {
  readonly id: MinesweeperDifficulty;
  readonly label: string;
  /** 逻辑行数（困难档横屏 12 行 × 16 列，竖屏仅转置显示） */
  readonly rows: number;
  /** 逻辑列数 */
  readonly cols: number;
  readonly mines: number;
}

export type MinesweeperStatus = 'ready' | 'playing' | 'won' | 'lost';

export interface MinesweeperState {
  readonly version: 1;
  readonly difficulty: MinesweeperDifficulty;
  readonly rows: number;
  readonly cols: number;
  readonly mineCount: number;
  readonly status: MinesweeperStatus;
  readonly minesPlaced: boolean;
  readonly mines: readonly boolean[];
  readonly revealed: readonly boolean[];
  readonly flagged: readonly boolean[];
  readonly adjacentMines: readonly number[];
  /** 踩雷判负时记录首个踩中雷的逻辑索引；其余状态为 null。 */
  readonly explodedIndex: number | null;
  readonly moves: number;
}

export type MinesweeperAction =
  | { type: 'newGame'; difficulty?: MinesweeperDifficulty }
  | { type: 'reveal'; row: number; col: number }
  | { type: 'toggleFlag'; row: number; col: number }
  | { type: 'chord'; row: number; col: number }
  | { type: 'reset' };

export interface DisplayDimensions {
  readonly displayRows: number;
  readonly displayCols: number;
  readonly transposed: boolean;
}

export interface LogicalCoord {
  readonly row: number;
  readonly col: number;
}

export interface DisplayCoord {
  readonly displayRow: number;
  readonly displayCol: number;
}
