/**
 * 共享黑板与个人黑板统一画布参数：
 * - 缩放范围与 iOS 原生 PencilKit（0.5 - 3.0）保持一致
 * - 点阵间距按世界坐标 28pt，随平移/缩放同步移动
 */
export const BOARD_MIN_ZOOM = 0.5;
export const BOARD_MAX_ZOOM = 3.0;
export const BOARD_DOT_SPACING = 28;
export const BOARD_MIN_TEXT_WIDTH = 72;
export const BOARD_MIN_TEXT_HEIGHT = 40;
export const BOARD_AUTO_TEXT_MAX_WIDTH = 640;

export function clampBoardZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(BOARD_MIN_ZOOM, Math.min(BOARD_MAX_ZOOM, Number(zoom.toFixed(3))));
}
