import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const nativeViewer = readFileSync(resolve(here, '../modules/localdm-image-viewer/ios/LocalDmImageViewerModule.swift'), 'utf8')

test('iOS viewer single tap resets zoom like the React Native fallback', () => {
  const singleTap = nativeViewer.match(/@objc private func handleSingleTap\(\) \{([\s\S]*?)\n  \}/)?.[1] ?? ''

  expect(singleTap).toContain('if scrollView.zoomScale > 1.02')
  expect(singleTap).toContain('scrollView.setZoomScale(1.0, animated: true)')
  expect(singleTap).toContain('onDismiss()')
});

test('iOS viewer retains decoded images in a pixel-cost-bounded NSCache', () => {
  expect(nativeViewer).toContain('NSCache<NSString, UIImage>')
  expect(nativeViewer).toContain('totalCostLimit = maxCachedPixels')
  expect(nativeViewer).toContain('decodedImageCache.object(forKey: key)')
  expect(nativeViewer).toContain('decodedImageCache.setObject(img, forKey: key, cost: Self.pixelCost(of: img))')
});
