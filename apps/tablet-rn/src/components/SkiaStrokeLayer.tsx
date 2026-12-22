import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, Path, Skia } from '@shopify/react-native-skia';
import type { BoardStrokePoint } from '../data/personalBoardStore';
import type { SharedBoardStroke } from '../data/sharedBoardStore';
import {
  buildVariableWidthOutline,
  outlineToSvgPath,
  type Vec2,
} from './boardStrokeGeometry';

export interface SkiaStrokeLayerProps {
  testID?: string;
  width: number;
  height: number;
  /** 屏幕位置 = 画布位置 * k + (x, y) */
  view: { x: number; y: number; k: number };
  strokes: readonly SharedBoardStroke[];
  opacity?: number;
  livePoints?: readonly BoardStrokePoint[];
  livePressures?: readonly (number | undefined)[];
  liveColor?: string;
  liveWidth?: number;
  lassoDraftPolygon?: readonly Vec2[];
  lassoCommittedPolygon?: readonly Vec2[];
  lassoDragOffset?: { dx: number; dy: number };
  lassoStrokeColor?: string;
  lassoFillColor?: string;
}

function makeStrokeSkPath(
  points: readonly BoardStrokePoint[],
  baseWidth: number,
  pressures?: readonly (number | undefined)[],
) {
  const outline = buildVariableWidthOutline(points, baseWidth, { pressures });
  const d = outlineToSvgPath(outline);
  if (!d) return null;
  return Skia.Path.MakeFromSVGString(d);
}

function makePolygonSkPath(polygon: readonly Vec2[], dx = 0, dy = 0, close = true) {
  if (polygon.length < 2) return null;
  const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
  const parts: string[] = [`M ${fmt(polygon[0]!.x + dx)} ${fmt(polygon[0]!.y + dy)}`];
  for (let i = 1; i < polygon.length; i++) {
    parts.push(`L ${fmt(polygon[i]!.x + dx)} ${fmt(polygon[i]!.y + dy)}`);
  }
  if (close && polygon.length >= 3) {
    parts.push('Z');
  }
  return Skia.Path.MakeFromSVGString(parts.join(' '));
}

export function SkiaStrokeLayer({
  testID,
  width,
  height,
  view,
  strokes,
  opacity = 1,
  livePoints,
  livePressures,
  liveColor = '#f4f1e6',
  liveWidth = 3.2,
  lassoDraftPolygon,
  lassoCommittedPolygon,
  lassoDragOffset,
  lassoStrokeColor = '#edd19a',
  lassoFillColor = 'rgba(237, 209, 154, 0.14)',
}: SkiaStrokeLayerProps) {
  const renderedStrokes = useMemo(
    () =>
      strokes
        .map((stroke) => {
          const path = makeStrokeSkPath(stroke.points, stroke.width || 3.2);
          if (!path) return null;
          return {
            id: stroke.id,
            color: stroke.color,
            highlighter: Boolean(stroke.highlighter),
            path,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null),
    [strokes],
  );

  const livePath = useMemo(() => {
    if (!livePoints || livePoints.length === 0) return null;
    return makeStrokeSkPath(livePoints, liveWidth, livePressures);
  }, [livePoints, liveWidth, livePressures]);

  const draftLassoPath = useMemo(() => {
    if (!lassoDraftPolygon || lassoDraftPolygon.length < 2) return null;
    return makePolygonSkPath(lassoDraftPolygon, 0, 0, true);
  }, [lassoDraftPolygon]);

  const committedLassoPath = useMemo(() => {
    if (!lassoCommittedPolygon || lassoCommittedPolygon.length < 3) return null;
    return makePolygonSkPath(
      lassoCommittedPolygon,
      lassoDragOffset?.dx ?? 0,
      lassoDragOffset?.dy ?? 0,
      true,
    );
  }, [lassoCommittedPolygon, lassoDragOffset?.dx, lassoDragOffset?.dy]);

  return (
    <View testID={testID} pointerEvents="none" style={[StyleSheet.absoluteFill, { width, height }]}>
      <Canvas style={{ width, height }}>
        <Group transform={[{ translateX: view.x }, { translateY: view.y }, { scale: view.k }]}>
        {renderedStrokes.map((item) => (
          <Path
            key={item.id}
            path={item.path}
            color={item.color}
            style="fill"
            opacity={item.highlighter ? 0.35 * opacity : opacity}
          />
        ))}
        {livePath ? (
          <Path
            path={livePath}
            color={liveColor}
            style="fill"
            opacity={opacity}
          />
        ) : null}
        {draftLassoPath ? (
          <>
            <Path path={draftLassoPath} color={lassoFillColor} style="fill" />
            <Path
              path={draftLassoPath}
              color={lassoStrokeColor}
              style="stroke"
              strokeWidth={2}
            />
          </>
        ) : null}
        {committedLassoPath ? (
          <>
            <Path path={committedLassoPath} color={lassoFillColor} style="fill" />
            <Path
              path={committedLassoPath}
              color={lassoStrokeColor}
              style="stroke"
              strokeWidth={2}
            />
          </>
        ) : null}
        </Group>
      </Canvas>
    </View>
  );
}

export default SkiaStrokeLayer;
