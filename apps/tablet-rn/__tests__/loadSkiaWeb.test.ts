import fs from 'node:fs';
import path from 'node:path';
import {
  getCachedSkiaStrokeLayerForWeb,
  loadSkiaStrokeLayerForWeb,
} from '../src/components/loadSkiaWeb';

describe('loadSkiaWeb platform split (Android release bundling guard)', () => {
  test('native loadSkiaWeb returns null without loading CanvasKit Web', async () => {
    expect(getCachedSkiaStrokeLayerForWeb()).toBeNull();
    await expect(loadSkiaStrokeLayerForWeb()).resolves.toBeNull();
  });

  test('SkiaBoardCanvas never directly imports @shopify/react-native-skia/lib/module/web', () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, '../src/components/SkiaBoardCanvas.tsx'),
      'utf8',
    );
    expect(src).not.toContain('@shopify/react-native-skia/lib/module/web');
    expect(src).toContain("from './loadSkiaWeb'");
  });
});
