/** 横屏右边那一列的宽，和它跟棋盘的距离 */
export const SIDE_WIDTH = 302;
export const SIDE_GAP = 58;
/** 竖屏顶上标题和提示两行的高 */
const BAR_HEIGHT = 102;

export interface BoardRoom {
  controlsPlacement: 'side' | 'bottom';
  /** 四周留白 */
  pad: number;
  width: number;
  height: number;
}

/** 留白、标题、按键占掉以后，棋盘还剩多大一块。 */
export function boardRoom(viewportWidth: number, viewportHeight: number, bottomControls: number): BoardRoom {
  const w = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1024;
  const h = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 768;
  const side = w >= h && w >= 820 && h >= 560;
  const pad = w < 600 ? 14 : w < 1100 ? 38 : 66;
  return side
    ? { controlsPlacement: 'side', pad, width: w - pad * 2 - SIDE_WIDTH - SIDE_GAP, height: h - pad * 2 }
    : { controlsPlacement: 'bottom', pad, width: w - pad * 2, height: Math.max(200, h - BAR_HEIGHT - bottomControls) };
}
