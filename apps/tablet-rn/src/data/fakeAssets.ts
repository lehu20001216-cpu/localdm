import type { ImageSource } from 'expo-image';
import type { ImageSourceDesc } from './appState';

export type ExpoImageSource = ImageSource | number;

// 仅引用合成占位图（apps/tablet-rn/assets/fake/），不含任何真实剧本正文或图片。
const FAKE_ASSETS: Record<string, ExpoImageSource> = {
  role_1: require('../../assets/fake/role_1.jpg'),
  role_2: require('../../assets/fake/role_2.jpg'),
  role_3: require('../../assets/fake/role_3.jpg'),
  role_4: require('../../assets/fake/role_4.jpg'),
  role_5: require('../../assets/fake/role_5.jpg'),
  role_6: require('../../assets/fake/role_6.jpg'),
  role_7: require('../../assets/fake/role_7.jpg'),
  role_8: require('../../assets/fake/role_8.jpg'),
  role_9: require('../../assets/fake/role_9.jpg'),
  role_10: require('../../assets/fake/role_10.jpg'),
  role_11: require('../../assets/fake/role_11.jpg'),
  role_12: require('../../assets/fake/role_12.jpg'),
  handbook_1: require('../../assets/fake/handbook_1.jpg'),
  handbook_2: require('../../assets/fake/handbook_2.jpg'),
  handbook_3: require('../../assets/fake/handbook_3.jpg'),
  handbook_4: require('../../assets/fake/handbook_4.jpg'),
  'card-1_front': require('../../assets/fake/card-1_front.jpg'),
  'card-1_back': require('../../assets/fake/card-1_back.jpg'),
  'card-2_front': require('../../assets/fake/card-2_front.jpg'),
  'card-3_front': require('../../assets/fake/card-3_front.jpg'),
  'card-3_back': require('../../assets/fake/card-3_back.jpg'),
  'card-4_front': require('../../assets/fake/card-4_front.jpg'),
  'card-5_front': require('../../assets/fake/card-5_front.jpg'),
  'card-5_back': require('../../assets/fake/card-5_back.jpg'),
  'card-6_front': require('../../assets/fake/card-6_front.jpg'),
};

export function resolveFakeAsset(key: string): ExpoImageSource | null {
  if (FAKE_ASSETS[key]) return FAKE_ASSETS[key]!;
  // 超出 12 页/4 页时循环映射合成占位图，避免空图
  const roleMatch = /^role_(\d+)$/.exec(key);
  if (roleMatch) {
    const idx = ((Number.parseInt(roleMatch[1]!, 10) - 1) % 12) + 1;
    return FAKE_ASSETS[`role_${idx}`] ?? FAKE_ASSETS.role_1!;
  }
  const hbMatch = /^(?:handbook|truth)_(\d+)$/.exec(key);
  if (hbMatch) {
    const idx = ((Number.parseInt(hbMatch[1]!, 10) - 1) % 4) + 1;
    return FAKE_ASSETS[`handbook_${idx}`] ?? FAKE_ASSETS.handbook_1!;
  }
  return null;
}

export function resolveImageSource(desc: ImageSourceDesc): ExpoImageSource | null {
  if (desc.kind === 'unavailable') return null;
  if (desc.kind === 'uri' && desc.uri) {
    return desc.headers ? { uri: desc.uri, headers: desc.headers } : { uri: desc.uri };
  }
  if (desc.kind === 'fake' && desc.fakeKey) {
    return resolveFakeAsset(desc.fakeKey);
  }
  return null;
}
