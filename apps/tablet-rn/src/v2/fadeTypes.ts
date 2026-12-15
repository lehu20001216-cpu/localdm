import type { ReactNode } from 'react';
import type { StyleProp, ViewProps, ViewStyle } from 'react-native';

export interface FadeStops {
  axis: 'x' | 'y';
  /** [位置 0–1, 不透明度 0–1]，按位置从小到大 */
  stops: readonly (readonly [number, number])[];
}
export interface FadeMaskProps {
  style?: StyleProp<ViewStyle>;
  /** 给多组时取交集，对应设计稿的 mask-composite: intersect */
  fades: readonly FadeStops[];
  pointerEvents?: ViewProps['pointerEvents'];
  children?: ReactNode;
}
