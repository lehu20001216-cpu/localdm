import { boardRoom } from '../../../shared/boardRoom';
import { BOARD_COLS, BOARD_ROWS } from '../core';

export interface Match3LayoutInput {
  viewportWidth: number;
  viewportHeight: number;
}

export interface Match3Layout {
  controlsPlacement: 'side' | 'bottom';
  pad: number;
  cellSize: number;
  cellGap: number;
  boardWidth: number;
  boardHeight: number;
  needsVerticalScroll: boolean;
}

export const MIN_MATCH3_CELL_SIZE = 38;
export const MAX_MATCH3_CELL_SIZE = 104;

const CELL_GAP = 6;
/** 竖屏底下只有一行数 */
const BOTTOM_CONTROLS = 74;

export function computeMatch3Layout({ viewportWidth, viewportHeight }: Match3LayoutInput): Match3Layout {
  const { controlsPlacement, pad, width, height } = boardRoom(viewportWidth, viewportHeight, BOTTOM_CONTROLS);
  const fit = Math.floor(Math.min((width - CELL_GAP * (BOARD_COLS - 1)) / BOARD_COLS, (height - CELL_GAP * (BOARD_ROWS - 1)) / BOARD_ROWS));
  const cellSize = Math.max(MIN_MATCH3_CELL_SIZE, Math.min(MAX_MATCH3_CELL_SIZE, fit));
  const boardHeight = cellSize * BOARD_ROWS + CELL_GAP * (BOARD_ROWS - 1);
  return {
    controlsPlacement,
    pad,
    cellSize,
    cellGap: CELL_GAP,
    boardWidth: cellSize * BOARD_COLS + CELL_GAP * (BOARD_COLS - 1),
    boardHeight,
    needsVerticalScroll: boardHeight > height,
  };
}
