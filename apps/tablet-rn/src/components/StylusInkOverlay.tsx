import React, { useMemo, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

const STYLUS_POINTER_TYPE =
  (PointerType as unknown as { STYLUS?: number } | undefined)?.STYLUS ?? 1;

export interface StylusInkOverlayProps {
  testID?: string;
  /** 是否在 Web 端允许鼠标绘图（原生端始终只认 Apple Pencil / Stylus） */
  allowWebMouse?: boolean;
  onStrokeStart: (x: number, y: number) => void;
  onStrokeMove: (x: number, y: number) => void;
  onStrokeEnd: () => void;
}

/**
 * 共用触控笔（Apple Pencil / Stylus）手写覆盖层：
 * - iOS / Android 上仅响应 STYLUS，手指触摸立即 fail，绝不阻断翻页/缩放；
 * - 笔一落即 activate，轻点一下也会触发 start + end 留下单点；
 * - Web 端仅在 allowWebMouse=true 时响应鼠标。
 */
export function StylusInkOverlay({
  testID,
  allowWebMouse = false,
  onStrokeStart,
  onStrokeMove,
  onStrokeEnd,
}: StylusInkOverlayProps) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const viewRef = useRef<any>(null);
  const startRef = useRef(onStrokeStart);
  const moveRef = useRef(onStrokeMove);
  const endRef = useRef(onStrokeEnd);
  startRef.current = onStrokeStart;
  moveRef.current = onStrokeMove;
  endRef.current = onStrokeEnd;

  const activeRef = useRef(false);

  const handleStart = (x: number, y: number) => {
    activeRef.current = true;
    startRef.current(x, y);
  };

  const handleMove = (x: number, y: number) => {
    if (!activeRef.current) return;
    moveRef.current(x, y);
  };

  const handleEnd = () => {
    if (!activeRef.current) return;
    activeRef.current = false;
    endRef.current();
  };

  const stylusPan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onTouchesDown((e, stateManager) => {
          'worklet';
          const touch = e.allTouches[0] as unknown as { pointerType?: number } | undefined;
          const ptrType = touch?.pointerType ?? (e as unknown as { pointerType?: number }).pointerType;
          if (ptrType !== STYLUS_POINTER_TYPE) {
            stateManager.fail();
            return;
          }
          stateManager.activate();
        })
        .onStart((e) => {
          'worklet';
          runOnJS(handleStart)(e.x, e.y);
        })
        .onUpdate((e) => {
          'worklet';
          runOnJS(handleMove)(e.x, e.y);
        })
        .onFinalize(() => {
          'worklet';
          runOnJS(handleEnd)();
        }),
    // refs keep callbacks fresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  if (Platform.OS === 'web') {
    if (!allowWebMouse) return null;
    const resolveWebPoint = (evt: {
      nativeEvent?: { locationX?: number; locationY?: number; pageX?: number; pageY?: number };
    }) => {
      const ne = evt?.nativeEvent;
      if (typeof ne?.pageX === 'number' && typeof ne?.pageY === 'number') {
        const el = viewRef.current as unknown as {
          getBoundingClientRect?: () => { left: number; top: number };
        } | null;
        const r = el?.getBoundingClientRect?.();
        if (r) {
          return { x: ne.pageX - r.left, y: ne.pageY - r.top };
        }
      }
      return { x: ne?.locationX ?? 0, y: ne?.locationY ?? 0 };
    };
    return (
      <View
        ref={viewRef}
        testID={testID}
        pointerEvents="auto"
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => {
          const pt = resolveWebPoint(e);
          handleStart(pt.x, pt.y);
        }}
        onResponderMove={(e) => {
          const pt = resolveWebPoint(e);
          handleMove(pt.x, pt.y);
        }}
        onResponderRelease={() => {
          handleEnd();
        }}
        style={StyleSheet.absoluteFill}
      />
    );
  }

  return (
    <GestureDetector gesture={stylusPan}>
      <View ref={viewRef} testID={testID} pointerEvents="box-none" style={StyleSheet.absoluteFill} />
    </GestureDetector>
  );
}
