export interface PageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FullscreenTransformInput {
  touchX: number;
  touchY: number;
  rootWidth: number;
  rootHeight: number;
  stageWidth: number;
  stageHeight: number;
  scale: number;
  tx: number;
  ty: number;
  pageAspect: number;
  clamp?: boolean;
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

export const DEFAULT_PAGE_ASPECT = 400 / 560;

/**
 * 计算图片在给定容器内按 contain（等比完整居中）实际占用的绘制矩形。
 */
export function computeContainedPageRect(
  containerWidth: number,
  containerHeight: number,
  pageAspect: number = DEFAULT_PAGE_ASPECT,
): PageRect {
  const safeW = Math.max(1, containerWidth);
  const safeH = Math.max(1, containerHeight);
  const aspect = pageAspect > 0 && Number.isFinite(pageAspect) ? pageAspect : DEFAULT_PAGE_ASPECT;

  let width: number;
  let height: number;
  if (safeW / safeH > aspect) {
    height = safeH;
    width = height * aspect;
  } else {
    width = safeW;
    height = width / aspect;
  }

  return {
    x: (safeW - width) / 2,
    y: (safeH - height) / 2,
    width,
    height,
  };
}

/**
 * 计算图片在给定容器内按 cover（等比铺满居中）时的完整虚拟绘制矩形。
 */
export function computeCoveredPageRect(
  containerWidth: number,
  containerHeight: number,
  pageAspect: number = DEFAULT_PAGE_ASPECT,
): PageRect {
  const safeW = Math.max(1, containerWidth);
  const safeH = Math.max(1, containerHeight);
  const aspect = pageAspect > 0 && Number.isFinite(pageAspect) ? pageAspect : DEFAULT_PAGE_ASPECT;

  let width: number;
  let height: number;
  if (safeW / safeH > aspect) {
    width = safeW;
    height = width / aspect;
  } else {
    height = safeH;
    width = height * aspect;
  }

  return {
    x: (safeW - width) / 2,
    y: (safeH - height) / 2,
    width,
    height,
  };
}

/**
 * 全屏缩放+平移手写逆变换：
 * 将未变换全屏根容器上的屏幕触点 (touchX, touchY) 精确逆映射为纸面归一化坐标 [0, 1] x [0, 1]。
 * 对应变换链：以舞台中心为原点缩放 scale，再平移 (tx, ty)，内部图片按 contain 居中。
 */
export function screenPointToNormalizedPagePoint(input: FullscreenTransformInput): NormalizedPoint {
  const {
    touchX,
    touchY,
    rootWidth,
    rootHeight,
    stageWidth,
    stageHeight,
    scale,
    tx,
    ty,
    pageAspect,
    clamp = true,
  } = input;

  const safeScale = scale > 0.01 && Number.isFinite(scale) ? scale : 1;
  const stageLeft = (rootWidth - stageWidth) / 2;
  const stageTop = (rootHeight - stageHeight) / 2;

  const stageCenterX = stageWidth / 2;
  const stageCenterY = stageHeight / 2;

  // 先减去舞台偏移，再逆向扣除平移与以舞台中心为原点的缩放
  const touchInStageX = touchX - stageLeft;
  const touchInStageY = touchY - stageTop;

  const localStageX = stageCenterX + (touchInStageX - stageCenterX - tx) / safeScale;
  const localStageY = stageCenterY + (touchInStageY - stageCenterY - ty) / safeScale;

  const pageRect = computeContainedPageRect(stageWidth, stageHeight, pageAspect);
  const rawX = (localStageX - pageRect.x) / Math.max(1, pageRect.width);
  const rawY = (localStageY - pageRect.y) / Math.max(1, pageRect.height);

  if (!clamp) {
    return { x: rawX, y: rawY };
  }
  return {
    x: Math.min(1, Math.max(0, rawX)),
    y: Math.min(1, Math.max(0, rawY)),
  };
}

/**
 * 正向映射：将纸面归一化坐标 [0, 1] x [0, 1] 渲染回全屏根容器屏幕坐标（用于校验往返精度）。
 */
export function normalizedPagePointToScreenPoint(
  pt: NormalizedPoint,
  params: Omit<FullscreenTransformInput, 'touchX' | 'touchY' | 'clamp'>,
): { x: number; y: number } {
  const {
    rootWidth,
    rootHeight,
    stageWidth,
    stageHeight,
    scale,
    tx,
    ty,
    pageAspect,
  } = params;

  const pageRect = computeContainedPageRect(stageWidth, stageHeight, pageAspect);
  const localStageX = pageRect.x + pt.x * pageRect.width;
  const localStageY = pageRect.y + pt.y * pageRect.height;

  const stageLeft = (rootWidth - stageWidth) / 2;
  const stageTop = (rootHeight - stageHeight) / 2;
  const stageCenterX = stageWidth / 2;
  const stageCenterY = stageHeight / 2;

  return {
    x: stageLeft + stageCenterX + (localStageX - stageCenterX) * scale + tx,
    y: stageTop + stageCenterY + (localStageY - stageCenterY) * scale + ty,
  };
}
