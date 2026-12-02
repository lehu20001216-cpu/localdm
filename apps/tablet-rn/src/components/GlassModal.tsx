import React, { useEffect } from 'react';
import { useAndroidBack } from './androidSystemUi';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { GlassSurface } from './GlassSurface';
import { useTheme } from '../theme/ThemeContext';
import { MOTION, SHAPE } from '../theme/tokens';

/**
 * 统一玻璃模态容器：sheet（底部弹出抽屉）或 dialog（居中二次确认框）。
 * 动效遵循 gen6.py：抽屉弹出回弹曲线，背景遮罩淡入。
 */
export function GlassModal({
  visible,
  onClose,
  variant = 'sheet',
  children,
}: {
  visible: boolean;
  onClose: () => void;
  variant?: 'sheet' | 'dialog';
  children: React.ReactNode;
}) {
  const palette = useTheme();
  useAndroidBack(100, visible, () => { onClose(); return true; });
  const progress = useSharedValue(0);
  const dragY = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      dragY.value = 0;
      progress.value = withSpring(1, MOTION.springConfig);
    } else {
      progress.value = withTiming(0, { duration: 180, easing: MOTION.easeIos });
    }
  }, [visible, progress, dragY]);

  const sheetPan = Gesture.Pan()
    .activeOffsetY(14)
    .failOffsetY(-10)
    .onUpdate((e) => {
      'worklet';
      dragY.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      'worklet';
      if (e.translationY > 72 || e.velocityY > 500) {
        dragY.value = withTiming(420, { duration: 160, easing: MOTION.easeIos });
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
    opacity: Math.min(1, progress.value * 1.4),
  }));

  const dialogAnim = useAnimatedStyle(() => ({
    transform: [{ scale: 0.92 + 0.08 * progress.value }],
    opacity: progress.value,
  }));

  if (!visible) return null;

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <Animated.View style={[styles.dim, { backgroundColor: palette.scrim }, dimStyle]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={variant === 'sheet' ? styles.sheetHost : styles.dialogHost}
        pointerEvents="box-none"
      >
        {variant === 'sheet' ? (
          <GestureDetector gesture={sheetPan}>
            <Animated.View style={[styles.sheetBox, sheetAnim]}>
              <GlassSurface
                borderRadius={SHAPE.sheet}
                style={[
                  styles.sheetGlass,
                  {
                    backgroundColor: palette.isDark
                      ? 'rgba(26, 10, 14, 0.72)'
                      : 'rgba(255, 250, 244, 0.82)',
                  },
                ]}
              >
                <View style={styles.sheetInner}>
                  <View style={{ paddingVertical: 8, marginTop: -8, alignItems: 'center' }}>
                    <View style={[styles.handle, { backgroundColor: palette.line, marginBottom: 4 }]} />
                  </View>
                  {children}
                </View>
              </GlassSurface>
            </Animated.View>
          </GestureDetector>
        ) : (
          <Animated.View style={[styles.dialogBox, dialogAnim]}>
            <GlassSurface
              borderRadius={SHAPE.dialog}
              style={[
                styles.dialogGlass,
                {
                  backgroundColor: palette.isDark
                    ? 'rgba(26, 10, 14, 0.78)'
                    : 'rgba(255, 250, 244, 0.88)',
                },
              ]}
            >
              <View style={styles.dialogInner}>{children}</View>
            </GlassSurface>
          </Animated.View>
        )}
      </KeyboardAvoidingView>
    </View>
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
    zIndex: 40,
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
    paddingHorizontal: 28,
    paddingTop: 10,
    paddingBottom: 28,
  },
  handle: {
    width: 44,
    height: 5,
    borderRadius: 3,
    alignSelf: 'center',
    marginBottom: 14,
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
    padding: 26,
  },
});
