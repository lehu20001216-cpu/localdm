import type React from 'react';
import type { SkiaStrokeLayerProps } from './SkiaStrokeLayer';

export type StrokeLayerComponent = React.ComponentType<SkiaStrokeLayerProps>;

/** 原生 Android/iOS 下 Skia 由原生库同步初始化，不加载 CanvasKit Web 模块。 */
export function getCachedSkiaStrokeLayerForWeb(): StrokeLayerComponent | null {
  return null;
}

export function loadSkiaStrokeLayerForWeb(): Promise<StrokeLayerComponent | null> {
  return Promise.resolve(null);
}
