import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { BOARD_DOT_SPACING } from './boardConstants';

const DOT = 'rgba(236,238,230,.13)';

/** 黑板的点阵底，跟着平移和缩放走，往哪边拖都没有边。 */
export const BoardDotGrid = React.memo(function BoardDotGrid({ x, y, k }: { x: number; y: number; k: number }) {
  // 缩得很小时隔几个画一个，免得糊成一片
  const step = BOARD_DOT_SPACING * k * (k < 0.4 ? 4 : k < 0.75 ? 2 : 1);
  const r = Math.max(0.9, Math.min(2.2, 1.2 * k));
  const at = (v: number) => ((v % step) + step) % step;
  if (Platform.OS === 'web') return (
    <View testID="shared-board-dot-grid" pointerEvents="none" style={[StyleSheet.absoluteFill, {
      backgroundImage: `radial-gradient(circle, ${DOT} ${r}px, transparent ${r + 0.3}px)`,
      backgroundSize: `${step}px ${step}px`, backgroundPosition: `${at(x)}px ${at(y)}px`,
    } as object]} />
  );
  return (
    <View testID="shared-board-dot-grid" pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="board-dots" x={at(x)} y={at(y)} width={step} height={step} patternUnits="userSpaceOnUse">
            <Circle cx={step / 2} cy={step / 2} r={r} fill={DOT} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#board-dots)" />
      </Svg>
    </View>
  );
});
