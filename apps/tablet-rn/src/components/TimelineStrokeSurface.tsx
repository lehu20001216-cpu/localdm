import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import type { BoardStroke, BoardStrokePoint } from '../data/personalBoardStore';
import type { TimelineCellGeometry, TimelineCellStroke } from '../data/personalTimelineStore';

export const TIMELINE_INK_COLORS = {
  chalk: '#f4f1e6',
  yellow: '#f5d76e',
  red: '#ff8a7a',
  blue: '#7fb4ff',
  green: '#9be29b',
} as const;

export function buildSmoothStrokePath(points: readonly BoardStrokePoint[]): string {
  if (points.length === 0) return '';
  const first = points[0]!;
  if (points.length === 1) return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const next = points[i + 1]!;
    const mx = (p.x + next.x) / 2;
    const my = (p.y + next.y) / 2;
    d += ` Q ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

export function renderStrokeNode(stroke: BoardStroke, key: string): React.ReactNode {
  const pts = stroke.points;
  if (pts.length === 0) return null;
  const opacity = stroke.highlighter ? 0.35 : 1;
  const width = Number.isFinite(stroke.width) && stroke.width > 0 ? stroke.width : 2.6;
  if (pts.length === 1) {
    const p0 = pts[0]!;
    return (
      <Circle
        key={key}
        cx={p0.x}
        cy={p0.y}
        r={width / 2}
        fill={stroke.color}
        opacity={opacity}
      />
    );
  }
  return (
    <Path
      key={key}
      d={buildSmoothStrokePath(pts)}
      stroke={stroke.color}
      strokeWidth={width}
      strokeOpacity={opacity}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  );
}

export interface TimelineStaticStrokesProps {
  strokes: readonly (BoardStroke | TimelineCellStroke)[];
  width: number;
  height: number;
  /** 单格锚定列布局；传入时按 anchorTickId 平移并按列宽等比缩小 */
  geo?: TimelineCellGeometry;
  /** 非锚定表面（表头/人名）整体缩放 */
  scale?: number;
  testID?: string;
}

/** 静态笔迹渲染层：读点阵画 SVG，供第三版时间线格子、表头与历史人名笔迹复用。 */
export function TimelineStaticStrokes({
  strokes,
  width,
  height,
  geo,
  scale = 1,
  testID,
}: TimelineStaticStrokesProps) {
  if (strokes.length === 0 || width <= 0 || height <= 0) return null;

  return (
    <View pointerEvents="none" testID={testID} style={[StyleSheet.absoluteFill, { width, height }]}>
      <Svg width={width} height={height}>
        {geo ? (
          strokes.map((stroke, idx) => {
            const anchor = (stroke as Partial<TimelineCellStroke>).anchorTickId || geo.startTickId;
            const col = geo.cols.find((c) => c.tickId === anchor) ?? geo.cols[0];
            if (!col) return null;
            return (
              <G
                key={stroke.id || `s-${idx}`}
                transform={`translate(${col.left}, 0) scale(${col.scale})`}
              >
                {renderStrokeNode(stroke, `${stroke.id || idx}-p`)}
              </G>
            );
          })
        ) : (
          <G transform={`scale(${scale})`}>
            {strokes.map((stroke, idx) => renderStrokeNode(stroke, stroke.id || `s-${idx}`))}
          </G>
        )}
      </Svg>
    </View>
  );
}
