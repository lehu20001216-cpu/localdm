export interface SudokuLayoutInput {
  viewportWidth: number;
  viewportHeight: number;
}

export interface SudokuLayout {
  controlsPlacement: 'side' | 'bottom';
  cellSize: number;
  boardSize: number;
}

export const SUDOKU_BOARD_MARGIN = 16;
export const MIN_SUDOKU_CELL_SIZE = 34;
export const MAX_SUDOKU_CELL_SIZE = 62;

const HEADER_RESERVED_HEIGHT = 76;
const SIDE_CONTROLS_WIDTH = 310;
const BOTTOM_CONTROLS_HEIGHT = 270;

export function computeSudokuLayout(input: SudokuLayoutInput): SudokuLayout {
  const safeW = Number.isFinite(input.viewportWidth) && input.viewportWidth > 0 ? input.viewportWidth : 1024;
  const safeH = Number.isFinite(input.viewportHeight) && input.viewportHeight > 0 ? input.viewportHeight : 768;

  const isLandscape = safeW >= safeH;
  const controlsPlacement: 'side' | 'bottom' = isLandscape && safeW >= 820 ? 'side' : 'bottom';

  const availW = Math.max(
    240,
    safeW - SUDOKU_BOARD_MARGIN * 2 - (controlsPlacement === 'side' ? SIDE_CONTROLS_WIDTH : 0) - 24,
  );
  const availH = Math.max(
    240,
    safeH - HEADER_RESERVED_HEIGHT - SUDOKU_BOARD_MARGIN * 2 - (controlsPlacement === 'bottom' ? BOTTOM_CONTROLS_HEIGHT : 0) - 24,
  );

  const rawCell = Math.floor(Math.min(availW, availH) / 9);
  const cellSize = Math.max(MIN_SUDOKU_CELL_SIZE, Math.min(MAX_SUDOKU_CELL_SIZE, rawCell));
  const boardSize = cellSize * 9;

  return {
    controlsPlacement,
    cellSize,
    boardSize,
  };
}
