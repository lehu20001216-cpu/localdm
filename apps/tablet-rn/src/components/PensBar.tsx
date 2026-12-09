import React, { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import type { InkTool, PenColorKey } from '../data/readerNotes';
import { useTheme } from '../theme/ThemeContext';
import { alpha as designAlpha, dur } from '../theme/design';
import { designTransition } from '../theme/designAnimation';
import { easingSpec } from '../theme/designEasing';
import { MotionView } from '../theme/cssMotion';
import { playSfx } from '../utils/sfx';
import { AppIcon } from './AppIcon';
import { DesignGlowLayer } from './DesignOverlayLayers';
import { GlassSurface } from './GlassSurface';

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
  pageKey,
  onStartDrawing,
  testIdPrefix = 'pen',
}: {
  pageNum: number;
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
  const trackHeight = 52;
  const thumbBottom = Math.round(widthRatio * trackHeight);
  const canUndo = notes?.canUndo?.(pageNum) ?? false;
  const canRedo = notes?.canRedo?.(pageNum) ?? false;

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

  const updateSliderFromY = (y: number) => {
    const ratio = Math.max(0.1, Math.min(1, 1 - y / trackHeight));
    notes?.setPenWidthRatio?.(ratio);
  };

  return (
    <View style={styles.pensGlassShell}>
      <GlassSurface borderRadius={31} style={StyleSheet.absoluteFill}>
        <View />
      </GlassSurface>
      <View style={styles.pensInner}>
        {tools.map((t) => {
          const active = currentTool === t.key;
          return (
            <Pressable
              key={t.key}
              testID={`${testIdPrefix}-tool-${t.key}`}
              accessibilityRole="button"
              accessibilityLabel={TOOL_LABELS[t.key]}
              accessibilityState={{ selected: active }}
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
                  borderRadius={20}
                  spread={4}
                  style={[{ opacity: active ? 1 : 0 }, toolGlowMotion ?? null] as unknown as StyleProp<ViewStyle>}
                />
                <AppIcon
                  name={t.icon}
                  size={19}
                  color={active ? palette.on : palette.ink2}
                />
              </MotionView>
            </Pressable>
          );
        })}

        <View style={[styles.penHr, { backgroundColor: palette.line }]} />

        <View style={styles.penColors}>
          {colorSwatches.map((c) => {
            const active = activeColor === c.key;
            return (
              <Pressable
                key={c.key}
                testID={`${testIdPrefix}-color-${c.key}`}
                accessibilityRole="button"
                accessibilityLabel={COLOR_LABELS[c.key]}
                accessibilityState={{ selected: active }}
                hitSlop={10}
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
                      : { width: 24, height: 24, borderRadius: 12 },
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
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.penHr, { backgroundColor: palette.line }]} />

        <View
          style={styles.penSliderHit}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={(e) => updateSliderFromY(e.nativeEvent.locationY)}
          onResponderMove={(e) => updateSliderFromY(e.nativeEvent.locationY)}
        >
          <View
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

        <View style={[styles.penHr, { backgroundColor: palette.line }]} />

        <Pressable
          testID={`${testIdPrefix}-undo`}
          accessibilityRole="button"
          accessibilityLabel={`撤销第 ${pageNum} 页笔画`}
          hitSlop={4}
          onPress={() => {
            playSfx('tap');
            notes?.undoStroke?.(pageNum);
            void PencilKitBridge.undo(pageKey);
          }}
          style={[styles.penItem, !canUndo && { opacity: 0.65 }]}
        >
          <AppIcon name="undo" size={18} color={palette.ink2} />
        </Pressable>

        <Pressable
          testID={`${testIdPrefix}-redo`}
          accessibilityRole="button"
          accessibilityLabel={`重做第 ${pageNum} 页笔画`}
          hitSlop={4}
          onPress={() => {
            playSfx('tap');
            notes?.redoStroke?.(pageNum);
            void PencilKitBridge.redo(pageKey);
          }}
          style={[styles.penItem, !canRedo && { opacity: 0.65 }]}
        >
          <AppIcon name="redo" size={18} color={palette.ink2} />
        </Pressable>
      </View>
    </View>
  );
}

/**
 * 非 iPad PencilKit 环境的单页/书页手绘触摸捕获层。
 */
export function FallbackInkPad({
  pageNum,
  width,
  height,
  onStrokeActivity,
}: {
  pageNum: number;
  width: number;
  height: number;
  onStrokeActivity?: (pageNum: number) => void;
}) {
  const app = useAppState();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inkRef = useRef<any>(null);
  const [, setLocalInkTick] = useState(0);
  const notesObj = app.readerNotes;

  const resolveXY = (evt: { nativeEvent?: { locationX?: number; locationY?: number; pageX?: number; pageY?: number } }) => {
    const ne = evt?.nativeEvent;
    if (Platform.OS === 'web' && typeof ne?.pageX === 'number' && typeof ne?.pageY === 'number') {
      const el = inkRef.current as unknown as {
        getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
      } | null;
      const r = el?.getBoundingClientRect?.();
      if (r && r.width > 0 && r.height > 0) {
        return { x: ne.pageX - r.left, y: ne.pageY - r.top, w: r.width, h: r.height };
      }
    }
    return { x: ne?.locationX ?? 0, y: ne?.locationY ?? 0, w: Math.max(1, width), h: Math.max(1, height) };
  };

  return (
    <View
      ref={inkRef}
      testID={`fallback-ink-pad-${pageNum}`}
      pointerEvents="auto"
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        onStrokeActivity?.(pageNum);
        const pt = resolveXY(e);
        notesObj?.beginStroke?.(pageNum, pt.x, pt.y, pt.w, pt.h);
        setLocalInkTick((v) => v + 1);
      }}
      onResponderMove={(e) => {
        const pt = resolveXY(e);
        if (notesObj?.tool === 'eraser') {
          notesObj.eraseNear?.(pageNum, {
            x: Math.min(1, Math.max(0, pt.x / pt.w)),
            y: Math.min(1, Math.max(0, pt.y / pt.h)),
          });
        } else {
          notesObj?.extendStroke?.(pt.x, pt.y, pt.w, pt.h);
        }
        setLocalInkTick((v) => v + 1);
      }}
      onResponderRelease={() => {
        notesObj?.endStroke?.();
        setLocalInkTick((v) => v + 1);
      }}
      style={StyleSheet.absoluteFill}
    />
  );
}

const styles = StyleSheet.create({
  pensGlassShell: {
    width: 62,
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
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penItem: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penHr: {
    width: 26,
    height: 1,
    marginVertical: 2,
  },
  penColors: {
    gap: 8,
    alignItems: 'center',
    paddingVertical: 2,
  },
  penColorHit: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  penColorRing: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  penSliderHit: {
    width: 30,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 0,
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
