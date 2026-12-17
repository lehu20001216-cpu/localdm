import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { controlState, hitArea } from '../theme/touch';
import { timing } from '../theme/designEasing';
import { setPressScale } from '../theme/controlFeedback';
import { LEADING, SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { type KeyDownEventLike, webKeyProps } from '../utils/webKeyboard';

const ARM_TIMEOUT_MS = 4000;
const ARMED_STATUS_TEXT = '已就绪，再次点击或按回车确认，按 Esc 取消';
const CANCELED_STATUS_TEXT = '已取消确认';

export type HoldButtonVariant = 'cta' | 'ghost' | 'warn' | 'glass';

export interface HoldButtonProps {
  label: string;
  onComplete: () => void;
  durationMs?: number;
  variant?: HoldButtonVariant;
  fillColor?: string;
  height?: number;
  borderRadius?: number;
  disabled?: boolean;
  isDone?: boolean;
  doneLabel?: string;
  doneFillHidden?: boolean;
  externalProgress?: number | null;
  onProgress?: (progress: number) => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  contentGap?: number;
  shadow?: boolean;
  testID?: string;
  hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
}

/**
 * 长按确认按钮：按 base.src.html hold(btn, ms, done) 一比一实现。
 * 按住时从左向右匀速灌满填充层、缩放 0.97、播放 down 音；
 * 中途松手按 250ms 速率回退归零；满 1.0 时播放 done 音并触发回调。
 */
export function HoldButton({
  label,
  onComplete,
  durationMs = 950,
  variant = 'cta',
  fillColor,
  height = 44,
  borderRadius = 999,
  disabled = false,
  isDone = false,
  doneLabel,
  doneFillHidden = false,
  externalProgress = null,
  onProgress,
  style,
  textStyle,
  leading,
  trailing,
  contentGap = 8,
  shadow = true,
  testID,
  hitSlop,
}: HoldButtonProps) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const [btnWidth, setBtnWidth] = useState(0);
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [focus, setFocus] = useState(false);
  const [hover, setHover] = useState(false);
  const [internalDone, setInternalDone] = useState(false);

  const progress = useSharedValue(isDone ? 1 : 0);
  const scale = useSharedValue(1);

  const pRef = useRef(isDone ? 1 : 0);
  const heldRef = useRef(false);
  const doneRef = useRef(isDone);
  const armedRef = useRef(false);
  const completedHoldRef = useRef(false);
  const suppressNextPressRef = useRef(false);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastRef = useRef(0);
  const onCompleteRef = useRef(onComplete);
  const onProgressRef = useRef(onProgress);
  onCompleteRef.current = onComplete;
  onProgressRef.current = onProgress;

  const clearArmTimer = useCallback(() => {
    if (armTimerRef.current !== null) {
      clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
  }, []);

  const cancelArm = useCallback((announce = true) => {
    clearArmTimer();
    suppressNextPressRef.current = false;
    if (!armedRef.current) return;
    armedRef.current = false;
    setArmed(false);
    if (announce) {
      setStatusMessage(CANCELED_STATUS_TEXT);
      AccessibilityInfo?.announceForAccessibility?.(CANCELED_STATUS_TEXT);
    } else {
      setStatusMessage('');
    }
  }, [clearArmTimer]);

  const done = isDone || internalDone;
  const state = controlState(disabled || done, false, holding, focus, hover);

  useEffect(() => {
    doneRef.current = isDone;
    setInternalDone(isDone);
    if (isDone) {
      cancelArm(false);
      pRef.current = 1;
      progress.value = 1;
      onProgressRef.current?.(1);
    } else if (!heldRef.current) {
      completedHoldRef.current = false;
      pRef.current = 0;
      progress.value = 0;
      onProgressRef.current?.(0);
    }
  }, [cancelArm, isDone, progress]);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    stopRaf();
    clearArmTimer();
    if (suppressPressTimerRef.current !== null) {
      clearTimeout(suppressPressTimerRef.current);
      suppressPressTimerRef.current = null;
    }
  }, [clearArmTimer, stopRaf]);

  useEffect(() => {
    if (reducedMotion || disabled || isDone) setPressScale(scale, null, true);
    if (!disabled && !isDone) return;
    stopRaf();
    cancelArm(false);
    heldRef.current = false;
    lastRef.current = 0;
    setHolding(false);
    if (!isDone && !doneRef.current && pRef.current > 0) {
      pRef.current = 0;
      progress.value = 0;
      onProgressRef.current?.(0);
    }
  }, [cancelArm, disabled, isDone, progress, reducedMotion, scale, stopRaf]);

  const stepLoop = useCallback(
    (ts: number) => {
      const dt = lastRef.current ? Math.max(0, ts - lastRef.current) : 16;
      lastRef.current = ts;
      const ms = Math.max(120, durationMs);
      const decayMs = MOTION.holdDecayMs;
      const next = Math.max(
        0,
        Math.min(1, pRef.current + (heldRef.current ? dt / ms : -dt / decayMs)),
      );
      pRef.current = next;
      progress.value = next;
      onProgressRef.current?.(next);

      if (next >= 1 && !doneRef.current) {
        doneRef.current = true;
        completedHoldRef.current = true;
        heldRef.current = false;
        clearArmTimer();
        armedRef.current = false;
        setArmed(false);
        setStatusMessage('');
        setHolding(false);
        setInternalDone(true);
        setPressScale(scale, null, reducedMotion);
        playSfx('done');
        stopRaf();
        onCompleteRef.current();
        return;
      }

      if (heldRef.current || next > 0) {
        if (typeof requestAnimationFrame === 'function') {
          rafRef.current = requestAnimationFrame(stepLoop);
        }
      } else {
        rafRef.current = null;
      }
    },
    [clearArmTimer, durationMs, progress, reducedMotion, scale, stopRaf],
  );

  const arm = useCallback(() => {
    if (disabled || doneRef.current) return;
    clearArmTimer();
    armedRef.current = true;
    setArmed(true);
    setStatusMessage(ARMED_STATUS_TEXT);
    AccessibilityInfo?.announceForAccessibility?.(ARMED_STATUS_TEXT);
    armTimerRef.current = setTimeout(() => {
      armTimerRef.current = null;
      cancelArm(true);
    }, ARM_TIMEOUT_MS);
  }, [cancelArm, clearArmTimer, disabled]);

  const confirm = useCallback(() => {
    if (disabled || doneRef.current) return;
    clearArmTimer();
    armedRef.current = false;
    setArmed(false);
    setStatusMessage('');
    doneRef.current = true;
    setInternalDone(true);
    pRef.current = 1;
    progress.value = 1;
    onProgressRef.current?.(1);
    playSfx('done');
    stopRaf();
    onCompleteRef.current();
  }, [clearArmTimer, disabled, progress, stopRaf]);

  const startHold = useCallback(() => {
    if (disabled || doneRef.current) return;
    completedHoldRef.current = false;
    heldRef.current = true;
    setHolding(true);
    lastRef.current = 0;
    setPressScale(scale, timing('common.pressScale'), reducedMotion);
    playSfx('down');
    stopRaf();
    if (typeof requestAnimationFrame === 'function') {
      rafRef.current = requestAnimationFrame(stepLoop);
    }
  }, [disabled, reducedMotion, scale, stepLoop, stopRaf]);

  const stopHold = useCallback(() => {
    if (!heldRef.current && !holding) return;
    heldRef.current = false;
    setHolding(false);
    lastRef.current = 0;
    setPressScale(scale, null, reducedMotion);
  }, [holding, reducedMotion, scale]);

  const handlePress = useCallback(() => {
    if (suppressNextPressRef.current) {
      suppressNextPressRef.current = false;
      return;
    }
    if (completedHoldRef.current) {
      completedHoldRef.current = false;
      return;
    }
    if (disabled || doneRef.current) return;
    if (armedRef.current) confirm();
    else arm();
  }, [arm, confirm, disabled]);

  const handleKeyDown = useCallback((e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (key === 'Escape') {
      if (armedRef.current) {
        e.preventDefault?.();
        e.stopPropagation?.();
        cancelArm(true);
      }
      return;
    }
    if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
      if (disabled || doneRef.current) return;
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
  }, [arm, cancelArm, confirm, disabled]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0) setBtnWidth(w);
  }, []);

  useEffect(() => {
    if (externalProgress !== null && externalProgress !== undefined) {
      progress.value = externalProgress;
      scale.value = externalProgress > 0 && !done && !reducedMotion && !disabled ? MOTION.pressScale : 1;
    }
  }, [externalProgress, done, progress, scale, disabled, reducedMotion]);

  const fillActive = !(done && doneFillHidden);
  const resolvedBg =
    done && doneFillHidden
      ? palette.isDark
        ? designAlpha(APP_COLORS.nightPanel, 0.84)
        : designAlpha(APP_COLORS.dayPanel, 0.88)
      : variant === 'cta'
        ? palette.brass
        : variant === 'warn'
          ? palette.isDark
            ? designAlpha(APP_COLORS.nightPanel, 0.84)
            : designAlpha(APP_COLORS.dayPanel, 0.90)
          : variant === 'glass'
            ? palette.glassFillTop
            : 'transparent';

  const resolvedBorderColor =
    done && doneFillHidden
      ? palette.controlBorder
      : variant === 'warn'
        ? designAlpha(palette.warn, 0.32)
        : variant === 'ghost'
          ? palette.controlBorder
          : variant === 'glass'
            ? palette.glassBorder
            : 'transparent';

  const resolvedFill =
    fillColor ??
    (variant === 'cta'
      ? designAlpha(APP_COLORS.white, 0.28)
      : variant === 'warn'
        ? designAlpha(palette.warn, 0.34)
        : designAlpha(palette.brass, 0.26));

  const resolvedTextColor =
    done && doneFillHidden
      ? palette.ink3
      : variant === 'cta'
        ? palette.on
        : variant === 'warn'
          ? palette.warn
          : palette.ink;

  const containerAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const fillAnimStyle = useAnimatedStyle(() => ({
    width: !fillActive ? 0 : btnWidth > 0 ? progress.value * btnWidth : `${Math.round(progress.value * 100)}%`,
  }));

  const webShadow: ViewStyle =
    Platform.OS === 'web' && variant === 'cta' && shadow
      ? ({
          boxShadow: holding
            ? `0 10px 28px -6px ${designAlpha(palette.brass, 0.85)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`
            : `0 6px 20px -6px ${designAlpha(palette.brass, 0.70)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
        } as unknown as ViewStyle)
      : variant === 'cta' && shadow
        ? {
            shadowColor: palette.brass,
            shadowOpacity: holding ? 0.55 : 0.38,
            shadowRadius: holding ? 14 : 10,
            shadowOffset: { width: 0, height: 6 },
          }
        : Platform.OS === 'web' && variant === 'warn'
          ? ({ backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as unknown as ViewStyle)
          : {};

  const displayLabel = done && doneLabel ? doneLabel : armed ? `再按确认：${label}` : label;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${label}，再次确认` : (done && doneLabel ? doneLabel : label)}
      accessibilityHint={armed ? ARMED_STATUS_TEXT : '长按执行，或点击、按回车或空格两次确认'}
      accessibilityState={{ disabled: disabled || done }}
      hitSlop={hitArea(height, hitSlop)}
      disabled={disabled || done}
      onFocus={() => setFocus(true)}
      onBlur={() => { setFocus(false); stopHold(); cancelArm(true); }}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      onPressIn={startHold}
      onPressOut={stopHold}
      onPress={handlePress}
      {...webKeyProps(handleKeyDown)}
      onLayout={onLayout}
    >
      <Animated.View
        style={[
          styles.base,
          {
            height,
            borderRadius,
            backgroundColor: resolvedBg,
            borderWidth: state === 'focus-visible' || armed ? 2 : state === 'hover' || variant !== 'cta' ? 1 : 0,
            borderColor: armed ? palette.brass
              : state === 'focus-visible' ? palette.ink
                : state === 'hover' ? palette.ink2 : resolvedBorderColor,
            opacity: disabled ? 0.45 : 1,
          },
          webShadow,
          style,
          containerAnimStyle,
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fill,
            { backgroundColor: resolvedFill },
            fillAnimStyle,
          ]}
        />
        <View style={[styles.content, { gap: contentGap }]}>
          {leading}
          <Text
            numberOfLines={1}
            style={[
              styles.label,
              {
                color: resolvedTextColor,
                fontFamily: FONT.sans,
                fontWeight: variant === 'cta' ? '600' : '500',
              },
              textStyle,
            ]}
          >
            {displayLabel}
          </Text>
          {trailing}
        </View>
        <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACE[6],
    position: 'relative',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    zIndex: 1,
  },
  label: {
    lineHeight: LEADING.control,
    fontSize: 14,
  },
});
