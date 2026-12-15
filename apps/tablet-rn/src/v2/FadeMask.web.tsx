import React from 'react';
import { View, type ViewStyle } from 'react-native';
import type { FadeMaskProps } from './fadeTypes';
import { fade } from './theme';

export function FadeMask({ style, fades, children, pointerEvents }: FadeMaskProps) {
  const mask = fades.map(({ axis, stops }) =>
    `linear-gradient(${axis === 'x' ? '90deg' : '180deg'},${stops.map(([p, a]) => `${fade(a)} ${p * 100}%`).join(',')})`).join(',');
  return (
    <View pointerEvents={pointerEvents}
      style={[style, { maskImage: mask, maskComposite: 'intersect' } as unknown as ViewStyle]}>
      {children}
    </View>
  );
}
