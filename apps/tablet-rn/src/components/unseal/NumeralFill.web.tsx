import type { SharedValue } from 'react-native-reanimated';
import type { ExpoImageSource } from '../../data/fakeAssets';
import type { NightMode } from '../../data/models';

export function NumeralFill(_props: {
  page: number;
  width: number;
  height: number;
  source: ExpoImageSource | null;
  progress: SharedValue<number>;
  reveal: SharedValue<number>;
  nightMode?: NightMode;
  paperTone?: 'orig' | 'eye' | 'dark';
}) {
  return null;
}
