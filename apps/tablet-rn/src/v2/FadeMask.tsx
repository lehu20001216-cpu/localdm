import RawMaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';
import type { FadeMaskProps } from './fadeTypes';
import { fade } from './theme';

// 这个库的类型声明还没跟上 React 19，只借它的属性
const MaskedView = RawMaskedView as unknown as React.ComponentType<ViewProps & { maskElement: React.ReactElement }>;

/** 边缘渐隐（iPad / 安卓）。网页预览走 FadeMask.web.tsx 的 CSS mask。 */
export function FadeMask({ style, fades, children, pointerEvents }: FadeMaskProps) {
  const [outer, ...rest] = fades;
  if (!outer) return <View pointerEvents={pointerEvents} style={style}>{children}</View>;
  return (
    <MaskedView
      pointerEvents={pointerEvents}
      style={style}
      maskElement={
        <LinearGradient
          style={StyleSheet.absoluteFill}
          start={{ x: 0, y: 0 }}
          end={outer.axis === 'x' ? { x: 1, y: 0 } : { x: 0, y: 1 }}
          colors={outer.stops.map(([, a]) => fade(a)) as [string, string, ...string[]]}
          locations={outer.stops.map(([p]) => p) as [number, number, ...number[]]}
        />
      }
    >
      {rest.length ? <FadeMask style={StyleSheet.absoluteFill} fades={rest}>{children}</FadeMask> : children}
    </MaskedView>
  );
}
