import { getDisplayDimensions } from '../core/minesweeperCore';

export const MIN_MINESWEEPER_CELL_SIZE = 40;
export const MAX_MINESWEEPER_CELL_SIZE = 54;
export const MINESWEEPER_CELL_GAP = 3;
export const MINESWEEPER_BOARD_MARGIN = 16;

export interface MinesweeperLayoutInput {
  viewportWidth: number;
  viewportHeight: number;
  rows: number;
  cols: number;
}

export interface MinesweeperLayout {
  isPortrait: boolean;
  controlsPlacement: 'side' | 'bottom';
  displayRows: number;
  displayCols: number;
  transposed: boolean;
  cellSize: number;
  cellGap: number;
  boardWidth: number;
  boardHeight: number;
  needsHorizontalScroll: boolean;
  needsVerticalScroll: boolean;
}

/**
 * 纯函数计算扫雷横竖屏布局与单格尺寸：
 * - 严格保证 cellSize >= 40pt（MIN_MINESWEEPER_CELL_SIZE）；
 * - 横屏控制区放侧边，竖屏放底部；
 * - 困难档（16×12）竖屏自动转置为 12 列 × 16 行；
 * - 空间不足时保持 >= 40pt 并允许盘面平稳滚动。
 */
export function computeMinesweeperLayout({
  viewportWidth,
  viewportHeight,
  rows,
  cols,
}: MinesweeperLayoutInput): MinesweeperLayout {
  const safeW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024;
  const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 768;

  const isPortrait = safeH > safeW;
  const controlsPlacement: 'side' | 'bottom' = isPortrait ? 'bottom' : 'side';
  const { displayRows, displayCols, transposed } = getDisplayDimensions(rows, cols, isPortrait);

  // 预留宿主顶部返回条 + 游戏头部 + 控制区 + 盘面四周 >= 16pt 安全边距
  const headerChromeH = 128;
  const sideControlsW = 240;
  const bottomControlsH = 168;
  const marginTwice = MINESWEEPER_BOARD_MARGIN * 2 + 16;

  const availW = Math.max(
    MIN_MINESWEEPER_CELL_SIZE,
    safeW - (controlsPlacement === 'side' ? sideControlsW : 0) - marginTwice,
  );
  const availH = Math.max(
    MIN_MINESWEEPER_CELL_SIZE,
    safeH - headerChromeH - (controlsPlacement === 'bottom' ? bottomControlsH : 0) - marginTwice,
  );

  const fitW = Math.floor(
    (availW - (displayCols - 1) * MINESWEEPER_CELL_GAP) / Math.max(1, displayCols),
  );
  const fitH = Math.floor(
    (availH - (displayRows - 1) * MINESWEEPER_CELL_GAP) / Math.max(1, displayRows),
  );

  const cellSize = Math.max(
    MIN_MINESWEEPER_CELL_SIZE,
    Math.min(MAX_MINESWEEPER_CELL_SIZE, Math.min(fitW, fitH)),
  );

  const boardWidth = displayCols * cellSize + (displayCols - 1) * MINESWEEPER_CELL_GAP;
  const boardHeight = displayRows * cellSize + (displayRows - 1) * MINESWEEPER_CELL_GAP;

  return {
    isPortrait,
    controlsPlacement,
    displayRows,
    displayCols,
    transposed,
    cellSize,
    cellGap: MINESWEEPER_CELL_GAP,
    boardWidth,
    boardHeight,
    needsHorizontalScroll: boardWidth > availW,
    needsVerticalScroll: boardHeight > availH,
  };
}
