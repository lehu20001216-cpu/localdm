import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { normalizeButtonA11yProps } from '../components/webAria';
import { type KeyDownEventLike, webKeyProps } from '../utils/webKeyboard';
import { V3_FONTS, useV3 } from './theme';

export interface V3HoldButtonProps {
  /** 主标题，如「就玩这本」「按住拆开这一页」 */
  title: string;
  /** 上方小字说明，如「按住」 */
  subtitle?: string;
  /** 无障碍名称，默认拼接 subtitle + title */
  label?: string;
  /** 按住确认时长（毫秒），默认 900ms（对应 屏.css .hold.dn 0.9s） */
  holdMs?: number;
  /** 外观变体：primary 实心主操作，secondary 次级弱底色 */
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  /** 已按满并等待外部提交时保持满格状态 */
  busy?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  onStart?: () => void;
  /** 未按满即松手、禁用、退后台或取消时回调 */
  onCancel?: () => void;
  /** 满足按住时长或二次确认后触发一次 */
  onDone: () => void;
}

const DEFAULT_HOLD_MS = 900;
const DEFAULT_ARM_TIMEOUT_MS = 4000;
const HOLD_BUSY_HANDOFF_MS = 80;
const ARMED_STATUS_TEXT = '已就绪，再次点击或按回车确认，按 Esc 取消';
const CANCELED_STATUS_TEXT = '已取消确认';

function announceLive(message: string) {
  if (!message) return;
  AccessibilityInfo?.announceForAccessibility?.(message);
}

/**
 * 第三版按住确认按钮（对应 屏.css .hold）：
 * - 长按期间以荧光笔色（#e6d35a）从左向右进度填充，未按满松手立即取消并回退，不触发 onDone；
 * - 减少动效（reduced）下不播连续过渡动画，按下立刻呈现静态高亮反馈，但仍严格要求按满 holdMs；
 * - 同步支持键盘/单指两步确认（按回车/空格或轻点进入就绪态，再次确认执行，Esc/失焦取消）。
 */
export function V3HoldButton({
  title,
  subtitle,
  label,
  holdMs = DEFAULT_HOLD_MS,
  variant = 'primary',
  disabled = false,
  busy = false,
  testID,
  style,
  onStart,
  onCancel,
  onDone,
}: V3HoldButtonProps) {
  const { c, reduced } = useV3();
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const [focused, setFocused] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const progress = useSharedValue(busy ? 1 : 0);

  const armedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedHoldRef = useRef(false);
  const suppressNextPressRef = useRef(false);
  const latestRef = useRef({ onStart, onCancel, onDone, busy, disabled, reduced });
  latestRef.current = { onStart, onCancel, onDone, busy, disabled, reduced };

  const clearArmTimer = useCallback(() => {
    if (armTimerRef.current !== null) {
      clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
  }, []);

  const clearHandoff = useCallback(() => {
    if (handoffTimerRef.current !== null) {
      clearTimeout(handoffTimerRef.current);
      handoffTimerRef.current = null;
    }
  }, []);

  const cancelArm = useCallback((announce = true, notifyCancel = false) => {
    clearArmTimer();
    suppressNextPressRef.current = false;
    if (!armedRef.current) return;
    armedRef.current = false;
    setArmed(false);
    if (announce) {
      setStatusMessage(CANCELED_STATUS_TEXT);
      announceLive(CANCELED_STATUS_TEXT);
    } else {
      setStatusMessage('');
    }
    if (notifyCancel) {
      latestRef.current.onCancel?.();
    }
  }, [clearArmTimer]);

  const resetProgress = useCallback(() => {
    if (latestRef.current.reduced) {
      progress.value = 0;
    } else {
      progress.value = withTiming(0, { duration: 200, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never });
    }
  }, [progress]);

  const stop = useCallback(() => {
    const hadHandoff = handoffTimerRef.current !== null;
    clearHandoff();
    setHolding(false);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      resetProgress();
      if (!armedRef.current) {
        latestRef.current.onCancel?.();
      }
      return;
    }
    if (hadHandoff && !latestRef.current.busy) {
      resetProgress();
    }
  }, [clearHandoff, resetProgress]);

  useEffect(() => {
    if (disabled || busy) {
      stop();
      cancelArm(false, false);
    }
  }, [disabled, busy, stop, cancelArm]);

  const prevBusyRef = useRef(busy);
  useEffect(() => {
    if (busy) {
      clearHandoff();
      progress.value = 1;
    } else if (prevBusyRef.current) {
      resetProgress();
    }
    prevBusyRef.current = busy;
  }, [busy, clearHandoff, progress, resetProgress]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        stop();
        cancelArm(false, false);
      }
    });
    return () => {
      sub.remove();
      stop();
      cancelArm(false, false);
      if (suppressPressTimerRef.current !== null) {
        clearTimeout(suppressPressTimerRef.current);
        suppressPressTimerRef.current = null;
      }
    };
  }, [stop, cancelArm]);

  const arm = useCallback(() => {
    if (latestRef.current.disabled || latestRef.current.busy) return;
    clearArmTimer();
    const wasArmed = armedRef.current;
    armedRef.current = true;
    setArmed(true);
    setStatusMessage(ARMED_STATUS_TEXT);
    announceLive(ARMED_STATUS_TEXT);
    if (!wasArmed) {
      latestRef.current.onStart?.();
    }
    armTimerRef.current = setTimeout(() => {
      armTimerRef.current = null;
      cancelArm(true, true);
    }, DEFAULT_ARM_TIMEOUT_MS);
  }, [cancelArm, clearArmTimer]);

  const confirm = useCallback(() => {
    if (latestRef.current.disabled || latestRef.current.busy) return;
    clearArmTimer();
    armedRef.current = false;
    setArmed(false);
    setStatusMessage('');
    latestRef.current.onDone();
  }, [clearArmTimer]);

  const start = useCallback(() => {
    if (latestRef.current.disabled || latestRef.current.busy || timerRef.current !== null) return;
    clearHandoff();
    completedHoldRef.current = false;
    setHolding(true);
    if (latestRef.current.reduced) {
      // 减少动效下直接呈现静态反馈，但仍须按满 holdMs 才触发 onDone
      progress.value = 1;
    } else {
      progress.value = withTiming(1, { duration: holdMs, easing: Easing.linear, reduceMotion: ReduceMotion.Never });
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      completedHoldRef.current = true;
      setHolding(false);
      clearArmTimer();
      if (armedRef.current) {
        armedRef.current = false;
        setArmed(false);
      }
      setStatusMessage('');
      latestRef.current.onDone();
      if (!latestRef.current.busy) {
        handoffTimerRef.current = setTimeout(() => {
          handoffTimerRef.current = null;
          if (!latestRef.current.busy) {
            resetProgress();
          }
        }, HOLD_BUSY_HANDOFF_MS);
      }
    }, holdMs);
    if (!armedRef.current) {
      latestRef.current.onStart?.();
    }
  }, [clearArmTimer, clearHandoff, holdMs, progress, resetProgress]);

  const release = useCallback(() => {
    if (timerRef.current !== null) {
      stop();
      return;
    }
    setHolding(false);
    if (handoffTimerRef.current !== null || latestRef.current.busy) return;
    resetProgress();
  }, [resetProgress, stop]);

  const handlePress = useCallback(() => {
    if (suppressNextPressRef.current) {
      suppressNextPressRef.current = false;
      return;
    }
    if (completedHoldRef.current) {
      completedHoldRef.current = false;
      return;
    }
    if (latestRef.current.disabled || latestRef.current.busy) return;
    if (armedRef.current) confirm();
    else arm();
  }, [arm, confirm]);

  const handleBlur = useCallback(() => {
    if (Platform.OS === 'web') setFocused(false);
    stop();
    cancelArm(true, true);
  }, [cancelArm, stop]);

  const handleKeyDown = useCallback((e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (key === 'Escape') {
      if (armedRef.current) {
        e.preventDefault?.();
        e.stopPropagation?.();
        cancelArm(true, true);
      }
      return;
    }
    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      if (latestRef.current.disabled || latestRef.current.busy) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      suppressNextPressRef.current = true;
      if (suppressPressTimerRef.current !== null) clearTimeout(suppressPressTimerRef.current);
      suppressPressTimerRef.current = setTimeout(() => {
        suppressPressTimerRef.current = null;
        suppressNextPressRef.current = false;
      }, 0);
      if (armedRef.current) confirm();
      else arm();
    }
  }, [arm, cancelArm, confirm]);

  const fillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: progress.value }],
  }));

  const blocked = disabled || busy;
  const isPrimary = variant === 'primary';
  const baseBg = isPrimary ? c.btn : c.ln;
  const textColor = holding || busy ? c.ink : isPrimary ? c.btnf : c.fg;
  const resolvedLabel = label ?? (subtitle ? `${subtitle} ${title}` : title);
  const a11yProps = normalizeButtonA11yProps('button', { disabled: blocked, busy });

  return (
    <Pressable
      testID={testID}
      {...a11yProps}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${resolvedLabel}，再次确认` : resolvedLabel}
      accessibilityHint={armed ? ARMED_STATUS_TEXT : '长按执行，或点击、按回车或空格两次确认'}
      disabled={blocked}
      onPressIn={start}
      onPressOut={release}
      onPress={handlePress}
      onFocus={() => {
        if (Platform.OS === 'web') setFocused(true);
      }}
      onBlur={handleBlur}
      {...webKeyProps(handleKeyDown)}
      style={[
        styles.hold,
        { backgroundColor: baseBg },
        armed && { borderWidth: 2, borderColor: c.mark },
        reduced && holding && { backgroundColor: c.mark },
        Platform.OS === 'web' && !blocked && focused
          ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 3 } as unknown as ViewStyle)
          : null,
        disabled && !busy && styles.disabled,
        style,
      ]}
    >
      {!reduced ? (
        <Animated.View
          testID={testID ? `${testID}-fill` : 'v3-hold-fill'}
          pointerEvents="none"
          style={[
            styles.fill,
            { backgroundColor: c.mark },
            fillStyle,
          ]}
        />
      ) : (
        <View
          testID={testID ? `${testID}-reduced-feedback` : 'v3-hold-reduced-feedback'}
          pointerEvents="none"
          style={[
            styles.reducedFeedback,
            { backgroundColor: holding || busy ? c.mark : 'transparent' },
          ]}
        />
      )}
      <View style={styles.content} pointerEvents="none">
        {subtitle ? (
          <Text numberOfLines={1} style={[styles.subtitle, { color: textColor }]}>
            {armed ? '再次确认' : subtitle}
          </Text>
        ) : null}
        <Text numberOfLines={1} style={[styles.title, { color: textColor }]}>
          {title}
        </Text>
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>
        {statusMessage}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hold: {
    position: 'relative',
    overflow: 'hidden',
    height: 72,
    minWidth: 290,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  fill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    transformOrigin: 'left',
  },
  reducedFeedback: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  content: {
    position: 'relative',
    zIndex: 1,
    justifyContent: 'center',
  },
  subtitle: {
    fontFamily: V3_FONTS.hei,
    fontSize: 14,
    opacity: 0.72,
    marginBottom: 1,
  },
  title: {
    fontFamily: V3_FONTS.song,
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 26,
  },
  disabled: {
    opacity: 0.38,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
});
