import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { friction } from '../data/friction';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

const STYLUS_POINTER_TYPE = PointerType?.STYLUS ?? 1;
const TOUCH_POINTER_TYPE = PointerType?.TOUCH ?? 0;
const HOLD_MS = 450;
const HOLD_SLOP = 4;
const MIN_LINE_LENGTH = 16;

export interface StylusInkOverlayProps {
  testID?: string;
  allowWebMouse?: boolean;
  allowFingerDrawing?: boolean;
  simultaneousWith?: ReturnType<typeof Gesture.Simultaneous>;
  onStrokeStart: (x: number, y: number) => void;
  onStrokeMove: (x: number, y: number) => void;
  onStrokeEnd: (straighten?: boolean) => void;
  onStrokeHold?: () => void;
  onStrokeCancel?: () => void;
  children?: React.ReactNode;
}

type ActiveStroke = {
  startX: number;
  startY: number;
  anchorX: number;
  anchorY: number;
  straight: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

/** Stylus by default. The fullscreen reader can opt into single-finger ink. */
export function StylusInkOverlay(props: StylusInkOverlayProps) {
  const { testID, allowWebMouse = false, allowFingerDrawing = false, simultaneousWith, children } = props;
  const callbacks = useRef(props);
  callbacks.current = props;
  const active = useRef<ActiveStroke | null>(null);
  const mounted = useRef(true);
  const webPointers = useRef(new Set<number>());
  const abortedMultiTouch = useRef(false);

  const finish = (cancel = false, second = false) => {
    const stroke = active.current;
    if (!stroke) return;
    active.current = null;
    clearTimeout(stroke.timer);
    if (second && allowFingerDrawing) friction.cancelInk();
    if (cancel) callbacks.current.onStrokeCancel?.();
    else callbacks.current.onStrokeEnd(stroke.straight);
  };

  const abortForMultiTouch = () => {
    abortedMultiTouch.current = true;
    finish(true, true);
  };

  const clearMultiTouchAbort = () => {
    abortedMultiTouch.current = false;
  };

  const finalizeStroke = (failed: boolean) => {
    const cancelled = failed || abortedMultiTouch.current;
    abortedMultiTouch.current = false;
    finish(cancelled);
  };

  useEffect(() => {
    mounted.current = true;
    const pointers = webPointers.current;
    return () => {
      mounted.current = false;
      pointers.clear();
      abortedMultiTouch.current = false;
      finish(true);
    };
    // Handlers read current props via refs; cancel only on mode change or unmount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowFingerDrawing]);

  const start = (x: number, y: number) => {
    if (!mounted.current || abortedMultiTouch.current) return;
    finish(true);
    active.current = { startX: x, startY: y, anchorX: x, anchorY: y, straight: false };
    callbacks.current.onStrokeStart(x, y);
  };

  const move = (x: number, y: number) => {
    if (abortedMultiTouch.current) return;
    const stroke = active.current;
    if (!stroke) return;
    callbacks.current.onStrokeMove(x, y);
    if (stroke.straight) return;
    if (Math.hypot(x - stroke.startX, y - stroke.startY) < MIN_LINE_LENGTH) {
      clearTimeout(stroke.timer);
      stroke.timer = undefined;
      return;
    }
    // Measure against the beginning of a pause, not the preceding sample:
    // slow continuous movement must not be mistaken for resting the pen.
    if (stroke.timer !== undefined && Math.hypot(x - stroke.anchorX, y - stroke.anchorY) <= HOLD_SLOP) return;
    clearTimeout(stroke.timer);
    stroke.anchorX = x;
    stroke.anchorY = y;
    stroke.timer = setTimeout(() => {
      if (active.current !== stroke) return;
      stroke.straight = true;
      callbacks.current.onStrokeHold?.();
    }, HOLD_MS);
  };

  const stylusPan = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(0)
      .onTouchesDown((e, manager) => {
        'worklet';
        const first = e.allTouches?.[0] as { pointerType?: number } | undefined;
        const type = e.pointerType ?? first?.pointerType;
        const touchCount = e.numberOfTouches ?? e.allTouches?.length ?? 0;
        const multiple = touchCount > 1;
        const isAllowedFinger = allowFingerDrawing && (type === TOUCH_POINTER_TYPE || type == null);
        if (multiple || (type !== STYLUS_POINTER_TYPE && !isAllowedFinger)) {
          if (multiple) {
            runOnJS(abortForMultiTouch)();
          }
          manager.fail();
          return;
        }
        runOnJS(clearMultiTouchAbort)();
        manager.activate();
      })
      .onStart((e) => {
        'worklet';
        const isAllowedPointer =
          e.pointerType == null ||
          e.pointerType === STYLUS_POINTER_TYPE ||
          (allowFingerDrawing && e.pointerType === TOUCH_POINTER_TYPE);
        if (e.numberOfPointers > 1 || !isAllowedPointer) return;
        runOnJS(start)(e.x, e.y);
      })
      .onUpdate((e) => {
        'worklet';
        if (e.numberOfPointers > 1) {
          runOnJS(abortForMultiTouch)();
        } else {
          runOnJS(move)(e.x, e.y);
        }
      })
      .onFinalize((_, success) => {
        'worklet';
        runOnJS(finalizeStroke)(success === false);
      });
    pan.onTouchesMove?.((e, manager) => {
      'worklet';
      const touchCount = e.numberOfTouches ?? e.allTouches?.length ?? 0;
      if (touchCount > 1) {
        runOnJS(abortForMultiTouch)();
        manager.fail();
      }
    });
    pan.maxPointers?.(1);
    // The parent must still see the initial contact of a pinch, drag or tap.
    if (allowFingerDrawing && simultaneousWith?.toGestureArray) {
      pan.simultaneousWithExternalGesture(...simultaneousWith.toGestureArray());
    }
    return pan;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowFingerDrawing, simultaneousWith]);

  if (Platform.OS === 'web') {
    if (!allowWebMouse && !allowFingerDrawing) return children ? <>{children}</> : null;
    // DOM pointer events preserve the device kind; the web responder emulates
    // touches for the mouse, so it cannot enforce the pen-only default.
    return (
      <View
        testID={testID}
        pointerEvents="auto"
        onPointerDown={(e) => {
          const { pointerId, pointerType, offsetX, offsetY } = e.nativeEvent;
          if (pointerType !== 'pen' && !(allowWebMouse && pointerType === 'mouse') &&
              !(allowFingerDrawing && pointerType === 'touch')) return;
          const el = e.currentTarget as unknown as { setPointerCapture?: (id: number) => void };
          el.setPointerCapture?.(pointerId);
          webPointers.current.add(pointerId);
          if (webPointers.current.size > 1) finish(true, true);
          else start(offsetX, offsetY);
        }}
        onPointerMove={({ nativeEvent: e }) => {
          if (webPointers.current.has(e.pointerId)) move(e.offsetX, e.offsetY);
        }}
        onPointerUp={({ nativeEvent: e }) => {
          if (webPointers.current.delete(e.pointerId)) finish();
        }}
        onPointerCancel={({ nativeEvent: e }) => {
          if (webPointers.current.delete(e.pointerId)) finish(true);
        }}
        style={StyleSheet.absoluteFill}
      >
        {children}
      </View>
    );
  }

  return (
    <GestureDetector gesture={stylusPan}>
      <View testID={testID} pointerEvents="auto" style={StyleSheet.absoluteFill}>
        {children}
      </View>
    </GestureDetector>
  );
}
