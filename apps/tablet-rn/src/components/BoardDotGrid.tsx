import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { useV2 } from '../v2/theme';
import { BOARD_DOT_SPACING } from './boardConstants';

export interface BoardDotGridProps {
  /** 画布世界坐标原点在视口中的 X 偏移（像素）。 */
  offsetX?: number;
  /** 画布世界坐标原点在视口中的 Y 偏移（像素）。 */
  offsetY?: number;
  /** 当前缩放比例。 */
  zoomScale?: number;
  /** 若提供宽高，则作为固定世界坐标图层渲染（随父级 transform 移动/缩放）。 */
  width?: number;
  height?: number;
  testID?: string;
}

/**
 * 淡淡的点阵参考背景：
 * - 当传 offsetX/offsetY/zoomScale 时，点阵在无限视口内按取模周期平铺，四向无限拖动都不会出现边界
 * - 当传 width/height 时，点阵铺满世界容器并随容器 transform 一起平移/缩放
 */
export const BoardDotGrid = React.memo(function BoardDotGrid({
  offsetX = 0,
  offsetY = 0,
  zoomScale = 1,
  width,
  height,
  testID,
}: BoardDotGridProps) {
  const { dark } = useV2();
  const safeZoom = Number.isFinite(zoomScale) && zoomScale > 0 ? zoomScale : 1;
  const dotColor = dark ? 'rgba(244, 236, 225, 0.14)' : 'rgba(36, 24, 21, 0.16)';
  const sized = width !== undefined && height !== undefined;

  if (Platform.OS === 'web') {
    const step = Math.max(8, BOARD_DOT_SPACING * safeZoom);
    const radius = Math.max(0.85, Math.min(2.4, 1.25 * safeZoom));
    const modX = ((offsetX % step) + step) % step;
    const modY = ((offsetY % step) + step) % step;
    return (
      <View
        testID={testID}
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          sized ? { width, height, right: undefined, bottom: undefined } : null,
          {
            backgroundImage: `radial-gradient(circle, ${dotColor} ${radius.toFixed(2)}px, transparent ${(radius + 0.35).toFixed(2)}px)`,
            backgroundSize: `${step.toFixed(2)}px ${step.toFixed(2)}px`,
            backgroundPosition: `${modX.toFixed(2)}px ${modY.toFixed(2)}px`,
          } as unknown as object,
        ]}
      />
    );
  }

  const patternId = sized ? 'board-dot-world' : 'board-dot-viewport';
  const step = sized ? BOARD_DOT_SPACING : Math.max(8, BOARD_DOT_SPACING * safeZoom);
  const radius = sized ? 1.25 : Math.max(0.85, Math.min(2.4, 1.25 * safeZoom));
  const patX = sized ? 0 : ((offsetX % step) + step) % step;
  const patY = sized ? 0 : ((offsetY % step) + step) % step;

  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        sized ? { width, height, right: undefined, bottom: undefined } : null,
      ]}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern
            id={patternId}
            x={patX}
            y={patY}
            width={step}
            height={step}
            patternUnits="userSpaceOnUse"
          >
            <Circle cx={step / 2} cy={step / 2} r={radius} fill={dotColor} />
          </Pattern>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${patternId})`} />
      </Svg>
    </View>
  );
});
