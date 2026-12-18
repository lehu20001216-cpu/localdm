import React, { useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import Svg, { Polyline } from 'react-native-svg';
import { AndroidLiquidGlass } from '../components/AndroidLiquidGlass';
import { useAndroidBack } from '../components/androidSystemUi';
import { APP_MOTION } from '../theme/appMotion';
import { Rise, V2Pressable } from '../v2/kit';
import { V2_PEN, fade, mix, useV2 } from '../v2/theme';
import { ExtraIconButton } from './icons';

export type PenTool = 'pen' | 'hl' | 'rub';
export type PenColorId = 'ink' | 'brass' | 'red';

export interface InkStroke {
  id: string;
  color: string;
  highlighter: boolean;
  /** 归一化坐标 `[0..100, 0..141.4]`，对应 viewBox `0 0 100 141.4` */
  points: Array<[number, number]>;
}

export const PEN_COLORS: ReadonlyArray<{ id: PenColorId; label: string; color: string }> = [
  { id: 'ink', label: '墨黑', color: V2_PEN.ink },
  { id: 'brass', label: '黄铜', color: V2_PEN.brass },
  { id: 'red', label: '朱红', color: V2_PEN.red },
];

const STYLUS_POINTER_TYPE = PointerType?.STYLUS ?? 1;
const TOUCH_POINTER_TYPE = PointerType?.TOUCH ?? 0;
const WEB_PEN_BLUR = { backdropFilter: 'blur(24px)' } as object;

/**
 * 写入门槛纯函数：手写笔始终可写；手指仅在开启「手指书写」时可写；
 * 网页预览中打开「笔」或开启「手指书写」后允许鼠标代笔。
 */
export function shouldCaptureInk(
  pointerType: string | undefined,
  fingerWriting: boolean,
  penBarOpen: boolean,
  isWeb: boolean,
): boolean {
  'worklet';
  if (pointerType === 'pen') return true;
  if (pointerType === 'touch') return fingerWriting;
  if (isWeb && pointerType === 'mouse') return penBarOpen || fingerWriting;
  return fingerWriting || (isWeb && penBarOpen);
}

export interface PenToolbarProps {
  visible: boolean;
  tool: PenTool;
  color: string;
  canUndo: boolean;
  canRedo: boolean;
  onChangeTool: (tool: PenTool) => void;
  onChangeColor: (color: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClose?: () => void;
}

/** 悬浮画笔工具条（对应设计稿 .pen）：钢笔/荧光笔/橡皮擦、三色圆点、撤销/重做。 */
export function PenToolbar(p: PenToolbarProps) {
  const { c, dark, glass, dt, dr, reduced } = useV2();
  useAndroidBack(50, Boolean(p.visible && p.onClose), () => {
    p.onClose?.();
    return true;
  });
  if (!p.visible) return null;

  const androidGlass = Platform.OS === 'android' && glass !== 'solid';
  const tools: ReadonlyArray<{ key: PenTool; icon: 'pen' | 'hl' | 'rub'; label: string }> = [
    { key: 'pen', icon: 'pen', label: '钢笔' },
    { key: 'hl', icon: 'hl', label: '荧光笔' },
    { key: 'rub', icon: 'rub', label: '橡皮擦' },
  ];

  return (
    <View testID="pen-toolbar" pointerEvents="box-none" style={[styles.wrap, { top: 86 + dt, right: 30 + dr }]}>
      <Rise
        from={18}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.pill,
          {
            backgroundColor: androidGlass ? 'transparent' : glass === 'solid' && Platform.OS === 'android' ? c.pop : mix(c.pop, 0.92),
            boxShadow: `0 20px 50px ${fade(0.4)}, 0 0 0 1px ${c.hair}`,
          },
          Platform.OS === 'android' ? { overflow: 'hidden' as const } : null,
          Platform.OS === 'web' ? (WEB_PEN_BLUR as ViewStyle) : null,
        ]}
      >
        {androidGlass && (
          <AndroidLiquidGlass
            dark={dark}
            variant={glass}
            role="toolbar"
            borderRadius={34}
            baseColor={c.pop}
            solidColor={c.pop}
            reduced={reduced}
          />
        )}
        {tools.map(item => (
          <ExtraIconButton
            key={item.key}
            testID={`pen-tool-${item.key}`}
            icon={item.icon}
            label={item.label}
            on={p.tool === item.key}
            onPress={() => p.onChangeTool(item.key)}
          />
        ))}
        {PEN_COLORS.map(col => {
          const swatchColor = c.pen[col.id];
          const active = p.color === col.color || p.color === swatchColor;
          return (
            <V2Pressable
              key={col.id}
              testID={`pen-color-${col.id}`}
              feedback="scale"
              accessibilityRole="radio"
              accessibilityLabel={col.label}
              accessibilityState={{ checked: active }}
              onPress={() => p.onChangeColor(col.color)}
              style={styles.colorBtn}
            >
              <View
                style={{
                  width: active ? 32 : 24,
                  height: active ? 32 : 24,
                  borderRadius: active ? 16 : 12,
                  backgroundColor: swatchColor,
                  boxShadow: active
                    ? `0 0 0 3px ${c.pop}, 0 0 0 5px ${swatchColor}`
                    : `0 0 0 1.5px ${c.ink3}`,
                }}
              />
            </V2Pressable>
          );
        })}
        <ExtraIconButton
          testID="pen-undo"
          icon="undo"
          label="撤销"
          disabled={!p.canUndo}
          accessibilityState={{ disabled: !p.canUndo }}
          onPress={() => {
            if (p.canUndo) p.onUndo();
          }}
        />
        <ExtraIconButton
          testID="pen-redo"
          icon="redo"
          label="重做"
          disabled={!p.canRedo}
          accessibilityState={{ disabled: !p.canRedo }}
          onPress={() => {
            if (p.canRedo) p.onRedo();
          }}
        />
      </Rise>
    </View>
  );
}

export interface InkCanvasOverlayProps {
  strokes: readonly InkStroke[];
  tool: PenTool;
  color: string;
  penBarOpen: boolean;
  fingerWriting: boolean;
  enabled: boolean;
  darkPaper?: boolean;
  onCommitStroke?: (stroke: InkStroke) => void;
  onEraseAt?: (pt: [number, number]) => void;
  onStylusActivate?: () => void;
}

const VIEW_W = 100;
const VIEW_H = 141.4;

export function normalizeInkPoint(
  x: number,
  y: number,
  width: number,
  height: number,
): [number, number] {
  'worklet';
  return [
    Math.max(0, Math.min(VIEW_W, (x / Math.max(1, width)) * VIEW_W)),
    Math.max(0, Math.min(VIEW_H, (y / Math.max(1, height)) * VIEW_H)),
  ];
}

function encodePoints(points: readonly [number, number][]): string {
  return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

/** 纸面矢量墨迹层（对应设计稿 .ink）：笔随时写，手指需开「手指书写」。 */
export function InkCanvasOverlay({
  strokes,
  tool,
  color,
  penBarOpen,
  fingerWriting,
  enabled,
  darkPaper = false,
  onCommitStroke,
  onEraseAt,
  onStylusActivate,
}: InkCanvasOverlayProps) {
  const { c } = useV2();
  const [draft, setDraft] = useState<InkStroke | null>(null);
  const [size, setSize] = useState({ w: 461, h: 652 });
  const draftRef = useRef<InkStroke | null>(null);
  const activeWebPointer = useRef<number | null>(null);
  const latest = useRef({ tool, color, penBarOpen, fingerWriting, onCommitStroke, onEraseAt, onStylusActivate });
  latest.current = { tool, color, penBarOpen, fingerWriting, onCommitStroke, onEraseAt, onStylusActivate };
  const canvasW = size.w;
  const canvasH = size.h;

  const beginPoint = (pt: [number, number], isStylus: boolean) => {
    if (isStylus) latest.current.onStylusActivate?.();
    if (latest.current.tool === 'rub') {
      latest.current.onEraseAt?.(pt);
      return;
    }
    const next: InkStroke = {
      id: `st-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      color: latest.current.color,
      highlighter: latest.current.tool === 'hl',
      points: [pt],
    };
    draftRef.current = next;
    setDraft(next);
  };

  const extendPoint = (pt: [number, number]) => {
    if (latest.current.tool === 'rub') {
      latest.current.onEraseAt?.(pt);
      return;
    }
    const cur = draftRef.current;
    if (!cur) return;
    const prev = cur.points[cur.points.length - 1];
    if (prev && Math.hypot(prev[0] - pt[0], prev[1] - pt[1]) < 0.25) return;
    const next: InkStroke = { ...cur, points: [...cur.points, pt] };
    draftRef.current = next;
    setDraft(next);
  };

  const finishStroke = (cancel: boolean) => {
    const cur = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!cancel && cur && cur.points.length >= 1) {
      latest.current.onCommitStroke?.(cur);
    }
  };

  const pan = useMemo(() => {
    const g = Gesture.Pan()
      .enabled(enabled)
      .minDistance(0)
      .onTouchesDown((e, manager) => {
        'worklet';
        const first = e.allTouches?.[0] as { pointerType?: number } | undefined;
        const type = e.pointerType ?? first?.pointerType;
        const multiple = (e.numberOfTouches ?? e.allTouches?.length ?? 0) > 1;
        const typeStr = type === STYLUS_POINTER_TYPE ? 'pen' : type === TOUCH_POINTER_TYPE ? 'touch' : undefined;
        if (multiple || !shouldCaptureInk(typeStr, fingerWriting, penBarOpen, false)) {
          if (multiple) runOnJS(finishStroke)(true);
          manager.fail();
          return;
        }
        manager.activate();
      })
      .onStart(e => {
        'worklet';
        const pt = normalizeInkPoint(e.x, e.y, canvasW, canvasH);
        runOnJS(beginPoint)(pt, e.pointerType === STYLUS_POINTER_TYPE);
      })
      .onUpdate(e => {
        'worklet';
        if (e.numberOfPointers > 1) {
          runOnJS(finishStroke)(true);
          return;
        }
        runOnJS(extendPoint)(normalizeInkPoint(e.x, e.y, canvasW, canvasH));
      })
      .onFinalize((_, ok) => {
        'worklet';
        runOnJS(finishStroke)(ok === false);
      });
    g.maxPointers?.(1);
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, fingerWriting, penBarOpen, canvasW, canvasH]);

  const allStrokes = draft ? [...strokes, draft] : strokes;

  const svgNode = (
    <Svg
      pointerEvents="none"
      width="100%"
      height="100%"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio="none"
      style={StyleSheet.absoluteFill}
    >
      {allStrokes.map(st => {
        const strokeColor =
          darkPaper && st.color.toLowerCase() === V2_PEN.ink.toLowerCase()
            ? c.paperNightReadInk
            : st.color;
        return (
          <Polyline
            key={st.id}
            points={encodePoints(st.points)}
            fill="none"
            stroke={strokeColor}
            strokeWidth={st.highlighter ? 2.6 : 0.42}
            strokeOpacity={st.highlighter ? 0.34 : 1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </Svg>
  );

  if (!enabled) {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {svgNode}
      </View>
    );
  }

  if (Platform.OS === 'web') {
    const captureActive = fingerWriting || penBarOpen;
    return (
      <View
        testID="ink-canvas-overlay"
        pointerEvents={captureActive ? 'auto' : 'box-none'}
        onLayout={e => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 1 && height > 1 && (width !== size.w || height !== size.h)) {
            setSize({ w: width, h: height });
          }
        }}
        onPointerDown={e => {
          const { pointerId, pointerType, offsetX, offsetY } = e.nativeEvent;
          if (!shouldCaptureInk(pointerType, fingerWriting, penBarOpen, true)) return;
          e.stopPropagation?.();
          const el = e.currentTarget as unknown as { setPointerCapture?: (id: number) => void };
          el.setPointerCapture?.(pointerId);
          activeWebPointer.current = pointerId;
          beginPoint(normalizeInkPoint(offsetX, offsetY, canvasW, canvasH), pointerType === 'pen');
        }}
        onPointerMove={e => {
          const { pointerId, offsetX, offsetY } = e.nativeEvent;
          if (activeWebPointer.current !== pointerId) return;
          e.stopPropagation?.();
          extendPoint(normalizeInkPoint(offsetX, offsetY, canvasW, canvasH));
        }}
        onPointerUp={e => {
          const { pointerId } = e.nativeEvent;
          if (activeWebPointer.current !== pointerId) return;
          e.stopPropagation?.();
          activeWebPointer.current = null;
          finishStroke(false);
        }}
        onPointerCancel={e => {
          const { pointerId } = e.nativeEvent;
          if (activeWebPointer.current !== pointerId) return;
          activeWebPointer.current = null;
          finishStroke(true);
        }}
        style={[
          StyleSheet.absoluteFill,
          captureActive ? ({ touchAction: 'none', cursor: 'crosshair' } as unknown as ViewStyle) : null,
        ]}
      >
        {svgNode}
      </View>
    );
  }

  return (
    <GestureDetector gesture={pan}>
      <View
        testID="ink-canvas-overlay"
        pointerEvents="auto"
        onLayout={e => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 1 && height > 1 && (width !== size.w || height !== size.h)) {
            setSize({ w: width, h: height });
          }
        }}
        style={StyleSheet.absoluteFill}
      >
        {svgNode}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: 30,
    zIndex: 45,
  },
  pill: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 5,
    borderRadius: 34,
  },
  colorBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
