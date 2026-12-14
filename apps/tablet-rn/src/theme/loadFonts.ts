import * as Font from 'expo-font';

/* eslint-disable @typescript-eslint/no-require-imports */
const LOCAL_FONT_FAMILIES: Font.FontFamilyDefinition[] = [
  {
    fontFamily: 'Noto Sans SC',
    fontDefinitions: [
      { path: require('../../assets/fonts/NotoSansSC-300.ttf'), weight: 300 },
      { path: require('../../assets/fonts/NotoSansSC-400.ttf'), weight: 400 },
      { path: require('../../assets/fonts/NotoSansSC-500.ttf'), weight: 500 },
      { path: require('../../assets/fonts/NotoSansSC-600.ttf'), weight: 600 },
      { path: require('../../assets/fonts/NotoSansSC-700.ttf'), weight: 700 },
    ],
  },
  {
    fontFamily: 'Noto Serif SC',
    fontDefinitions: [
      { path: require('../../assets/fonts/NotoSerifSC-200.ttf'), weight: 200 },
      { path: require('../../assets/fonts/NotoSerifSC-300.ttf'), weight: 300 },
      { path: require('../../assets/fonts/NotoSerifSC-400.ttf'), weight: 400 },
      { path: require('../../assets/fonts/NotoSerifSC-500.ttf'), weight: 500 },
      { path: require('../../assets/fonts/NotoSerifSC-600.ttf'), weight: 600 },
      { path: require('../../assets/fonts/NotoSerifSC-700.ttf'), weight: 700 },
    ],
  },
  {
    fontFamily: 'ZCOOL XiaoWei',
    fontDefinitions: [
      { path: require('../../assets/fonts/ZCOOLXiaoWei-Regular.ttf'), weight: 400 },
    ],
  },
];
/* eslint-enable @typescript-eslint/no-require-imports */

let fontLoadPromise: Promise<void> | null = null;

/**
 * 从本地 assets/fonts 离线加载三套字体（Web 与 iOS/Android 共用同一套 TTF）。
 */
export function ensureLocalFonts(): Promise<void> {
  if (!fontLoadPromise) {
    fontLoadPromise = Font.loadAsync(LOCAL_FONT_FAMILIES).catch(() => {
      // Jest/受限环境下 ExpoFontLoader.loadFontFamilyAsync 可能未 mock，静默降级以保证测试与启动不被阻塞。
    });
  }
  return fontLoadPromise;
}
