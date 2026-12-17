import React, { useEffect, useState } from 'react';
import { useAndroidBack } from './androidSystemUi';
import { AccessibilityInfo, KeyboardAvoidingView, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AndroidLiquidGlass } from './AndroidLiquidGlass';
import { GlassSurface } from './GlassSurface';
import { WebDialogContainer } from './WebDialogContainer';
import { WEB_NON_FOCUSABLE_PROPS } from './webAria';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { MOTION, SHAPE } from '../theme/tokens';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';

/**
 * 统一玻璃模态容器：sheet（底部弹出抽屉）或 dialog（居中二次确认框）。
 * 动效遵循 gen6.py：抽屉弹出回弹曲线，背景遮罩淡入。
 */
export function GlassModal({
  visible,
  onClose,
  variant = 'sheet',
  dialogMaxWidth,
  sheetMaxWidth,
  sheetBottom = 0,
  sheetHeight,
  transparentDim = false,
  dimBackground, dimBlurPx = 18, blurDim = false,
  hideHandle = false,
  sheetRoundAll = false,
  sheetInnerStyle,
  handleStyle,
  sheetStyle,
  accessibilityLabel = '弹窗',
  dismissible = true,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  variant?: 'sheet' | 'dialog';
  dialogMaxWidth?: number;
  sheetMaxWidth?: number;
  sheetBottom?: number;
  /** 固定抽屉高度（设计稿用 top/bottom 夹出的定高面板时使用，如 `#t7s2 .sheet{top:96px;bottom:24px}`）。 */
  sheetHeight?: number;
  transparentDim?: boolean;
  dimBackground?: string; dimBlurPx?: number; blurDim?: boolean;
  hideHandle?: boolean;
  sheetRoundAll?: boolean;
  sheetInnerStyle?: StyleProp<ViewStyle>;
  handleStyle?: StyleProp<ViewStyle>;
  sheetStyle?: unknown;
  accessibilityLabel?: string;
  dismissible?: boolean;
  children: React.ReactNode;
}) {
  const palette = useTheme();
  const app = useAppState();
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let active = true;
    let changed = false;
    if (typeof AccessibilityInfo?.isReduceTransparencyEnabled === 'function') {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((enabled) => {
          if (active && !changed) setReduceTransparency(Boolean(enabled));
        })
        .catch(() => {});
    }
    const sub =
      typeof AccessibilityInfo?.addEventListener === 'function'
        ? AccessibilityInfo.addEventListener('reduceTransparencyChanged', (enabled) => {
            changed = true;
            if (active) setReduceTransparency(Boolean(enabled));
          })
        : null;
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  useAndroidBack(100, visible, () => { onClose(); return true; });
  const progress = useSharedValue(0);
  const dragY = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      dragY.value = 0;
      progress.value = withTiming(1, timing('common.sheetRise'));
    } else {
      progress.value = withTiming(0, timing('common.stackOut'));
    }
  }, [visible, progress, dragY]);

  const sheetPan = Gesture.Pan()
    .activeOffsetY(14)
    .failOffsetY(-10)
    .onUpdate((e) => {
      'worklet';
      dragY.value = Math.max(0, e.translationY);
    })
    .onEnd((e, success) => {
      'worklet';
      if (success !== false && (e.translationY > 72 || e.velocityY > 500)) {
        dragY.value = withTiming(420, timing('common.fadeFast'));
        runOnJS(onClose)();
      } else {
        dragY.value = withSpring(0, MOTION.springConfig);
      }
    });

  const dimStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
  }));

  const sheetAnim = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - progress.value) * 420 + dragY.value }],
    ...(Platform.OS === 'web' ? { opacity: Math.min(1, progress.value * 1.4) } : null),
  }));

  const dialogAnim = useAnimatedStyle(() => ({
    transform:
      Platform.OS === 'web'
        ? [{ scale: 0.92 + 0.08 * progress.value }]
        : [{ translateY: (1 - progress.value) * 24 }, { scale: 0.96 + 0.04 * progress.value }],
    ...(Platform.OS === 'web' ? { opacity: progress.value } : null),
  }));

  if (!visible) return null;

  const androidGlassPref = reduceTransparency ? 'solid' : app.glassStyle;
  const useAndroidBlurVeil =
    Platform.OS === 'android' &&
    blurDim &&
    !transparentDim &&
    !dimBackground &&
    androidGlassPref !== 'solid';

  return (
    <WebDialogContainer
      visible={visible}
      onClose={onClose}
      dismissible={dismissible}
      accessibilityLabel={accessibilityLabel}
      style={styles.overlay}
      pointerEvents="box-none"
    >
      <Animated.View
        testID="glass-modal-dim"
        style={[
          styles.dim,
          {
            backgroundColor: transparentDim || useAndroidBlurVeil
              ? 'transparent'
              : dimBackground ? dimBackground : blurDim
                ? palette.isDark
                  ? designAlpha(APP_COLORS.nightDeep, 0.56)
                  : designAlpha(COLORS.day.bg, 0.28)
                : palette.shade,
          },
          blurDim && Platform.OS === 'web'
            ? ({
                backdropFilter: `blur(${dimBlurPx}px)`,
                WebkitBackdropFilter: `blur(${dimBlurPx}px)`,
              } as unknown as Record<string, unknown>)
            : null,
          dimStyle,
        ]}
      >
        {useAndroidBlurVeil ? (
          <AndroidLiquidGlass
            dark={palette.isDark}
            variant={androidGlassPref}
            role="veil"
            baseColor={palette.isDark ? APP_COLORS.nightDeep : COLORS.day.bg}
            veilOpacity={palette.isDark ? 0.56 : 0.28}
            showRim={false}
            reduceTransparency={reduceTransparency}
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭弹窗"
          {...WEB_NON_FOCUSABLE_PROPS}
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
      </Animated.View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={variant === 'sheet' ? styles.sheetHost : styles.dialogHost}
        pointerEvents="box-none"
      >
        {variant === 'sheet' ? (
          <GestureDetector gesture={sheetPan}>
            <Animated.View
              style={[
                styles.sheetBox,
                sheetMaxWidth ? { maxWidth: sheetMaxWidth } : null,
                sheetBottom > 0 ? { marginBottom: sheetBottom } : null,
                sheetHeight ? { height: sheetHeight } : null,
                sheetAnim,
                sheetStyle as Record<string, unknown>,
              ]}
            >
              <GlassSurface
                borderRadius={SHAPE.sheet}
                surfaceRole="modal"
                style={[
                  styles.sheetGlass,
                  sheetRoundAll ? { borderBottomLeftRadius: SHAPE.sheet, borderBottomRightRadius: SHAPE.sheet } : null,
                  sheetHeight ? { flex: 1 } : null,
                ]}
              >
                <View style={[styles.sheetInner, hideHandle ? { paddingTop: 24, paddingBottom: 24 } : null, sheetHeight ? { flex: 1 } : null, sheetInnerStyle]}>
                  {!hideHandle ? (
                    <View style={handleStyle ? { alignItems: 'center' } : { paddingVertical: 8, marginTop: -8, alignItems: 'center' }}>
                      <View style={[styles.handle, { backgroundColor: palette.line, marginBottom: 4 }, handleStyle]} />
                    </View>
                  ) : null}
                  {children}
                </View>
              </GlassSurface>
            </Animated.View>
          </GestureDetector>
        ) : (
          <Animated.View
            style={[
              styles.dialogBox,
              dialogMaxWidth ? { maxWidth: dialogMaxWidth } : null,
              dialogAnim,
            ]}
          >
            <GlassSurface
              borderRadius={SHAPE.dialog}
              surfaceRole="modal"
              style={styles.dialogGlass}
            >
              <View style={styles.dialogInner}>{children}</View>
            </GlassSurface>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
    </WebDialogContainer>
  );
}

const ABS_FILL = {
  position: 'absolute' as const,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
};

const styles = StyleSheet.create({
  overlay: {
    ...ABS_FILL,
    zIndex: 80,
  },
  dim: {
    ...ABS_FILL,
  },
  sheetHost: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheetBox: {
    width: '100%',
    maxWidth: 720,
  },
  sheetGlass: {
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  sheetInner: {
    paddingHorizontal: SHAPE.sheetPad,
    paddingTop: SPACE[2],
    paddingBottom: SHAPE.sheetPad,
  },
  handle: {
    width: 44,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    marginBottom: SPACE[4],
  },
  dialogHost: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  dialogBox: {
    width: '100%',
    maxWidth: 440,
  },
  dialogGlass: {},
  dialogInner: {
    padding: SHAPE.dialogPad,
  },
});
