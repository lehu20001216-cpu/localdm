import { BOARD_COLS, BOARD_ROWS } from '../core';

export interface Match3LayoutInput {
  viewportWidth: number;
  viewportHeight: number;
}

export interface Match3Layout {
  controlsPlacement: 'side' | 'bottom';
  cellSize: number;
  cellGap: number;
  boardWidth: number;
  boardHeight: number;
  needsVerticalScroll: boolean;
}

export const MATCH3_BOARD_MARGIN = 16;
export const MIN_MATCH3_CELL_SIZE = 38;
export const MAX_MATCH3_CELL_SIZE = 68;

const HEADER_RESERVED_HEIGHT = 76;
const SIDE_CONTROLS_WIDTH = 276;
const BOTTOM_CONTROLS_HEIGHT = 176;
const BOARD_FRAME_EXTRA_HEIGHT = 16;

export function computeMatch3Layout(input: Match3LayoutInput): Match3Layout {
  const safeW = Number.isFinite(input.viewportWidth) && input.viewportWidth > 0 ? input.viewportWidth : 1024;
  const safeH = Number.isFinite(input.viewportHeight) && input.viewportHeight > 0 ? input.viewportHeight : 768;

  const isLandscape = safeW >= safeH;
  const controlsPlacement: 'side' | 'bottom' = isLandscape && safeW >= 800 ? 'side' : 'bottom';
  const cellGap = 4;

  const availW = Math.max(
    240,
    safeW - MATCH3_BOARD_MARGIN * 2 - (controlsPlacement === 'side' ? SIDE_CONTROLS_WIDTH : 0) - 28,
  );
  const availableBoardAreaHeight =
    safeH - HEADER_RESERVED_HEIGHT - (controlsPlacement === 'bottom' ? BOTTOM_CONTROLS_HEIGHT : 0);
  const availH = Math.max(
    240,
    availableBoardAreaHeight - MATCH3_BOARD_MARGIN * 2 - 28,
  );

  const rawW = Math.floor((availW - cellGap * (BOARD_COLS - 1)) / BOARD_COLS);
  const rawH = Math.floor((availH - cellGap * (BOARD_ROWS - 1)) / BOARD_ROWS);
  const cellSize = Math.max(MIN_MATCH3_CELL_SIZE, Math.min(MAX_MATCH3_CELL_SIZE, Math.min(rawW, rawH)));
  const boardWidth = cellSize * BOARD_COLS + cellGap * (BOARD_COLS - 1);
  const boardHeight = cellSize * BOARD_ROWS + cellGap * (BOARD_ROWS - 1);
  const totalBoardContentHeight = boardHeight + BOARD_FRAME_EXTRA_HEIGHT + MATCH3_BOARD_MARGIN * 2;
  const needsVerticalScroll = totalBoardContentHeight > availableBoardAreaHeight;

  return {
    controlsPlacement,
    cellSize,
    cellGap,
    boardWidth,
    boardHeight,
    needsVerticalScroll,
  };
}
