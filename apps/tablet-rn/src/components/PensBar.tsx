import { ActionPressable } from './ActionPressable';
import { targetFor } from '../theme/touch';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import type { InkTool, PenColorKey } from '../data/readerNotes';
import { SHAPE } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';
import { alpha as designAlpha, dur } from '../theme/design';
import { designTransition } from '../theme/designAnimation';
import { easingSpec } from '../theme/designEasing';
import { MotionView } from '../theme/cssMotion';
import { playSfx } from '../utils/sfx';
import { useNativePencilHistory } from '../utils/useNativePencilHistory';
import { type KeyDownEventLike, webKeyProps } from '../utils/webKeyboard';
import { AppIcon } from './AppIcon';
import { sliderA11y } from './webAria';
import { DesignGlowLayer } from './DesignOverlayLayers';
import { GlassSurface } from './GlassSurface';
import { StylusInkOverlay } from './StylusInkOverlay';

const MIN_WIDTH_RATIO = 0.1;
const MAX_WIDTH_RATIO = 1;
const WIDTH_STEP = 0.15;

const TOOL_LABELS: Record<Exclude<InkTool, 'off'>, string> = {
  pen: '钢笔',
  highlighter: '荧光笔',
  eraser: '橡皮擦',
};

const COLOR_LABELS: Record<PenColorKey, string> = {
  ink: '墨黑笔色',
  brass: '黄铜笔色',
  warn: '朱红笔色',
};

/**
 * 共享笔工具条（单页、书本双页、全屏放大三模式通用）：
 * 画笔 / 荧光笔 / 橡皮 / 颜色 / 粗细 / 撤销 / 重做。
 */
export function PensBar({
  pageNum,
  inkPage = pageNum,
  pageKey,
  onStartDrawing,
  testIdPrefix = 'pen',
}: {
  pageNum: number;
  inkPage?: number;
  pageKey: string;
  onStartDrawing?: () => void;
  testIdPrefix?: string;
}) {
  const app = useAppState();
  const palette = useTheme();
  const notes = app.readerNotes;
  const nativeAvailable = isNativePencilKitAvailable();
  const tools: Array<{ key: Exclude<InkTool, 'off'>; icon: 'pen' | 'hl' | 'eraser' }> = [
    { key: 'pen', icon: 'pen' },
    { key: 'highlighter', icon: 'hl' },
    { key: 'eraser', icon: 'eraser' },
  ];
  const colorSwatches: Array<{ key: PenColorKey; color: string }> = [
    { key: 'ink', color: palette.paperInk },
    { key: 'brass', color: palette.brass },
    { key: 'warn', color: palette.warn },
  ];
  const currentTool = notes?.tool ?? 'pen';
  const activeColor = notes?.penColorKey ?? 'ink';
  const widthRatio = notes?.penWidthRatio ?? 0.45;
  const [sliderFocused, setSliderFocused] = useState(false);
  const trackHeight = 52;
  const thumbBottom = Math.round(widthRatio * trackHeight);
  const { history: nativeHistory, refresh: refreshNativeHistory } = useNativePencilHistory(
    nativeAvailable,
    app.pencilSessionKey,
    app.pencilRoleKey,
    pageKey,
  );
  const canUndo = (notes?.canUndo?.(inkPage) ?? false) || (nativeAvailable && nativeHistory.canUndo);
  const canRedo = (notes?.canRedo?.(inkPage) ?? false) || (nativeAvailable && nativeHistory.canRedo);

  const toolMotion = designTransition(['backgroundColor', 'color', 'transform'], {
    duration: [dur('common.colorShift'), dur('common.colorShift'), dur('common.overshoot2380')],
    timingFunction: [
      easingSpec('common.colorShift'),
      easingSpec('common.colorShift'),
      easingSpec('common.overshoot2380'),
    ],
  });
  const boxShadowActive = `${palette.brass}47`;
  const toolGlowMotion = designTransition(['opacity'], {
    duration: dur('common.inOut300'),
    timingFunction: [easingSpec('common.inOut300')],
  });
  const dotMotion = designTransition(['transform', 'width', 'height', 'borderWidth', 'borderColor'], {
    duration: dur('common.tickGrow'),
    timingFunction: [easingSpec('common.tickGrow')],
  });
  const sliderHeightMotion = designTransition(['height'], {
    duration: dur('common.tickTint'),
    timingFunction: [easingSpec('common.tickTint')],
  });
  const sliderBottomMotion = designTransition(['bottom'], {
    duration: dur('common.tickTint'),
    timingFunction: [easingSpec('common.tickTint')],
  });

  const setClampedWidthRatio = (next: number) => {
    const clamped = Math.round(Math.max(MIN_WIDTH_RATIO, Math.min(MAX_WIDTH_RATIO, next)) * 100) / 100;
    notes?.setPenWidthRatio?.(clamped);
  };

  const stepWidth = (delta: -1 | 1) => {
    setClampedWidthRatio(widthRatio + delta * WIDTH_STEP);
  };

  const updateSliderFromY = (y: number) => {
    const ratio = Math.max(MIN_WIDTH_RATIO, Math.min(MAX_WIDTH_RATIO, 1 - y / trackHeight));
    notes?.setPenWidthRatio?.(ratio);
  };

  const handleSliderKeyDown = (e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (key === 'ArrowUp' || key === 'ArrowRight') {
      e.preventDefault?.();
      e.stopPropagation?.();
      stepWidth(1);
    } else if (key === 'ArrowDown' || key === 'ArrowLeft') {
      e.preventDefault?.();
      e.stopPropagation?.();
      stepWidth(-1);
    } else if (key === 'Home') {
      e.preventDefault?.();
      e.stopPropagation?.();
      setClampedWidthRatio(MIN_WIDTH_RATIO);
    } else if (key === 'End') {
      e.preventDefault?.();
      e.stopPropagation?.();
      setClampedWidthRatio(MAX_WIDTH_RATIO);
    }
  };

  return (
    <View style={styles.pensGlassShell}>
      <GlassSurface borderRadius={SHAPE.capsule} style={StyleSheet.absoluteFill}>
        <View />
      </GlassSurface>
      <View style={styles.pensInner}>
        {tools.map((t) => {
          const active = currentTool === t.key;
          return (
            <ActionPressable
              key={t.key}
              testID={`${testIdPrefix}-tool-${t.key}`}
              accessibilityRole="radio"
              accessibilityLabel={TOOL_LABELS[t.key]}
              accessibilityState={{ checked: active }}
              hitSlop={4}
              onPress={() => {
                playSfx('tap');
                onStartDrawing?.();
                if (notes?.tool !== t.key) {
                  notes?.selectTool?.(t.key);
                }
                if (nativeAvailable) app.setPencilToolPickerVisible?.(true);
              }}
              style={styles.penItemHit}
            >
              <MotionView
                style={[
                  styles.penItem,
                  {
                    backgroundColor: active ? palette.brass : 'transparent',
                    transform: active
                      ? [{ translateX: 12 }, { scale: 1.08 }]
                      : [{ translateX: 0 }, { scale: 1 }],
                    shadowColor: palette.brass,
                    shadowOpacity: active ? 0.45 : 0,
                    shadowRadius: 12,
                    shadowOffset: { width: 0, height: 4 },
                  },
                  toolMotion ?? null,
                ]}
              >
                <DesignGlowLayer
                  animation={null}
                  color={boxShadowActive}
                  borderRadius={SHAPE.pill}
                  spread={4}
                  style={[{ opacity: active ? 1 : 0 }, toolGlowMotion ?? null] as unknown as StyleProp<ViewStyle>}
                />
                <AppIcon
                  name={t.icon}
                  size={19}
                  color={active ? palette.on : palette.ink2}
                />
              </MotionView>
            </ActionPressable>
          );
        })}

        <View style={[styles.penHr, { backgroundColor: palette.line }]} />

        <View style={styles.penColors}>
          {colorSwatches.map((c) => {
            const active = activeColor === c.key;
            return (
              <ActionPressable
                key={c.key}
                testID={`${testIdPrefix}-color-${c.key}`}
                accessibilityRole="radio"
                accessibilityLabel={COLOR_LABELS[c.key]}
                accessibilityState={{ checked: active }}
                onPress={() => {
                  playSfx('tap');
                  notes?.setPenColorKey?.(c.key);
                }}
                style={styles.penColorHit}
              >
                <MotionView
                  style={[
                    styles.penColorRing,
                    active
                      ? Platform.OS === 'web'
                        ? ({
                            width: 24,
                            height: 24,
                            borderRadius: 12,
                            boxShadow: `0 0 0 2px ${palette.brass}`,
                            transform: [{ scale: 1.12 }],
                          } as unknown as Record<string, unknown>)
                        : {
                            width: 22,
                            height: 22,
                            borderRadius: 11,
                            borderWidth: 2,
                            borderColor: palette.brass,
                            transform: [{ scale: 1.12 }],
                          }
                      : { width: 24, height: 24, borderRadius: 12, transform: [{ scale: 1 }] },
                    dotMotion ?? null,
                  ]}
                >
                  <View
                    style={[
                      {
                        width: 14,
                        height: 14,
                        borderRadius: 7,
                        backgroundColor: c.color,
                      },
                      Platform.OS === 'web'
                        ? ({
                            boxShadow: `inset 0 0 0 1px ${designAlpha(palette.ink, 0.25)}`,
                          } as unknown as Record<string, unknown>)
                        : {
                            borderWidth: c.key === 'ink' && !active ? 1 : 0,
                            borderColor: designAlpha(palette.ink, 0.25),
                          },
                    ]}
                  />
                </MotionView>
              </ActionPressable>
            );
          })}
        </View>

        <View style={[styles.penHr, { backgroundColor: palette.line }]} />

        <View style={styles.penWidthGroup}>
          <ActionPressable
            testID={`${testIdPrefix}-width-inc`}
            accessibilityRole="button"
            accessibilityLabel="加粗笔迹"
            accessibilityState={{ disabled: widthRatio >= MAX_WIDTH_RATIO }}
            disabled={widthRatio >= MAX_WIDTH_RATIO}
            hitSlop={6}
            onPress={() => {
              playSfx('tap');
              stepWidth(1);
            }}
            style={styles.penStepperBtn}
          >
            <AppIcon name="plus" size={14} color={palette.ink2} />
          </ActionPressable>

          <Pressable
            testID={`${testIdPrefix}-width-slider`}
            accessible
            {...sliderA11y({
              min: 10,
              max: 100,
              now: Math.round(widthRatio * 100),
              text: `笔迹粗细 ${Math.round(widthRatio * 100)}%`,
            })}
            accessibilityLabel="笔迹粗细"
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(e) => {
              if (e.nativeEvent.actionName === 'increment') stepWidth(1);
              else if (e.nativeEvent.actionName === 'decrement') stepWidth(-1);
            }}
            onFocus={() => setSliderFocused(true)}
            onBlur={() => setSliderFocused(false)}
            {...webKeyProps(handleSliderKeyDown)}
            style={[
              styles.penSliderHit,
              sliderFocused && {
                borderWidth: 2,
                borderColor: palette.ink,
                borderRadius: 10,
              },
            ]}
          >
            <View
              testID={`${testIdPrefix}-width-slider-drag`}
              style={styles.penSliderDrag}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={(e) => updateSliderFromY(e.nativeEvent.locationY)}
              onResponderMove={(e) => updateSliderFromY(e.nativeEvent.locationY)}
            >
              <View
                pointerEvents="none"
                style={[
                  styles.penSliderTrack,
                  {
                    backgroundColor: designAlpha(palette.ink, 0.16),
                  },
                ]}
              >
                <MotionView
                  style={[
                    styles.penSliderFill,
                    { height: thumbBottom, backgroundColor: palette.brass },
                    sliderHeightMotion ?? null,
                  ]}
                />
                <MotionView
                  style={[
                    styles.penSliderThumb,
                    {
                      bottom: Math.max(-6, Math.min(trackHeight - 6, thumbBottom - 6)),
                      backgroundColor: palette.brass,
                      ...(Platform.OS === 'web'
                        ? ({ boxShadow: `0 2px 6px ${designAlpha(palette.ink, 0.35)}` } as unknown as Record<string, unknown>)
                        : null),
                    },
                    sliderBottomMotion ?? null,
                  ]}
                />
              </View>
            </View>
          </Pressable>

          <ActionPressable
            testID={`${testIdPrefix}-width-dec`}
            accessibilityRole="button"
            accessibilityLabel="调细笔迹"
            accessibilityState={{ disabled: widthRatio <= MIN_WIDTH_RATIO }}
            disabled={widthRatio <= MIN_WIDTH_RATIO}
            hitSlop={6}
            onPress={() => {
              playSfx('tap');
              stepWidth(-1);
            }}
            style={styles.penStepperBtn}
          >
            <View style={{ width: 10, height: 1.8, borderRadius: 1, backgroundColor: palette.ink2 }} />
          </ActionPressable>
        </View>

        <View style={[styles.penHr, { backgroundColor: palette.line }]} />

        <ActionPressable
          testID={`${testIdPrefix}-undo`}
          accessibilityRole="button"
          accessibilityLabel={`撤销第 ${pageNum} 页笔画`}
          hitSlop={4}
          onPress={() => {
            playSfx('tap');
            notes?.undoStroke?.(inkPage);
            if (nativeAvailable) {
              void PencilKitBridge.undo?.(pageKey)?.then(() => refreshNativeHistory());
            }
          }}
          style={[styles.penItem, !canUndo && { opacity: 0.65 }]}
        >
          <AppIcon name="undo" size={18} color={palette.ink2} />
        </ActionPressable>

        <ActionPressable
          testID={`${testIdPrefix}-redo`}
          accessibilityRole="button"
          accessibilityLabel={`重做第 ${pageNum} 页笔画`}
          hitSlop={4}
          onPress={() => {
            playSfx('tap');
            notes?.redoStroke?.(inkPage);
            if (nativeAvailable) {
              void PencilKitBridge.redo?.(pageKey)?.then(() => refreshNativeHistory());
            }
          }}
          style={[styles.penItem, !canRedo && { opacity: 0.65 }]}
        >
          <AppIcon name="redo" size={18} color={palette.ink2} />
        </ActionPressable>
      </View>
    </View>
  );
}

/**
 * 非 iPad PencilKit 环境的单页/书页手绘触摸捕获层。
 * 原生端仅响应触控笔（Apple Pencil / Stylus），笔一碰自动启用 pen 工具；Web 端支持鼠标绘制。
 */
export function FallbackInkPad({
  pageNum,
  width,
  height,
  onStrokeActivity,
  onPencilTouch,
}: {
  pageNum: number;
  width: number;
  height: number;
  onStrokeActivity?: (pageNum: number) => void;
  onPencilTouch?: () => void;
}) {
  const app = useAppState();
  const notesObj = app.readerNotes;
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  return (
    <StylusInkOverlay
      testID={`fallback-ink-pad-${pageNum}`}
      allowWebMouse
      onStrokeStart={(x, y) => {
        onStrokeActivity?.(pageNum);
        if ((notesObj?.tool ?? 'off') === 'off') {
          notesObj?.selectTool?.('pen');
          onPencilTouch?.();
        }
        notesObj?.beginStroke?.(pageNum, x, y, w, h);
      }}
      onStrokeMove={(x, y) => notesObj?.extendStroke?.(x, y, w, h)}
      onStrokeHold={() => notesObj?.straightenDraft?.()}
      onStrokeEnd={(straighten) => notesObj?.endStroke?.(straighten)}
      onStrokeCancel={() => notesObj?.cancelStroke?.()}
    />
  );
}

const styles = StyleSheet.create({
  pensGlassShell: {
    width: SHAPE.rail,
    paddingVertical: 12,
    alignItems: 'center',
    overflow: 'visible',
    position: 'relative',
  },
  pensInner: {
    gap: 8,
    alignItems: 'center',
    overflow: 'visible',
  },
  penItemHit: {
    width: SHAPE.touch,
    height: SHAPE.touch,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penItem: {
    width: SHAPE.touch,
    height: SHAPE.touch,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penHr: {
    width: 28,
    height: 1,
    marginVertical: 2,
  },
  penColors: {
    gap: 0,
    alignItems: 'center',
    paddingVertical: 2,
  },
  penColorHit: {
    width: targetFor(Platform.OS),
    height: targetFor(Platform.OS),
    alignItems: 'center',
    justifyContent: 'center',
  },
  penColorRing: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  penWidthGroup: {
    alignItems: 'center',
    gap: 4,
  },
  penStepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penSliderHit: {
    width: targetFor(Platform.OS),
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 0,
  },
  penSliderDrag: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  penSliderTrack: {
    width: 3,
    height: 52,
    borderRadius: 1.5,
    position: 'relative',
  },
  penSliderFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 1.5,
  },
  penSliderThumb: {
    position: 'absolute',
    left: -4.5,
    width: 12,
    height: 12,
    borderRadius: 6,
  },
});
