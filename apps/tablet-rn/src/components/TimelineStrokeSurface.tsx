import React, { useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { requireNativeViewManager } from 'expo-modules-core';
import { BoardCanvasBridge, isNativeBoardCanvasAvailable } from '../data/nativeBridge';
import {
  computeBoardStrokesRenderSignature,
  parseNativeBoardStrokesJson,
  serializeBoardStrokesToNativeJson,
  type BoardStroke,
  type BoardStrokePoint,
} from '../data/personalBoardStore';
import type { TimelineCellGeometry, TimelineCellStroke } from '../data/personalTimelineStore';

export type TimelinePenTool = 'pen' | 'marker' | 'eraser';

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

/**
 * 静态笔迹渲染层（读点阵画 SVG，不开多个 PKCanvasView）。
 * - 只有当前正在书写的格子挂载原生画布，其余格全用此静态层渲染。
 */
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

let cachedNativeBoardView: React.ComponentType<Record<string, unknown>> | null | undefined;
function getNativeBoardView(): React.ComponentType<Record<string, unknown>> | null {
  if (Platform.OS !== 'ios' || !isNativeBoardCanvasAvailable()) return null;
  if (cachedNativeBoardView !== undefined) return cachedNativeBoardView;
  try {
    cachedNativeBoardView = requireNativeViewManager('LocalDmBoardCanvas') as React.ComponentType<Record<string, unknown>> | null;
  } catch {
    cachedNativeBoardView = null;
  }
  return cachedNativeBoardView;
}

export function isTimelineNativeCanvasAvailable(): boolean {
  return Boolean(getNativeBoardView());
}

export interface TimelineActiveCellCanvasProps {
  instanceId: string;
  width: number;
  height: number;
  strokes: readonly BoardStroke[];
  allowFingerDrawing: boolean;
  tool: TimelinePenTool;
  penColor: string;
  onSyncNativeStrokes: (strokes: BoardStroke[]) => void;
  onCommitStroke: (points: BoardStrokePoint[]) => void;
  onEraseAt: (x: number, y: number) => void;
  testID?: string;
}

/**
 * 单个激活格的原生画布（iOS 走 LocalDmBoardCanvas / PencilKit；Web 回落 SVG）。
 * 任意时刻全表最多挂载 1 个实例，杜绝多 PKCanvasView 内存与手势开销。
 */
export function TimelineActiveCellCanvas({
  instanceId,
  width,
  height,
  strokes,
  allowFingerDrawing,
  tool,
  penColor,
  onSyncNativeStrokes,
  onCommitStroke,
  onEraseAt,
  testID = 'timeline-active-native-canvas',
}: TimelineActiveCellCanvasProps) {
  const NativeView = getNativeBoardView();
  const lastSigRef = useRef<string | null>(null);
  const [draftPts, setDraftPts] = useState<BoardStrokePoint[] | null>(null);
  const draftPtsRef = useRef<BoardStrokePoint[]>([]);
  const drawingRef = useRef(false);

  const strokesSig = useMemo(
    () => (NativeView ? computeBoardStrokesRenderSignature(strokes) : ''),
    [NativeView, strokes],
  );

  React.useEffect(() => {
    if (!NativeView) return;
    if (lastSigRef.current === strokesSig) return;
    lastSigRef.current = strokesSig;
    if (strokes.length === 0) {
      void BoardCanvasBridge.clearCanvas(instanceId);
    } else {
      void BoardCanvasBridge.applyStrokes(instanceId, serializeBoardStrokesToNativeJson(strokes));
    }
  }, [NativeView, instanceId, strokes, strokesSig]);

  if (NativeView) {
    return (
      <View testID={testID} style={[StyleSheet.absoluteFill, { width, height }]}>
        <NativeView
          style={StyleSheet.absoluteFill}
          instanceId={instanceId}
          allowFingerDrawing={allowFingerDrawing}
          showToolPicker={false}
          elementsJson="[]"
          onDrawingCommitted={(ev: { nativeEvent?: { json?: string } }) => {
            const rawJson = ev?.nativeEvent?.json;
            if (typeof rawJson !== 'string') return;
            const parsed = parseNativeBoardStrokesJson(rawJson);
            lastSigRef.current = computeBoardStrokesRenderSignature(parsed);
            onSyncNativeStrokes(parsed);
          }}
        />
      </View>
    );
  }

  // Web / Expo Go 回落层：Pencil/鼠标随时写；手指仅在 allowFingerDrawing 为真时写
  const canDrawPointer = (pointerType?: string) => {
    if (pointerType === 'touch') return allowFingerDrawing;
    return true;
  };

  const webHandlers = Platform.OS === 'web'
    ? ({
        onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
          if (e.button === 2) return;
          if (!canDrawPointer(e.pointerType)) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          drawingRef.current = true;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          if (tool === 'eraser') {
            onEraseAt(x, y);
            return;
          }
          const pt: BoardStrokePoint = { x, y };
          draftPtsRef.current = [pt];
          setDraftPts([pt]);
        },
        onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
          if (!drawingRef.current) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left;
          const y = e.clientY - rect.top;
          if (tool === 'eraser') {
            onEraseAt(x, y);
            return;
          }
          const next = [...draftPtsRef.current, { x, y }];
          draftPtsRef.current = next;
          setDraftPts(next);
        },
        onPointerUp: () => {
          if (!drawingRef.current) return;
          drawingRef.current = false;
          if (tool !== 'eraser' && draftPtsRef.current.length > 0) {
            onCommitStroke(draftPtsRef.current);
          }
          draftPtsRef.current = [];
          setDraftPts(null);
        },
        onPointerCancel: () => {
          drawingRef.current = false;
          draftPtsRef.current = [];
          setDraftPts(null);
        },
      } as Record<string, unknown>)
    : {};

  return (
    <View
      testID={testID}
      pointerEvents={Platform.OS === 'web' ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, { width, height }]}
      {...webHandlers}
    >
      {draftPts && draftPts.length > 0 && (
        <Svg width={width} height={height}>
          {renderStrokeNode(
            {
              id: '__draft',
              color: penColor,
              width: tool === 'marker' ? 13 : 2.6,
              highlighter: tool === 'marker',
              points: draftPts,
            },
            '__draft',
          )}
        </Svg>
      )}
    </View>
  );
}
