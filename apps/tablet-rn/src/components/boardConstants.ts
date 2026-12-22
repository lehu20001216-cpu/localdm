/** 两块黑板共用的画布参数，和 iOS 原生画布保持一致。 */
export const BOARD_MIN_ZOOM = 0.2;
export const BOARD_MAX_ZOOM = 3.0;
export const BOARD_DOT_SPACING = 32;
export const BOARD_MIN_TEXT_WIDTH = 72;
export const BOARD_MIN_TEXT_HEIGHT = 40;
/** 画布边长。没写过东西时停在正中，四面都有地方 */
export const BOARD_SIZE = 12000;
/** 没说放哪的东西从这里开始排 */
export const BOARD_HOME = { x: 5600, y: 5700 };

interface Rect { x: number; y: number; width: number; height: number }

/** 挨着最后贴的那件往右排，一行满了另起一行。 */
export function nextBoardSpot(placed: readonly Rect[], width: number): { x: number; y: number } {
  const last = placed.at(-1);
  if (!last) return { ...BOARD_HOME };
  const left = Math.min(...placed.map(r => r.x));
  const x = last.x + last.width + 28;
  return x + width - left <= 1100 ? { x, y: last.y } : { x: left, y: Math.max(...placed.map(r => r.y + r.height)) + 28 };
}

export function clampBoardZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(BOARD_MIN_ZOOM, Math.min(BOARD_MAX_ZOOM, Number(zoom.toFixed(3))));
}
