import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import { MODAL_ORIENTATIONS } from '../src/utils/modalOrientations';

test('iPad 与 Android 构建和原生弹窗共用可旋转的方向配置', () => {
  const { expo } = JSON.parse(readFileSync(join(__dirname, '..', 'app.json'), 'utf8'));
  expect(expo.orientation).toBe('default');
  expect(expo.ios.supportsTablet).toBe(true);
  expect(expo.ios.requireFullScreen).toBe(false);
  expect(MODAL_ORIENTATIONS).toEqual(['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']);
  // Exercise the installed Expo plugins instead of pretending an app.json key reaches the binary.
  const { AndroidConfig, IOSConfig } = require('@expo/config-plugins');
  const orientations = IOSConfig.Orientation.setOrientation(expo, {}).UISupportedInterfaceOrientations;
  expect(orientations).toEqual([
    'UIInterfaceOrientationPortrait', 'UIInterfaceOrientationPortraitUpsideDown',
    'UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight',
  ]);
  const main = { $: { 'android:name': '.MainActivity' } };
  AndroidConfig.Orientation.setAndroidOrientation(expo, { manifest: { application: [{ activity: [main] }] } });
  expect(main.$).toHaveProperty('android:screenOrientation', 'unspecified');
});

test('所有页面按窗口宽高判断方向，不按平板尺寸判断', () => {
  const root = join(__dirname, '..', 'src');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
  const thresholds = files.filter((f) => /const isPortrait\s*=\s*[^;]*[<>]=?\s*\d+/.test(readFileSync(join(root, f), 'utf8')));
  expect(thresholds).toEqual([]);
});

test('每个 Modal 都声明与原生包一致的方向集合', () => {
  const root = join(__dirname, '..', 'src');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx'));
  const tags = files.flatMap((f) =>
    (readFileSync(join(root, f), 'utf8').match(/<Modal(?=[ >]|$)[^]{0,60}/gm) ?? []).map((tag) => ({ f, tag })),
  );
  expect(tags.length).toBeGreaterThan(0);
  expect(tags.filter(({ tag }) => !tag.startsWith('<Modal supportedOrientations={MODAL_ORIENTATIONS}'))).toEqual([]);
});
