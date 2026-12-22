import { boardRoom, SIDE_WIDTH } from '../../../shared/boardRoom';

export interface SudokuLayoutInput {
  viewportWidth: number;
  viewportHeight: number;
}

export interface SudokuLayout {
  controlsPlacement: 'side' | 'bottom';
  pad: number;
  cellSize: number;
  boardSize: number;
  keyWidth: number;
  keyHeight: number;
}

export const MIN_SUDOKU_CELL_SIZE = 34;
export const MAX_SUDOKU_CELL_SIZE = 96;
/** 右手边三乘三的键距，和竖屏排成一行时的键距 */
export const KEY_GAP = 12;
export const KEY_GAP_ROW = 6;

/** 竖屏：一行数字键加一行工具 */
const BOTTOM_CONTROLS = 168;
/** 横屏：标题、大钟、提示和工具那几行一共占多高 */
const SIDE_REST = 250;

export function computeSudokuLayout({ viewportWidth, viewportHeight }: SudokuLayoutInput): SudokuLayout {
  const { controlsPlacement, pad, width, height } = boardRoom(viewportWidth, viewportHeight, BOTTOM_CONTROLS);
  const side = controlsPlacement === 'side';
  // 外框 2 点粗，两边一共 4 点
  const fit = Math.floor((Math.min(width, height) - 4) / 9);
  const cellSize = Math.max(MIN_SUDOKU_CELL_SIZE, Math.min(MAX_SUDOKU_CELL_SIZE, fit));
  return {
    controlsPlacement,
    pad,
    cellSize,
    boardSize: cellSize * 9,
    keyWidth: Math.floor(side ? (SIDE_WIDTH - KEY_GAP * 2) / 3 : (width - KEY_GAP_ROW * 8) / 9),
    keyHeight: side ? Math.max(52, Math.min(92, Math.floor((height - SIDE_REST) / 3) - KEY_GAP)) : 72,
  };
}
