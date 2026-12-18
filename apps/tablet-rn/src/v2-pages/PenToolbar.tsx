import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import Svg, { Polyline } from 'react-native-svg';
import { AndroidLiquidGlass } from '../components/AndroidLiquidGlass';
import { useAndroidBack } from '../components/androidSystemUi';
import { straightenStrokePoints } from '../data/readerNotes';
import { APP_MOTION } from '../theme/appMotion';
import { type KeyDownEventLike, Rise, V2Pressable, webKeyProps } from '../v2/kit';
import { V2_PEN, fade, mix, useV2 } from '../v2/theme';
import { ExtraIconButton } from './icons';

export type PenTool = 'pen' | 'hl' | 'rub';
export type PenColorId = 'ink' | 'brass' | 'red';

export interface InkStroke {
  id: string;
  color: string;
  highlighter: boolean;
  /** 归一化坐标 `[0..100, 0..141.4]`，对应 viewBox `0 0 100 141.4` */
  points: Array<[number, number]>;
  /** 可选归一化笔宽（对应 viewBox 宽 100） */
  width?: number;
  /** 是否触发按住变直线 */
  straightened?: boolean;
}

export const PEN_COLORS: ReadonlyArray<{ id: PenColorId; label: string; color: string }> = [
  { id: 'ink', label: '墨黑', color: V2_PEN.ink },
  { id: 'brass', label: '黄铜', color: V2_PEN.brass },
  { id: 'red', label: '朱红', color: V2_PEN.red },
];

const STYLUS_POINTER_TYPE = PointerType?.STYLUS ?? 1;
const TOUCH_POINTER_TYPE = PointerType?.TOUCH ?? 0;
const WEB_PEN_BLUR = { backdropFilter: 'blur(24px)' } as object;
const MIN_WIDTH_RATIO = 0.1;
const MAX_WIDTH_RATIO = 1;
const DEFAULT_WIDTH_RATIO = 0.45;
const WIDTH_STEP = 0.15;
const SLIDER_TRACK_HEIGHT = 56;
const SLIDER_VERTICAL_INSET = 4;
const STRAIGHTEN_HOLD_MS = 450;
const STRAIGHTEN_HOLD_SLOP = 4;
const STRAIGHTEN_MIN_LENGTH = 16;

export function computeInkStrokeWidth(penWidthRatio: number, highlighter: boolean): number {
  const clamped = Math.max(MIN_WIDTH_RATIO, Math.min(MAX_WIDTH_RATIO, penWidthRatio));
  const base = (0.0032 + clamped * 0.0068) * VIEW_W;
  return highlighter ? base * 7.0 : base;
}

/**
 * 写入门槛纯函数：手写笔始终可写；手指仅在开启「手指书写」时可写；
 * 网页预览中打开「笔」或开启「手指书写」后允许鼠标代笔。
 */
export function shouldCaptureInk(
  pointerType: string | undefined,
  fingerWriting: boolean,
  penBarOpen: boolean,
  isWeb: boolean,
): boolean {
  'worklet';
  if (pointerType === 'pen') return true;
  if (pointerType === 'touch') return fingerWriting;
  if (isWeb && pointerType === 'mouse') return penBarOpen || fingerWriting;
  return fingerWriting || (isWeb && penBarOpen);
}

export interface PenToolbarProps {
  visible: boolean;
  tool: PenTool;
  color: string;
  penWidthRatio?: number;
  canUndo: boolean;
  canRedo: boolean;
  onChangeTool: (tool: PenTool) => void;
  onChangeColor: (color: string) => void;
  onChangePenWidthRatio?: (ratio: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClose?: () => void;
}

/** 悬浮画笔工具条（对应设计稿 .pen）：钢笔/荧光笔/橡皮擦、三色圆点、笔画粗细滑块、撤销/重做。 */
export function PenToolbar(p: PenToolbarProps) {
  const { c, dark, glass, dt, dr, reduced } = useV2();
  const [sliderFocused, setSliderFocused] = useState(false);
  useAndroidBack(50, Boolean(p.visible && p.onClose), () => {
    p.onClose?.();
    return true;
  });
  if (!p.visible) return null;

  const androidGlass = Platform.OS === 'android' && glass !== 'solid';
  const tools: ReadonlyArray<{ key: PenTool; icon: 'pen' | 'hl' | 'rub'; label: string }> = [
    { key: 'pen', icon: 'pen', label: '钢笔' },
    { key: 'hl', icon: 'hl', label: '荧光笔' },
    { key: 'rub', icon: 'rub', label: '橡皮擦' },
  ];

  const widthRatio = Math.max(
    MIN_WIDTH_RATIO,
    Math.min(MAX_WIDTH_RATIO, p.penWidthRatio ?? DEFAULT_WIDTH_RATIO),
  );
  const thumbBottom = Math.round(widthRatio * SLIDER_TRACK_HEIGHT);

  const setClampedWidthRatio = (next: number) => {
    const clamped = Math.round(Math.max(MIN_WIDTH_RATIO, Math.min(MAX_WIDTH_RATIO, next)) * 100) / 100;
    p.onChangePenWidthRatio?.(clamped);
  };

  const stepWidth = (delta: -1 | 1) => {
    setClampedWidthRatio(widthRatio + delta * WIDTH_STEP);
  };

  const updateSliderFromY = (y: number) => {
    const ratio = Math.max(
      MIN_WIDTH_RATIO,
      Math.min(MAX_WIDTH_RATIO, 1 - (y - SLIDER_VERTICAL_INSET) / SLIDER_TRACK_HEIGHT),
    );
    setClampedWidthRatio(ratio);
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
    <View testID="pen-toolbar" pointerEvents="box-none" style={[styles.wrap, { top: 86 + dt, right: 30 + dr }]}>
      <Rise
        from={18}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.pill,
          {
            backgroundColor: androidGlass ? 'transparent' : glass === 'solid' && Platform.OS === 'android' ? c.pop : mix(c.pop, 0.92),
            boxShadow: `0 20px 50px ${fade(0.4)}, 0 0 0 1px ${c.hair}`,
          },
          Platform.OS === 'android' ? { overflow: 'hidden' as const } : null,
          Platform.OS === 'web' ? (WEB_PEN_BLUR as ViewStyle) : null,
        ]}
      >
        {androidGlass && (
          <AndroidLiquidGlass
            dark={dark}
            variant={glass}
            role="toolbar"
            borderRadius={34}
            baseColor={c.pop}
            solidColor={c.pop}
            reduced={reduced}
          />
        )}
        {tools.map(item => (
          <ExtraIconButton
            key={item.key}
            testID={`pen-tool-${item.key}`}
            icon={item.icon}
            label={item.label}
            on={p.tool === item.key}
            onPress={() => p.onChangeTool(item.key)}
          />
        ))}
        {PEN_COLORS.map(col => {
          const swatchColor = c.pen[col.id];
          const active = p.color === col.color || p.color === swatchColor;
          return (
            <V2Pressable
              key={col.id}
              testID={`pen-color-${col.id}`}
              feedback="scale"
              accessibilityRole="radio"
              accessibilityLabel={col.label}
              accessibilityState={{ checked: active }}
              onPress={() => p.onChangeColor(col.color)}
              style={styles.colorBtn}
            >
              <View
                style={{
                  width: active ? 32 : 24,
                  height: active ? 32 : 24,
                  borderRadius: active ? 16 : 12,
                  backgroundColor: swatchColor,
                  boxShadow: active
                    ? `0 0 0 3px ${c.pop}, 0 0 0 5px ${swatchColor}`
                    : `0 0 0 1.5px ${c.ink3}`,
                }}
              />
            </V2Pressable>
          );
        })}
        {p.onChangePenWidthRatio && (
          <View style={styles.widthGroup}>
            <View style={[styles.divider, { backgroundColor: c.hair }]} />
            <V2Pressable
              testID="pen-width-inc"
              feedback="scale"
              accessibilityRole="button"
              accessibilityLabel="加粗笔画"
              accessibilityState={{ disabled: widthRatio >= MAX_WIDTH_RATIO }}
              disabled={widthRatio >= MAX_WIDTH_RATIO}
              hitSlop={6}
              onPress={() => stepWidth(1)}
              style={[styles.widthStepBtn, widthRatio >= MAX_WIDTH_RATIO && { opacity: 0.35 }]}
            >
              <View style={styles.plusWrap}>
                <View style={[styles.plusBarH, { backgroundColor: c.ink2 }]} />
                <View style={[styles.plusBarV, { backgroundColor: c.ink2 }]} />
              </View>
            </V2Pressable>
            <Pressable
              testID="pen-width-slider"
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="笔画粗细"
              accessibilityValue={{ min: 10, max: 100, now: Math.round(widthRatio * 100) }}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={e => {
                if (e.nativeEvent.actionName === 'increment') stepWidth(1);
                else if (e.nativeEvent.actionName === 'decrement') stepWidth(-1);
              }}
              onFocus={() => setSliderFocused(true)}
              onBlur={() => setSliderFocused(false)}
              {...webKeyProps(handleSliderKeyDown)}
              style={[
                styles.widthSliderHit,
                sliderFocused && { borderWidth: 2, borderColor: c.acc, borderRadius: 10 },
              ]}
            >
              <View
                testID="pen-width-slider-drag"
                style={styles.widthSliderDrag}
                onStartShouldSetResponder={() => true}
                onMoveShouldSetResponder={() => true}
                onResponderGrant={e => updateSliderFromY(e.nativeEvent.locationY)}
                onResponderMove={e => updateSliderFromY(e.nativeEvent.locationY)}
              >
                <View pointerEvents="none" style={[styles.widthTrack, { backgroundColor: c.hair }]}>
                  <View
                    style={[
                      styles.widthFill,
                      { height: thumbBottom, backgroundColor: c.acc },
                    ]}
                  />
                  <View
                    style={[
                      styles.widthThumb,
                      {
                        bottom: Math.max(-6, Math.min(SLIDER_TRACK_HEIGHT - 6, thumbBottom - 6)),
                        backgroundColor: c.acc,
                      },
                    ]}
                  />
                </View>
              </View>
            </Pressable>
            <V2Pressable
              testID="pen-width-dec"
              feedback="scale"
              accessibilityRole="button"
              accessibilityLabel="调细笔画"
              accessibilityState={{ disabled: widthRatio <= MIN_WIDTH_RATIO }}
              disabled={widthRatio <= MIN_WIDTH_RATIO}
              hitSlop={6}
              onPress={() => stepWidth(-1)}
              style={[styles.widthStepBtn, widthRatio <= MIN_WIDTH_RATIO && { opacity: 0.35 }]}
            >
              <View style={[styles.plusBarH, { backgroundColor: c.ink2 }]} />
            </V2Pressable>
            <View style={[styles.divider, { backgroundColor: c.hair }]} />
          </View>
        )}
        <ExtraIconButton
          testID="pen-undo"
          icon="undo"
          label="撤销"
          disabled={!p.canUndo}
          accessibilityState={{ disabled: !p.canUndo }}
          onPress={() => {
            if (p.canUndo) p.onUndo();
          }}
        />
        <ExtraIconButton
          testID="pen-redo"
          icon="redo"
          label="重做"
          disabled={!p.canRedo}
          accessibilityState={{ disabled: !p.canRedo }}
          onPress={() => {
            if (p.canRedo) p.onRedo();
          }}
        />
      </Rise>
    </View>
  );
}

export interface InkCanvasOverlayProps {
  strokes: readonly InkStroke[];
  tool: PenTool;
  color: string;
  penWidthRatio?: number;
  penBarOpen: boolean;
  fingerWriting: boolean;
  enabled: boolean;
  darkPaper?: boolean;
  onCommitStroke?: (stroke: InkStroke) => void;
  onEraseAt?: (pt: [number, number]) => void;
  onStylusActivate?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

const VIEW_W = 100;
const VIEW_H = 141.4;

export function normalizeInkPoint(
  x: number,
  y: number,
  width: number,
  height: number,
): [number, number] {
  'worklet';
  return [
    Math.max(0, Math.min(VIEW_W, (x / Math.max(1, width)) * VIEW_W)),
    Math.max(0, Math.min(VIEW_H, (y / Math.max(1, height)) * VIEW_H)),
  ];
}

function encodePoints(points: readonly [number, number][]): string {
  return points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

type StraightenHoldState = {
  startX: number;
  startY: number;
  anchorX: number;
  anchorY: number;
  straight: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

/** 纸面矢量墨迹层（对应设计稿 .ink）：笔随时写，手指需开「手指书写」，支持按住变直线与双指撤销/三指重做。 */
export function InkCanvasOverlay({
  strokes,
  tool,
  color,
  penWidthRatio,
  penBarOpen,
  fingerWriting,
  enabled,
  darkPaper = false,
  onCommitStroke,
  onEraseAt,
  onStylusActivate,
  onUndo,
  onRedo,
}: InkCanvasOverlayProps) {
  const { c } = useV2();
  const [draft, setDraft] = useState<InkStroke | null>(null);
  const [size, setSize] = useState({ w: 461, h: 652 });
  const draftRef = useRef<InkStroke | null>(null);
  const holdRef = useRef<StraightenHoldState | null>(null);
  const activeWebPointer = useRef<number | null>(null);
  const stylusDownSV = useSharedValue(0);
  const activeStylusIdsSV = useSharedValue<number[]>([]);
  const latest = useRef({
    tool,
    color,
    penWidthRatio,
    penBarOpen,
    fingerWriting,
    onCommitStroke,
    onEraseAt,
    onStylusActivate,
    onUndo,
    onRedo,
  });
  latest.current = {
    tool,
    color,
    penWidthRatio,
    penBarOpen,
    fingerWriting,
    onCommitStroke,
    onEraseAt,
    onStylusActivate,
    onUndo,
    onRedo,
  };
  const canvasW = size.w;
  const canvasH = size.h;

  const clearHoldTimer = () => {
    if (holdRef.current?.timer !== undefined) {
      clearTimeout(holdRef.current.timer);
      holdRef.current.timer = undefined;
    }
  };

  useEffect(() => {
    if (!enabled) {
      activeStylusIdsSV.value = [];
      stylusDownSV.value = 0;
    }
  }, [enabled, activeStylusIdsSV, stylusDownSV]);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      holdRef.current = null;
    };
  }, []);

  const beginPoint = (rawX: number, rawY: number, isStylus: boolean) => {
    clearHoldTimer();
    holdRef.current = null;
    const pt = normalizeInkPoint(rawX, rawY, canvasW, canvasH);
    if (isStylus) latest.current.onStylusActivate?.();
    if (latest.current.tool === 'rub') {
      latest.current.onEraseAt?.(pt);
      return;
    }
    const isHl = latest.current.tool === 'hl';
    const next: InkStroke = {
      id: `st-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      color: latest.current.color,
      highlighter: isHl,
      width:
        latest.current.penWidthRatio !== undefined
          ? computeInkStrokeWidth(latest.current.penWidthRatio, isHl)
          : undefined,
      points: [pt],
    };
    holdRef.current = {
      startX: rawX,
      startY: rawY,
      anchorX: rawX,
      anchorY: rawY,
      straight: false,
    };
    draftRef.current = next;
    setDraft(next);
  };

  const extendPoint = (rawX: number, rawY: number) => {
    const pt = normalizeInkPoint(rawX, rawY, canvasW, canvasH);
    if (latest.current.tool === 'rub') {
      latest.current.onEraseAt?.(pt);
      return;
    }
    const cur = draftRef.current;
    if (!cur) return;
    const hold = holdRef.current;

    if (hold?.straight) {
      const first = cur.points[0]!;
      const next: InkStroke = { ...cur, straightened: true, points: [first, pt] };
      draftRef.current = next;
      setDraft(next);
      return;
    }

    const prev = cur.points[cur.points.length - 1];
    if (!prev || Math.hypot(prev[0] - pt[0], prev[1] - pt[1]) >= 0.25) {
      const next: InkStroke = { ...cur, points: [...cur.points, pt] };
      draftRef.current = next;
      setDraft(next);
    }

    if (!hold) return;
    if (Math.hypot(rawX - hold.startX, rawY - hold.startY) < STRAIGHTEN_MIN_LENGTH) {
      clearHoldTimer();
      return;
    }
    if (hold.timer !== undefined && Math.hypot(rawX - hold.anchorX, rawY - hold.anchorY) <= STRAIGHTEN_HOLD_SLOP) {
      return;
    }
    clearHoldTimer();
    hold.anchorX = rawX;
    hold.anchorY = rawY;
    hold.timer = setTimeout(() => {
      if (holdRef.current !== hold) return;
      const activeDraft = draftRef.current;
      if (!activeDraft || activeDraft.points.length < 2) return;
      hold.straight = true;
      const straightened: InkStroke = {
        ...activeDraft,
        straightened: true,
        points: straightenStrokePoints(activeDraft.points),
      };
      draftRef.current = straightened;
      setDraft(straightened);
    }, STRAIGHTEN_HOLD_MS);
  };

  const finishStroke = (cancel: boolean) => {
    clearHoldTimer();
    holdRef.current = null;
    const cur = draftRef.current;
    draftRef.current = null;
    setDraft(null);
    if (!cancel && cur && cur.points.length >= 1) {
      latest.current.onCommitStroke?.(cur);
    }
  };

  const triggerUndo = () => {
    latest.current.onUndo?.();
  };

  const triggerRedo = () => {
    latest.current.onRedo?.();
  };

  const composedGesture = useMemo(() => {
    type StylusTrackTouchEvent = {
      pointerType?: number;
      numberOfTouches?: number;
      allTouches?: ReadonlyArray<{ id?: number }>;
      changedTouches?: ReadonlyArray<{ id?: number }>;
    };

    const recordStylusTouchesDown = (e: StylusTrackTouchEvent) => {
      'worklet';
      if (e.pointerType !== STYLUS_POINTER_TYPE) return;
      const source = e.changedTouches && e.changedTouches.length > 0 ? e.changedTouches : e.allTouches;
      const next = activeStylusIdsSV.value.slice();
      if (source && source.length > 0) {
        for (let i = 0; i < source.length; i += 1) {
          const id = source[i]?.id;
          if (typeof id === 'number' && !next.includes(id)) {
            next.push(id);
          }
        }
      }
      activeStylusIdsSV.value = next;
      stylusDownSV.value = 1;
    };

    const clearStylusTouchesUp = (e: StylusTrackTouchEvent) => {
      'worklet';
      const remainingCount = e.numberOfTouches ?? e.allTouches?.length ?? 0;
      if (remainingCount <= 0) {
        activeStylusIdsSV.value = [];
        stylusDownSV.value = 0;
        return;
      }
      const changed = e.changedTouches;
      if (changed && changed.length > 0 && activeStylusIdsSV.value.length > 0) {
        const next: number[] = [];
        for (let i = 0; i < activeStylusIdsSV.value.length; i += 1) {
          const id = activeStylusIdsSV.value[i]!;
          let lifted = false;
          for (let j = 0; j < changed.length; j += 1) {
            if (changed[j]?.id === id) {
              lifted = true;
              break;
            }
          }
          if (!lifted) next.push(id);
        }
        activeStylusIdsSV.value = next;
      }
      if (activeStylusIdsSV.value.length === 0) {
        stylusDownSV.value = 0;
      }
    };

    const hasManualTracker =
      typeof Gesture.Manual === 'function' && typeof Gesture.Simultaneous === 'function';
    let stylusTracker: ReturnType<typeof Gesture.Manual> | null = null;
    if (hasManualTracker) {
      let tracker = Gesture.Manual().enabled(enabled);
      if (typeof tracker.onTouchesDown === 'function') {
        tracker = tracker.onTouchesDown(e => {
          'worklet';
          recordStylusTouchesDown(e);
        });
      }
      if (typeof tracker.onTouchesUp === 'function') {
        tracker = tracker.onTouchesUp(e => {
          'worklet';
          clearStylusTouchesUp(e);
        });
      }
      if (typeof tracker.onTouchesCancelled === 'function') {
        tracker = tracker.onTouchesCancelled(e => {
          'worklet';
          clearStylusTouchesUp(e);
        });
      }
      stylusTracker = tracker;
    }

    const pan = Gesture.Pan()
      .enabled(enabled)
      .minDistance(0)
      .onTouchesDown((e, manager) => {
        'worklet';
        if (!stylusTracker) {
          recordStylusTouchesDown(e);
        }
        const type = e.pointerType;
        const multiple = (e.numberOfTouches ?? e.allTouches?.length ?? 0) > 1;
        const typeStr = type === STYLUS_POINTER_TYPE ? 'pen' : type === TOUCH_POINTER_TYPE ? 'touch' : undefined;
        if (multiple || !shouldCaptureInk(typeStr, fingerWriting, penBarOpen, false)) {
          if (multiple) runOnJS(finishStroke)(true);
          manager.fail();
          return;
        }
        manager.activate();
      })
      .onStart(e => {
        'worklet';
        runOnJS(beginPoint)(e.x, e.y, e.pointerType === STYLUS_POINTER_TYPE);
      })
      .onUpdate(e => {
        'worklet';
        if (e.numberOfPointers > 1) {
          runOnJS(finishStroke)(true);
          return;
        }
        runOnJS(extendPoint)(e.x, e.y);
      })
      .onFinalize((e, ok) => {
        'worklet';
        if (!stylusTracker) {
          const remainingPointers = (e as { numberOfPointers?: number } | undefined)?.numberOfPointers ?? 0;
          if (remainingPointers === 0) {
            activeStylusIdsSV.value = [];
            stylusDownSV.value = 0;
          }
        }
        runOnJS(finishStroke)(ok === false);
      });
    if (!stylusTracker) {
      pan.onTouchesUp?.(e => {
        'worklet';
        clearStylusTouchesUp(e);
      });
      pan.onTouchesCancelled?.(e => {
        'worklet';
        clearStylusTouchesUp(e);
      });
    }
    pan.maxPointers?.(1);

    const makeHistoryTap = (count: 2 | 3, hasHandler: boolean, apply: () => void) => {
      if (typeof Gesture.Tap !== 'function') return null;
      let tap = Gesture.Tap().enabled(enabled && hasHandler);
      if (typeof tap.maxDistance === 'function') tap = tap.maxDistance(8);
      if (typeof tap.maxDuration === 'function') tap = tap.maxDuration(250);
      if (typeof tap.onTouchesDown === 'function') {
        tap = tap.onTouchesDown((e, manager) => {
          'worklet';
          const hasStylus = stylusDownSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE;
          const touchCount = e.numberOfTouches ?? e.allTouches?.length ?? 0;
          if (hasStylus || touchCount > count) {
            manager.fail();
          }
        });
      }
      if (typeof tap.onEnd === 'function') {
        tap = tap.onEnd((_e, ok) => {
          'worklet';
          if (ok && stylusDownSV.value === 0) runOnJS(apply)();
        });
      }
      tap.minPointers?.(count);
      return tap;
    };

    const undoTap = makeHistoryTap(2, Boolean(onUndo), triggerUndo);
    const redoTap = makeHistoryTap(3, Boolean(onRedo), triggerRedo);
    if (
      undoTap &&
      redoTap &&
      typeof Gesture.Exclusive === 'function' &&
      typeof Gesture.Simultaneous === 'function'
    ) {
      const historyTaps = Gesture.Exclusive(redoTap, undoTap);
      return stylusTracker
        ? Gesture.Simultaneous(stylusTracker, pan, historyTaps)
        : Gesture.Simultaneous(pan, historyTaps);
    }
    if (stylusTracker && typeof Gesture.Simultaneous === 'function') {
      return Gesture.Simultaneous(stylusTracker, pan);
    }
    return pan;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, fingerWriting, penBarOpen, canvasW, canvasH, Boolean(onUndo), Boolean(onRedo), stylusDownSV, activeStylusIdsSV]);

  const allStrokes = draft ? [...strokes, draft] : strokes;

  const svgNode = (
    <Svg
      pointerEvents="none"
      width="100%"
      height="100%"
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio="none"
      style={StyleSheet.absoluteFill}
    >
      {allStrokes.map(st => {
        const strokeColor =
          darkPaper && st.color.toLowerCase() === V2_PEN.ink.toLowerCase()
            ? c.paperNightReadInk
            : st.color;
        const resolvedWidth =
          typeof st.width === 'number' && Number.isFinite(st.width) && st.width > 0
            ? st.width
            : st.highlighter
              ? 2.6
              : 0.42;
        return (
          <Polyline
            key={st.id}
            points={encodePoints(st.points)}
            fill="none"
            stroke={strokeColor}
            strokeWidth={resolvedWidth}
            strokeOpacity={st.highlighter ? 0.34 : 1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </Svg>
  );

  if (!enabled) {
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {svgNode}
      </View>
    );
  }

  if (Platform.OS === 'web') {
    const captureActive = fingerWriting || penBarOpen;
    return (
      <View
        testID="ink-canvas-overlay"
        pointerEvents={captureActive ? 'auto' : 'box-none'}
        onLayout={e => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 1 && height > 1 && (width !== size.w || height !== size.h)) {
            setSize({ w: width, h: height });
          }
        }}
        onPointerDown={e => {
          const { pointerId, pointerType, offsetX, offsetY } = e.nativeEvent;
          if (!shouldCaptureInk(pointerType, fingerWriting, penBarOpen, true)) return;
          e.stopPropagation?.();
          const el = e.currentTarget as unknown as { setPointerCapture?: (id: number) => void };
          el.setPointerCapture?.(pointerId);
          activeWebPointer.current = pointerId;
          beginPoint(offsetX, offsetY, pointerType === 'pen');
        }}
        onPointerMove={e => {
          const { pointerId, offsetX, offsetY } = e.nativeEvent;
          if (activeWebPointer.current !== pointerId) return;
          e.stopPropagation?.();
          extendPoint(offsetX, offsetY);
        }}
        onPointerUp={e => {
          const { pointerId } = e.nativeEvent;
          if (activeWebPointer.current !== pointerId) return;
          e.stopPropagation?.();
          activeWebPointer.current = null;
          finishStroke(false);
        }}
        onPointerCancel={e => {
          const { pointerId } = e.nativeEvent;
          if (activeWebPointer.current !== pointerId) return;
          activeWebPointer.current = null;
          finishStroke(true);
        }}
        style={[
          StyleSheet.absoluteFill,
          captureActive ? ({ touchAction: 'none', cursor: 'crosshair' } as unknown as ViewStyle) : null,
        ]}
      >
        {svgNode}
      </View>
    );
  }

  return (
    <GestureDetector gesture={composedGesture}>
      <View
        testID="ink-canvas-overlay"
        pointerEvents="auto"
        onLayout={e => {
          const { width, height } = e.nativeEvent.layout;
          if (width > 1 && height > 1 && (width !== size.w || height !== size.h)) {
            setSize({ w: width, h: height });
          }
        }}
        style={StyleSheet.absoluteFill}
      >
        {svgNode}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: 30,
    zIndex: 45,
  },
  pill: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 5,
    borderRadius: 34,
  },
  colorBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    width: 26,
    height: 1,
    marginVertical: 2,
  },
  widthGroup: {
    alignItems: 'center',
    gap: 2,
  },
  widthStepBtn: {
    width: 34,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusWrap: {
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusBarH: {
    width: 10,
    height: 1.8,
    borderRadius: 1,
  },
  plusBarV: {
    position: 'absolute',
    width: 1.8,
    height: 10,
    borderRadius: 1,
  },
  widthSliderHit: {
    width: 44,
    height: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  widthSliderDrag: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  widthTrack: {
    width: 3,
    height: SLIDER_TRACK_HEIGHT,
    borderRadius: 1.5,
    position: 'relative',
  },
  widthFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 1.5,
  },
  widthThumb: {
    position: 'absolute',
    left: -4.5,
    width: 12,
    height: 12,
    borderRadius: 6,
  },
});
