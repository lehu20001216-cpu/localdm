import React from 'react';
import Svg, { Circle, Path, Polygon, Rect } from 'react-native-svg';
import type { MinigamePalette } from '../../../shared/palette';
import type { PieceType } from '../core';

export const PIECE_SHAPE_LABELS: Readonly<Record<PieceType, string>> = {
  0: '红宝石星徽',
  1: '钴蓝菱盾徽',
  2: '翡翠圆环徽',
  3: '琥珀三角冠',
  4: '绛紫六角晶',
  5: '青铜方十字',
};

export interface Match3PieceSvgProps {
  piece: PieceType;
  size: number;
  palette: MinigamePalette;
}

/**
 * 6 种外形与颜色均不相同的复古徽章棋子（色觉障碍友好，纯 react-native-svg 自绘）。
 */
export const Match3PieceSvg = React.memo(function Match3PieceSvg({
  piece,
  size,
  palette,
}: Match3PieceSvgProps) {
  const colors = palette.match3Pieces[piece];
  const iconSize = Math.max(20, Math.round(size * 0.76));

  return (
    <Svg width={iconSize} height={iconSize} viewBox="0 0 40 40">
      {piece === 0 ? (
        <>
          {/* 八角星徽章 */}
          <Polygon
            points="20,3 25,13 36,14 28,22 30,34 20,28 10,34 12,22 4,14 15,13"
            fill={colors.fill}
            stroke={colors.stroke}
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
          <Circle cx={20} cy={20} r={4.5} fill={colors.detail} />
        </>
      ) : null}

      {piece === 1 ? (
        <>
          {/* 菱形盾徽 */}
          <Polygon
            points="20,3 35,20 20,37 5,20"
            fill={colors.fill}
            stroke={colors.stroke}
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
          <Polygon points="20,11 27,20 20,29 13,20" fill={colors.detail} />
        </>
      ) : null}

      {piece === 2 ? (
        <>
          {/* 圆形罗盘环徽 */}
          <Circle
            cx={20}
            cy={20}
            r={15}
            fill={colors.fill}
            stroke={colors.stroke}
            strokeWidth={2.4}
          />
          <Circle
            cx={20}
            cy={20}
            r={7.5}
            fill="none"
            stroke={colors.detail}
            strokeWidth={2.8}
          />
          <Circle cx={20} cy={20} r={2.8} fill={colors.detail} />
        </>
      ) : null}

      {piece === 3 ? (
        <>
          {/* 三角王冠徽 */}
          <Polygon
            points="20,4 36,34 4,34"
            fill={colors.fill}
            stroke={colors.stroke}
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
          <Polygon points="20,15 26,28 14,28" fill={colors.detail} />
        </>
      ) : null}

      {piece === 4 ? (
        <>
          {/* 六边形晶徽 */}
          <Polygon
            points="20,3 34,11 34,29 20,37 6,29 6,11"
            fill={colors.fill}
            stroke={colors.stroke}
            strokeWidth={2.2}
            strokeLinejoin="round"
          />
          <Path
            d="M20 10 L27 20 L20 30 L13 20 Z"
            fill={colors.detail}
          />
        </>
      ) : null}

      {piece === 5 ? (
        <>
          {/* 方形十字徽 */}
          <Rect
            x={6}
            y={6}
            width={28}
            height={28}
            rx={6}
            fill={colors.fill}
            stroke={colors.stroke}
            strokeWidth={2.2}
          />
          <Path
            d="M17 12 H23 V17 H28 V23 H23 V28 H17 V23 H12 V17 H17 Z"
            fill={colors.detail}
          />
        </>
      ) : null}
    </Svg>
  );
});
