import type React from 'react';
import type { SkiaStrokeLayerProps } from './SkiaStrokeLayer';

export type StrokeLayerComponent = React.ComponentType<SkiaStrokeLayerProps>;

let webSkiaLoadPromise: Promise<StrokeLayerComponent | null> | null = null;
let cachedStrokeLayer: StrokeLayerComponent | null = null;

export function getCachedSkiaStrokeLayerForWeb(): StrokeLayerComponent | null {
  return cachedStrokeLayer;
}

export function loadSkiaStrokeLayerForWeb(): Promise<StrokeLayerComponent | null> {
  if (cachedStrokeLayer) return Promise.resolve(cachedStrokeLayer);
  if (webSkiaLoadPromise) return webSkiaLoadPromise;
  webSkiaLoadPromise = (async () => {
    try {
      const skiaWeb = await import('@shopify/react-native-skia/lib/module/web');
      await skiaWeb.LoadSkiaWeb({
        locateFile: (file: string) => `/${file}`,
      });
      const mod = await import('./SkiaStrokeLayer');
      cachedStrokeLayer = mod.SkiaStrokeLayer;
      return cachedStrokeLayer;
    } catch {
      return null;
    }
  })();
  return webSkiaLoadPromise;
}
