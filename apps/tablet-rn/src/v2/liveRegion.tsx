import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';

export type LiveStatusMode = 'status' | 'alert' | 'log';

export interface LiveStatusRegionProps {
  /**
   * status -> role="status", aria-live="polite" (WCAG ARIA22)
   * alert  -> role="alert", aria-live="assertive" (WCAG ARIA19)
   * log    -> role="log", aria-live="polite" (WCAG ARIA23)
   */
  mode?: LiveStatusMode;
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
  accessible?: boolean;
  ariaAtomic?: boolean;
  pointerEvents?: ViewProps['pointerEvents'];
  /** 仅向辅助技术播报、视觉不可见（保留在无障碍树中） */
  visuallyHidden?: boolean;
  /** 关闭原生 accessibilityLiveRegion（由调用方通过 AccessibilityInfo.announceForAccessibility 播报时避免 Android 双重朗读） */
  disableNativeLiveRegion?: boolean;
}

/** 共享动态状态播报区域：在 Web 端输出标准 ARIA live 角色与礼貌级别，在原生端同步设置 accessibilityLiveRegion。 */
export function LiveStatusRegion({
  mode = 'status',
  children,
  style,
  testID,
  accessibilityLabel,
  accessible,
  ariaAtomic,
  pointerEvents,
  visuallyHidden = false,
  disableNativeLiveRegion = false,
}: LiveStatusRegionProps) {
  const isAlert = mode === 'alert';
  const livePoliteness = isAlert ? 'assertive' : 'polite';
  const atomic = ariaAtomic ?? mode !== 'log';
  const webAriaProps = {
    role: mode,
    'aria-live': livePoliteness,
    'aria-atomic': atomic,
  } as Record<string, unknown>;
  const hiddenStyle = visuallyHidden
    ? Platform.OS === 'web'
      ? styles.visuallyHiddenWeb
      : styles.visuallyHiddenNative
    : null;

  return (
    <View
      testID={testID}
      accessible={accessible}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole={isAlert ? 'alert' : undefined}
      accessibilityLiveRegion={disableNativeLiveRegion ? 'none' : livePoliteness}
      pointerEvents={visuallyHidden ? 'none' : pointerEvents}
      style={[hiddenStyle, style]}
      {...webAriaProps}
    >
      {children}
    </View>
  );
}

export interface UseLiveAnnouncementOptions {
  /** 'status'（默认，polite）或 'alert'（assertive） */
  mode?: 'status' | 'alert';
  /** 最小播报间隔（毫秒），防止高频进度或流式分片刷屏；默认 1000ms */
  minIntervalMs?: number;
  testID?: string;
}

export interface AnnounceOptions {
  /** 关键错误或完成态可立即抢占节流窗口 */
  force?: boolean;
}

/**
 * 节流动态状态播报钩子：
 * - 在 Web 端预先挂载持久隐藏的 LiveStatusRegion，确保 NVDA/JAWS/VoiceOver 能稳定监听后续文本变化；
 * - 在原生端同步调用 AccessibilityInfo.announceForAccessibility；
 * - 自动去重相邻重复文案并按 minIntervalMs 节流。
 */
export function useLiveAnnouncement(options?: UseLiveAnnouncementOptions) {
  const mode = options?.mode ?? 'status';
  const minIntervalMs = options?.minIntervalMs ?? 1000;
  const testID = options?.testID;

  const [message, setMessage] = useState('');
  const lastTextRef = useRef('');
  const lastAtRef = useRef(0);
  const pendingRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commit = useCallback((text: string) => {
    lastTextRef.current = text;
    lastAtRef.current = Date.now();
    setMessage(text);
    if (Platform.OS !== 'web' && text) {
      AccessibilityInfo?.announceForAccessibility?.(text);
    }
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    clearTimer();
  }, [clearTimer]);

  const announce = useCallback(
    (raw: string, opts?: AnnounceOptions) => {
      const text = raw.trim();
      if (!text) return;
      if (text === lastTextRef.current && pendingRef.current === null) return;

      const now = Date.now();
      const elapsed = now - lastAtRef.current;
      if (opts?.force || lastAtRef.current === 0 || elapsed >= minIntervalMs) {
        clearTimer();
        pendingRef.current = null;
        commit(text);
        return;
      }

      pendingRef.current = text;
      if (timerRef.current === null) {
        const waitMs = Math.max(0, minIntervalMs - elapsed);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          const next = pendingRef.current;
          pendingRef.current = null;
          if (next && next !== lastTextRef.current) {
            commit(next);
          }
        }, waitMs);
      }
    },
    [clearTimer, commit, minIntervalMs],
  );

  const isNative = Platform.OS !== 'web';
  const LiveRegion = useMemo(
    () => (
      <LiveStatusRegion
        mode={mode}
        visuallyHidden
        disableNativeLiveRegion={isNative}
        testID={testID}
      >
        <Text>{message}</Text>
      </LiveStatusRegion>
    ),
    [mode, isNative, testID, message],
  );

  return { announce, message, LiveRegion };
}

const styles = StyleSheet.create({
  visuallyHiddenWeb: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    overflow: 'hidden',
    opacity: 0,
  },
  // iOS UIKit 会将 opacity: 0 的视图移出 UIAccessibility 树，原生端改用离屏定位避免视觉溢出同时保留无障碍节点
  visuallyHiddenNative: {
    position: 'absolute',
    width: 1,
    height: 1,
    left: -9999,
    overflow: 'hidden',
  },
});
