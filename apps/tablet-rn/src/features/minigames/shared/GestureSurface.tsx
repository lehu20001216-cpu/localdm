import React, { useEffect, useMemo, useRef } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export interface GestureSurfaceProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  longPressDelayMs?: number;
  onDragEnd?: (dx: number, dy: number) => void;
  onLongPress?: () => void;
  onTap?: () => void;
  onGestureError?: (error: Error) => void;
}

const DRAG_THRESHOLD_PT = 10;

interface WebElementLike {
  addEventListener?: (
    type: string,
    listener: (e: { preventDefault: () => void }) => void,
    options?: { passive?: boolean },
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (e: { preventDefault: () => void }) => void,
  ) => void;
}

/**
 * 跨平台手势防串滚封装：
 * - Web 端启用 touch-action: none、user-select: none、-webkit-touch-callout: none，
 *   并拦截 contextmenu 与非被动 touchmove，防止拖动纸牌或 350ms 长按插旗触发滚动/系统菜单。
 * - 长按 350ms 触发后自动吞掉松手点击，避免同时触发 tap。
 */
export function GestureSurface({
  children,
  style,
  testID,
  longPressDelayMs = 350,
  onDragEnd,
  onLongPress,
  onTap,
  onGestureError,
}: GestureSurfaceProps) {
  const hostRef = useRef<any>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);
  const movedRef = useRef(false);

  const callbacksRef = useRef({ onDragEnd, onLongPress, onTap, onGestureError });
  callbacksRef.current = { onDragEnd, onLongPress, onTap, onGestureError };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPressTimer, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = hostRef.current as unknown as WebElementLike | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const preventContext = (e: { preventDefault: () => void }) => {
      e.preventDefault();
    };
    const preventTouchMove = (e: { preventDefault: () => void }) => {
      e.preventDefault();
    };

    node.addEventListener('contextmenu', preventContext);
    node.addEventListener('touchmove', preventTouchMove, { passive: false });
    return () => {
      node.removeEventListener?.('contextmenu', preventContext);
      node.removeEventListener?.('touchmove', preventTouchMove);
    };
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gs) =>
          Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 4,
        onPanResponderGrant: () => {
          movedRef.current = false;
          longPressFiredRef.current = false;
          clearLongPressTimer();
          if (callbacksRef.current.onLongPress) {
            longPressTimerRef.current = setTimeout(() => {
              longPressTimerRef.current = null;
              if (!movedRef.current) {
                longPressFiredRef.current = true;
                try {
                  callbacksRef.current.onLongPress?.();
                } catch (err) {
                  callbacksRef.current.onGestureError?.(
                    err instanceof Error ? err : new Error(String(err)),
                  );
                }
              }
            }, longPressDelayMs);
          }
        },
        onPanResponderMove: (_, gs) => {
          if (Math.hypot(gs.dx, gs.dy) >= DRAG_THRESHOLD_PT) {
            movedRef.current = true;
            clearLongPressTimer();
          }
        },
        onPanResponderRelease: (_, gs) => {
          clearLongPressTimer();
          if (longPressFiredRef.current) {
            // 长按已触发，松手不得再次触发 tap 或 drag
            longPressFiredRef.current = false;
            return;
          }
          try {
            if (movedRef.current) {
              callbacksRef.current.onDragEnd?.(gs.dx, gs.dy);
            } else {
              callbacksRef.current.onTap?.();
            }
          } catch (err) {
            callbacksRef.current.onGestureError?.(
              err instanceof Error ? err : new Error(String(err)),
            );
          }
        },
        onPanResponderTerminate: () => {
          clearLongPressTimer();
          longPressFiredRef.current = false;
        },
      }),
    [longPressDelayMs],
  );

  const webStyle =
    Platform.OS === 'web'
      ? ({
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
        } as unknown as ViewStyle)
      : null;

  return (
    <View
      ref={hostRef}
      testID={testID}
      style={[styles.base, webStyle, style]}
      {...panResponder.panHandlers}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    margin: 16,
  },
});
