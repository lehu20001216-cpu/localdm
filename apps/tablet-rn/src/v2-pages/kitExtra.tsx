import { BlurView } from 'expo-blur';
import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from 'react-native-svg';
import { AndroidLiquidGlass } from '../components/AndroidLiquidGlass';
import { APP_MOTION } from '../theme/appMotion';
import { WEB_NON_FOCUSABLE_PROPS } from '../components/webAria';
import { verticalColumns } from '../v2/fanLayout';
import { Capsule, HoldDial, type HoldProps, Icon, type KeyDownEventLike, LiveStatusRegion, type LiveStatusMode, Rise, V2Pressable, VerticalText, useHoldGesture, webKeyProps } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { COVER, SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { ExtraIcon, ExtraIconButton, type ExtraIconName, ModelLogo } from './icons';

// ---------- 声纹波形 ----------
function waveBarAmplitude(seed: number, k: number, count: number): number {
  return Math.round(14 + 80 * Math.sin((Math.PI * (k + 0.6)) / (count + 0.2)) * Math.abs(Math.sin(k * seed * 0.37 + seed)));
}

const BAR_CYCLE = { ...APP_MOTION.ringEnter, easing: Easing.inOut(Easing.ease) };
const BAR_STAGGER = APP_MOTION.stagger.duration;

function AnimatedWaveBar({
  amplitude,
  delayIndex,
  height,
  running,
  color,
  expired,
}: {
  amplitude: number;
  delayIndex: number;
  height: number;
  running: boolean;
  color: string;
  expired?: boolean;
}) {
  const { reduced } = useV2();
  const s = useSharedValue(1);
  useEffect(() => {
    if (running && !reduced && !expired) {
      s.value = 0.42;
      const delayMs = delayIndex * BAR_STAGGER;
      s.value = withDelay(delayMs, withRepeat(withTiming(1.08, BAR_CYCLE), -1, true));
    } else {
      s.value = 1;
    }
  }, [running, reduced, expired, delayIndex, s]);

  const anim = useAnimatedStyle(() => ({
    transform: [{ scaleY: running && !reduced && !expired ? s.value : 1 }],
  }));

  const barH = expired ? 3 : Math.max(4, Math.round((height * amplitude) / 100));
  return <Animated.View style={[{ width: 3, borderRadius: 1.5, backgroundColor: color, height: barH }, anim]} />;
}

export const WAVE_BAR_WIDTH = 3;

export function computeWaveBarCount(
  width: number,
  gap: number,
  minCount = 8,
  maxCount = 46,
): number {
  const safeMin = Math.max(1, Math.floor(minCount));
  const safeMax = Math.max(safeMin, Math.floor(maxCount));
  if (!Number.isFinite(width) || width <= 0) return safeMin;
  const step = WAVE_BAR_WIDTH + Math.max(0, gap);
  const fit = Math.floor((width + Math.max(0, gap)) / step);
  return Math.max(safeMin, Math.min(safeMax, fit));
}

export function WaveBars({
  seed,
  count,
  minCount = 8,
  maxCount = 46,
  height = 30,
  gap = 4,
  running = false,
  expired = false,
  color,
  style,
  testID,
}: {
  seed: number;
  count?: number;
  minCount?: number;
  maxCount?: number;
  height?: number;
  gap?: number;
  running?: boolean;
  expired?: boolean;
  color?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { c } = useV2();
  const responsive = count === undefined;
  const [autoCount, setAutoCount] = useState(() => Math.max(1, Math.floor(minCount)));
  const resolvedCount = responsive ? autoCount : count;
  const barColor = color ?? (expired ? c.ink3 : c.acc);
  const maxTrackWidth = responsive
    ? Math.max(1, Math.floor(maxCount)) * WAVE_BAR_WIDTH + Math.max(0, Math.floor(maxCount) - 1) * Math.max(0, gap)
    : undefined;

  return (
    <View
      testID={testID}
      onLayout={
        responsive
          ? e => {
              const next = computeWaveBarCount(e.nativeEvent.layout.width, gap, minCount, maxCount);
              setAutoCount(prev => (prev === next ? prev : next));
            }
          : undefined
      }
      style={[
        { flexDirection: 'row', alignItems: 'center', height, gap },
        responsive ? { flex: 1, minWidth: 0, maxWidth: maxTrackWidth, overflow: 'hidden' } : null,
        style,
      ]}
    >
      {Array.from({ length: resolvedCount }, (_, k) => (
        <AnimatedWaveBar
          key={k}
          amplitude={waveBarAmplitude(seed, k, resolvedCount)}
          delayIndex={(k * seed) % 13}
          height={height}
          running={running}
          color={barColor}
          expired={expired}
        />
      ))}
    </View>
  );
}

// ---------- 分页圆点（对应 .pc / .ds） ----------
const DOT_W = 17;
const MAX_VISIBLE_DOTS = 9;

export function PageDots({
  total,
  current,
  sealedFrom,
  maxIndex,
  label,
  testID,
  onSelectIndex,
  onStep,
}: {
  total: number;
  current: number;
  sealedFrom?: number;
  maxIndex?: number;
  label?: string;
  testID?: string;
  onSelectIndex?: (index: number) => void;
  onStep?: (delta: -1 | 1) => void;
}) {
  const { c, reduced } = useV2();
  const [dragging, setDragging] = useState(false);
  const startIdxRef = useRef(current);
  const pillWidthRef = useRef(Math.min(total, MAX_VISIBLE_DOTS) * DOT_W + 24);
  const lastSentRef = useRef(current);

  if (total <= 0) return null;
  const visible = Math.min(total, MAX_VISIBLE_DOTS);
  const windowStart = Math.max(0, Math.min(total - visible, current - 4));
  const limit = Math.max(0, Math.min(total - 1, maxIndex ?? total - 1));
  const interactive = Boolean(onSelectIndex || onStep);

  const commitDragStart = () => {
    startIdxRef.current = current;
    lastSentRef.current = current;
    setDragging(true);
  };

  const commitDragMove = (tx: number) => {
    const raw = startIdxRef.current + Math.round(tx / DOT_W);
    const next = Math.max(0, Math.min(limit, raw));
    if (next !== lastSentRef.current) {
      lastSentRef.current = next;
      onSelectIndex?.(next);
    }
  };

  const commitDragEnd = () => {
    setDragging(false);
  };

  const pan = Gesture.Pan()
    .enabled(Boolean(onSelectIndex))
    .minDistance(9)
    .activeOffsetX([-9, 9])
    .failOffsetY([-24, 24])
    .onStart(() => {
      runOnJS(commitDragStart)();
    })
    .onUpdate(e => {
      runOnJS(commitDragMove)(e.translationX);
    })
    .onFinalize(() => {
      runOnJS(commitDragEnd)();
    });

  const stepBy = (delta: -1 | 1) => {
    if (onStep) {
      onStep(delta);
    } else if (onSelectIndex) {
      const next = Math.max(0, Math.min(limit, current + delta));
      if (next !== current) onSelectIndex(next);
    }
  };

  const jumpToEdge = (target: number) => {
    const clamped = Math.max(0, Math.min(limit, target));
    if (clamped === current) return;
    if (onSelectIndex) {
      onSelectIndex(clamped);
    } else if (onStep) {
      onStep(clamped < current ? -1 : 1);
    }
  };

  const handlePress = (e?: GestureResponderEvent) => {
    const ne = e?.nativeEvent as { locationX?: number; offsetX?: number } | undefined;
    const x = typeof ne?.locationX === 'number' ? ne.locationX : ne?.offsetX;
    const width = pillWidthRef.current || visible * DOT_W + 24;
    const delta: -1 | 1 = typeof x === 'number' && x < width / 2 ? -1 : 1;
    stepBy(delta);
  };

  const handleKeyDown = (e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (key === 'ArrowLeft') {
      e.preventDefault?.();
      e.stopPropagation?.();
      stepBy(-1);
    } else if (key === 'ArrowRight') {
      e.preventDefault?.();
      e.stopPropagation?.();
      stepBy(1);
    } else if (key === 'Home') {
      e.preventDefault?.();
      e.stopPropagation?.();
      jumpToEdge(0);
    } else if (key === 'End') {
      e.preventDefault?.();
      e.stopPropagation?.();
      jumpToEdge(limit);
    }
  };

  const capsule = (
    <View
      pointerEvents={interactive ? 'none' : 'auto'}
      style={{ transform: [{ scale: !reduced && dragging ? 1.1 : 1 }] }}
    >
      <Capsule radius={17} style={styles.pc}>
        <View style={{ width: visible * DOT_W, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', transform: [{ translateX: -windowStart * DOT_W }] }}>
            {Array.from({ length: total }, (_, k) => {
              const isCurrent = k === current;
              const isSealed = sealedFrom !== undefined && k >= sealedFrom;
              const a = k - windowStart;
              const b = windowStart + visible - 1 - k;
              const edgeScale =
                windowStart > 0 && a < 2 ? (a < 1 ? 0.4 : 0.7) : windowStart + visible < total && b < 2 ? (b < 1 ? 0.4 : 0.7) : 1;
              return (
                <View key={k} style={styles.dotSlot}>
                  <View
                    testID={testID ? `${testID}-dot-${k}` : undefined}
                    style={[
                      {
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        opacity: 1,
                        transform: [{ scale: edgeScale }],
                      },
                      isCurrent
                        ? { backgroundColor: c.ink }
                        : isSealed
                          ? { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: c.controlBorder }
                          : { backgroundColor: c.controlBorder },
                    ]}
                  />
                </View>
              );
            })}
          </View>
        </View>
      </Capsule>
    </View>
  );

  if (!interactive) {
    return (
      <View
        testID={testID}
        accessible
        accessibilityRole="text"
        accessibilityLabel={label ?? `第 ${current + 1} 项，共 ${total} 项`}
      >
        {capsule}
      </View>
    );
  }

  const canPrev = current > 0;
  const canNext = current < limit;

  return (
    <View style={styles.pageDotsRow}>
      <V2Pressable
        testID={testID ? `${testID}-prev` : undefined}
        accessibilityRole="button"
        accessibilityLabel="上一项"
        accessibilityState={{ disabled: !canPrev }}
        disabled={!canPrev}
        onPress={() => stepBy(-1)}
        style={styles.srOnly}
      />
      <GestureDetector gesture={pan}>
        <V2Pressable
          testID={testID}
          accessibilityRole="adjustable"
          accessibilityLabel={label ?? '页码，左右滑动或按方向键翻页'}
          accessibilityValue={{ min: 1, max: total, now: current + 1, text: `第 ${current + 1} 项，共 ${total} 项` }}
          accessibilityActions={[{ name: 'decrement' }, { name: 'increment' }]}
          onAccessibilityAction={e => {
            if (e.nativeEvent.actionName === 'decrement') stepBy(-1);
            else if (e.nativeEvent.actionName === 'increment') stepBy(1);
          }}
          onLayout={e => {
            const w = e.nativeEvent.layout.width;
            if (w > 0) pillWidthRef.current = w;
          }}
          onPress={handlePress}
          {...webKeyProps(handleKeyDown)}
        >
          {capsule}
        </V2Pressable>
      </GestureDetector>
      <V2Pressable
        testID={testID ? `${testID}-next` : undefined}
        accessibilityRole="button"
        accessibilityLabel="下一项"
        accessibilityState={{ disabled: !canNext }}
        disabled={!canNext}
        onPress={() => stepBy(1)}
        style={styles.srOnly}
      />
    </View>
  );
}

// ---------- 行内按住圆环按钮（对应 .nb [data-hold]） ----------
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const INLINE_R = 12;
const INLINE_CIRC = 2 * Math.PI * INLINE_R;

export function HoldRingInline({
  text,
  label,
  holdMs,
  disabled,
  busy = false,
  testID,
  onStart,
  onCancel,
  onDone,
}: {
  text: string;
  label?: string;
  holdMs: number;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  onStart?: () => void;
  onCancel?: () => void;
  onDone: () => void;
}) {
  const { c } = useV2();
  const { progress: p, armed, statusMessage, start, release, press, onBlur, onKeyDown } = useHoldGesture({
    holdMs,
    disabled,
    busy,
    onStart,
    onCancel,
    onDone,
  });
  const blocked = Boolean(disabled || busy);

  const ringProps = useAnimatedProps(() => ({
    strokeDashoffset: INLINE_CIRC * (1 - p.value),
  }));

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${label ?? text}，再次确认` : (label ?? text)}
      accessibilityHint={armed ? statusMessage : '长按执行，或点击、按回车或空格两次确认'}
      accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked}
      onPressIn={start}
      onPressOut={release}
      onPress={press}
      onBlur={onBlur}
      {...webKeyProps(onKeyDown)}
      style={[
        styles.holdInline,
        armed && { borderWidth: 1, borderColor: c.acc, borderRadius: 26, paddingHorizontal: 10, backgroundColor: c.soft },
        disabled && !busy && { opacity: 0.45 },
      ]}
    >
      <Svg width={26} height={26} viewBox="0 0 30 30" style={{ transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={15} cy={15} r={INLINE_R} fill="none" stroke={c.acc} strokeWidth={3} strokeOpacity={armed ? 0.9 : 0.3} />
        <AnimatedCircle
          cx={15}
          cy={15}
          r={INLINE_R}
          fill="none"
          stroke={c.acc}
          strokeWidth={3}
          strokeDasharray={[INLINE_CIRC, INLINE_CIRC]}
          animatedProps={ringProps}
        />
      </Svg>
      <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 18, color: armed ? c.acc : c.ink }}>
        {armed ? `再按确认：${text}` : text}
      </Text>
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
    </Pressable>
  );
}

// ---------- 带底线进度条的按住文字按钮（对应 .tx[data-hold]） ----------
export function HoldUnderlineText({
  text,
  label,
  holdMs,
  disabled,
  busy = false,
  testID,
  textStyle,
  onStart,
  onCancel,
  onDone,
}: {
  text: string;
  label?: string;
  holdMs: number;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  textStyle?: StyleProp<TextStyle>;
  onStart?: () => void;
  onCancel?: () => void;
  onDone: () => void;
}) {
  const { c, tall } = useV2();
  const { progress: p, armed, statusMessage, start, release, press, onBlur, onKeyDown } = useHoldGesture({
    holdMs,
    disabled,
    busy,
    onStart,
    onCancel,
    onDone,
  });
  const blocked = Boolean(disabled || busy);

  const lineStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: p.value }],
    opacity: p.value > 0 ? 1 : 0,
  }));

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${label ?? text}，再次确认` : (label ?? text)}
      accessibilityHint={armed ? statusMessage : '长按执行，或点击、按回车或空格两次确认'}
      accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked}
      onPressIn={start}
      onPressOut={release}
      onPress={press}
      onBlur={onBlur}
      {...webKeyProps(onKeyDown)}
      style={[styles.holdTextBtn, disabled && !busy && { opacity: 0.4 }]}
    >
      <Text style={[{ fontFamily: SONG, fontSize: tall ? 18 : 19, fontWeight: armed ? '700' : '500', color: armed ? c.acc : c.ink2 }, textStyle]}>
        {armed ? `再按确认：${text}` : text}
      </Text>
      {armed && (
        <View pointerEvents="none" style={[styles.holdUnderline, { backgroundColor: c.acc, opacity: 0.85 }]} />
      )}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.holdUnderline,
          { backgroundColor: c.acc, transformOrigin: 'left center' } as ViewStyle,
          lineStyle,
        ]}
      />
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
    </Pressable>
  );
}

// ---------- 聊天头像按钮（对应 .av） ----------
export type ChatAvatarSource =
  | { kind: 'image'; source: ImageSource; fallbackName: string }
  | { kind: 'model'; vendor: 'codex' | 'claude' | 'gemini' | 'deepseek' }
  | { kind: 'initials'; name: string };

export function ChatAvatarThumb({
  avatar,
  size = 48,
  ring = true,
}: {
  avatar: ChatAvatarSource;
  size?: number;
  ring?: boolean;
}) {
  const { c } = useV2();
  const [failed, setFailed] = useState<ImageSource | null>(null);
  return (
    <View
      style={[
        styles.avatarBox,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: ring ? c.soft : 'transparent',
          boxShadow: ring ? `inset 0 0 0 1px ${c.hair}` : undefined,
        },
      ]}
    >
      {avatar.kind === 'model' ? (
        <ModelLogo vendor={avatar.vendor} size={Math.round(size * 0.48)} />
      ) : avatar.kind === 'image' && failed !== avatar.source ? (
        <Image
          source={avatar.source}
          alt={avatar.fallbackName ? `${avatar.fallbackName}的头像` : ''}
          accessibilityLabel={avatar.fallbackName ? `${avatar.fallbackName}的头像` : ''}
          accessible={Boolean(avatar.fallbackName)}
          accessibilityElementsHidden={!avatar.fallbackName}
          importantForAccessibility={avatar.fallbackName ? 'auto' : 'no'}
          contentFit="cover"
          transition={0}
          cachePolicy="memory-disk"
          onError={() => setFailed(avatar.source)}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Text allowFontScaling={false} style={{ fontFamily: SONG, fontWeight: '600', fontSize: size * 0.4, color: c.ink2 }}>
          {[...(avatar.kind === 'image' ? avatar.fallbackName : avatar.name).trim()][0] ?? '角'}
        </Text>
      )}
    </View>
  );
}

export function ChatAvatarButton({
  avatar,
  size = 48,
  ring = true,
  label,
  testID,
  onPress,
  onLongPress,
}: {
  avatar: ChatAvatarSource;
  size?: number;
  ring?: boolean;
  label: string;
  testID?: string;
  onPress?: () => void;
  onLongPress?: () => void;
}) {
  const interactive = Boolean(onPress || onLongPress);
  if (!interactive) {
    return (
      <View accessible accessibilityRole="image" accessibilityLabel={label}>
        <ChatAvatarThumb avatar={avatar} size={size} ring={ring} />
      </View>
    );
  }
  return (
    <V2Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onLongPress={onLongPress}
      hitSlop={4}
    >
      <ChatAvatarThumb avatar={avatar} size={size} ring={ring} />
    </V2Pressable>
  );
}

// ---------- 顶部悬浮小胶囊（对应 .flo / .flo.t / .pie） ----------
export function PieRing({ progress, size = 24 }: { progress: number; size?: number }) {
  const { c } = useV2();
  const r = 12;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(1, progress / 100));
  return (
    <Svg width={size} height={size} viewBox="0 0 30 30" style={{ transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={15} cy={15} r={r} fill="none" stroke={c.acc} strokeWidth={3} strokeOpacity={0.28} />
      <Circle
        cx={15}
        cy={15}
        r={r}
        fill="none"
        stroke={c.acc}
        strokeWidth={3}
        strokeDasharray={[circ, circ]}
        strokeDashoffset={circ * (1 - clamped)}
      />
    </Svg>
  );
}

export function FloatingPill({
  top,
  children,
  onPress,
  label,
  liveLabel,
  liveMode = 'status',
  testID,
  compactRight = false,
}: {
  top: number;
  children: React.ReactNode;
  onPress?: () => void;
  label?: string;
  /** 供辅助技术播报的节流文案；不传时默认使用 label */
  liveLabel?: string;
  liveMode?: LiveStatusMode;
  testID?: string;
  compactRight?: boolean;
}) {
  const { c } = useV2();
  const durMs = APP_MOTION.ringEnter.duration;
  const announcedText = liveLabel ?? label;
  const renderContent = (pressed = false) => (
    <Rise from={22} duration={durMs}>
      <Capsule
        radius={24}
        pressed={pressed}
        style={[
          styles.floCap,
          {
            paddingLeft: 18,
            paddingRight: compactRight ? 8 : 20,
            ...(Platform.OS === 'android' ? null : { backgroundColor: mix(c.pop, 0.84) }),
          },
        ]}
      >
        {children}
      </Capsule>
    </Rise>
  );
  return (
    <View pointerEvents="box-none" style={[styles.floWrap, { top }]}>
      {onPress ? (
        <>
          <LiveStatusRegion mode={liveMode} visuallyHidden testID={testID ? `${testID}-live` : undefined}>
            <Text>{announcedText ?? ''}</Text>
          </LiveStatusRegion>
          <V2Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
          >
            {({ pressed }) => renderContent(pressed)}
          </V2Pressable>
        </>
      ) : (
        <LiveStatusRegion mode={liveMode} testID={testID} accessibilityLabel={announcedText}>
          {renderContent(false)}
        </LiveStatusRegion>
      )}
    </View>
  );
}

export function DownloadBannerPill({
  state,
  progress = 0,
  onRetry,
}: {
  state: 'downloading' | 'failed';
  progress?: number;
  onRetry?: () => void;
}) {
  const { c, dt } = useV2();
  const clamped = Math.max(0, Math.min(100, Math.round(progress)));
  const milestone = Math.floor(clamped / 25) * 25;
  const visibleLabel = state === 'failed' ? '下载中断，点这里重试' : `正在下载剧本 ${clamped}%`;
  const liveLabel = state === 'failed' ? '下载中断，点这里重试' : `正在下载剧本 ${milestone}%`;
  return (
    <FloatingPill
      testID="download-banner-pill"
      top={72 + dt}
      onPress={onRetry}
      label={visibleLabel}
      liveLabel={liveLabel}
      liveMode={state === 'failed' ? 'alert' : 'status'}
    >
      {state === 'failed' ? <Icon name="re" size={16} color={c.acc} /> : <PieRing progress={progress} />}
      <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink }}>
        {visibleLabel}
      </Text>
    </FloatingPill>
  );
}

export function HostStatusPill({
  state,
  onStop,
}: {
  state: 'speaking' | 'thinking' | 'paused';
  onStop?: () => void;
}) {
  const { c, dt } = useV2();
  const label = state === 'speaking' ? '主持人正在说' : state === 'thinking' ? '主持人在想' : '已暂停';
  return (
    <FloatingPill top={72 + dt} label={label} compactRight={state !== 'thinking'}>
      <WaveBars seed={3} count={7} height={24} running={state !== 'paused'} />
      <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink }}>{label}</Text>
      {state !== 'thinking' && onStop ? (
        <ExtraIconButton icon="stop" size={38} iconSize={16} label="停止播报" onPress={onStop} />
      ) : (
        <View style={{ width: 6 }} />
      )}
    </FloatingPill>
  );
}

/** 弹窗/抽屉/专注浮层的磨砂背景遮罩（对应 .mk / .mk.d）。 */
export function BackdropBlur({
  opacity = 0.6,
  blurPx = 10,
  onPress,
  label,
}: {
  opacity?: number;
  blurPx?: number;
  onPress?: () => void;
  label?: string;
}) {
  const { c, dark, glass, reduced } = useV2();
  const webBlur = { backdropFilter: `blur(${blurPx}px)` } as object;
  const androidGlassVeil = Platform.OS === 'android' && glass !== 'solid';
  return (
    <View pointerEvents={onPress ? 'box-none' : 'none'} style={StyleSheet.absoluteFill}>
      {androidGlassVeil ? (
        <AndroidLiquidGlass
          dark={dark}
          variant={glass}
          role="veil"
          baseColor={c.bg}
          solidColor={c.bg}
          veilOpacity={opacity}
          reduced={reduced}
          showRim={false}
        />
      ) : (
        <>
          {glass !== 'solid' &&
            (Platform.OS === 'web' ? (
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, webBlur]} />
            ) : (
              <BlurView
                intensity={blurPx > 16 ? 40 : 22}
                tint={dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'}
                style={StyleSheet.absoluteFill}
              />
            ))}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(${c.veil},${opacity})` }]} />
        </>
      )}
      {onPress && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label ?? '关闭'}
          {...WEB_NON_FOCUSABLE_PROPS}
          onPress={onPress}
          style={StyleSheet.absoluteFill}
        />
      )}
    </View>
  );
}

/** 带底线进度条的按住图标按钮（对应 .zb [data-hold]::after，用于放大页按住清空）。 */
export function HoldIconButton({
  icon,
  label,
  holdMs = APP_MOTION.afterRevealFade.duration,
  disabled,
  busy = false,
  testID,
  onStart,
  onCancel,
  onDone,
}: {
  icon: ExtraIconName;
  label: string;
  holdMs?: number;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  onStart?: () => void;
  onCancel?: () => void;
  onDone: () => void;
}) {
  const { c, reduced } = useV2();
  const { progress: p, armed, statusMessage, start, release, press, onBlur, onKeyDown } = useHoldGesture({
    holdMs,
    disabled,
    busy,
    onStart,
    onCancel,
    onDone,
  });
  const blocked = Boolean(disabled || busy);

  const lineStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: p.value }],
    opacity: p.value > 0 ? 1 : 0,
  }));

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={armed ? `${label}，再次确认` : label}
      accessibilityHint={armed ? statusMessage : '长按执行，或点击、按回车或空格两次确认'}
      accessibilityState={{ disabled: blocked, busy }}
      disabled={blocked}
      onPressIn={start}
      onPressOut={release}
      onPress={press}
      onBlur={onBlur}
      {...webKeyProps(onKeyDown)}
      hitSlop={2}
      style={({ pressed }) => [
        styles.holdIconBtn,
        armed && { borderWidth: 2, borderColor: c.acc, backgroundColor: c.soft },
        { transform: [{ scale: pressed && !blocked && !reduced ? 0.9 : 1 }] },
        pressed && !blocked && (reduced ? { opacity: 0.72, backgroundColor: c.soft } : { backgroundColor: c.soft }),
        disabled && !busy && { opacity: 0.3 },
      ]}
    >
      <ExtraIcon name={icon} size={23} color={armed ? c.acc : c.ink} />
      {armed && (
        <View pointerEvents="none" style={[styles.holdIconUnderline, { backgroundColor: c.acc, opacity: 0.85 }]} />
      )}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.holdIconUnderline,
          { backgroundColor: c.acc, transformOrigin: 'left center' } as ViewStyle,
          lineStyle,
        ]}
      />
      <Text accessibilityLiveRegion="polite" style={styles.srOnly}>{statusMessage}</Text>
    </Pressable>
  );
}

const SPINNER_R = 8;
const SPINNER_CIRC = 2 * Math.PI * SPINNER_R;

function V2BusySpinner({ color, testID }: { color: string; testID?: string }) {
  const { reduced } = useV2();
  const deg = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      deg.value = 0;
      return;
    }
    deg.value = 0;
    deg.value = withRepeat(withTiming(360, { duration: 900, easing: Easing.linear }), -1, false);
  }, [reduced, deg]);

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${deg.value}deg` }],
  }));

  return (
    <Animated.View testID={testID} pointerEvents="none" style={[styles.spinnerWrap, spinStyle]}>
      <Svg width={20} height={20} viewBox="0 0 22 22">
        <Circle cx={11} cy={11} r={SPINNER_R} fill="none" stroke={color} strokeWidth={2.2} strokeOpacity={0.28} />
        <Circle
          cx={11}
          cy={11}
          r={SPINNER_R}
          fill="none"
          stroke={color}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeDasharray={[SPINNER_CIRC * 0.34, SPINNER_CIRC]}
        />
      </Svg>
    </Animated.View>
  );
}

/** 补齐禁用空心圆态与独立加载中态的通用主圆钮（对应 .cta 与 .cta:disabled）。 */
export function V2RoundButton({
  text,
  label,
  size = 104,
  fontSize = 21,
  disabled = false,
  busy = false,
  hollow: hollowProp,
  hitSlop,
  onPress,
  testID,
  accessibilityLabel,
  style,
}: {
  text: string;
  label?: string;
  size?: number;
  fontSize?: number;
  disabled?: boolean;
  busy?: boolean;
  hollow?: boolean;
  hitSlop?: React.ComponentProps<typeof Pressable>['hitSlop'];
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { c, reduced } = useV2();
  const blocked = disabled || busy;
  const hollow = hollowProp ?? (disabled && !busy);
  const showSpinner = busy && !hollow;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label ?? text}
      accessibilityState={{ disabled: blocked, busy }}
      hitSlop={hitSlop}
      disabled={blocked}
      onPress={onPress}
      style={({ pressed }) => [
        styles.roundBtnBase,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          boxShadow: hollow ? `inset 0 0 0 1px ${c.ink3}` : `0 12px 34px ${mix(c.acc, 0.28)}`,
          opacity: showSpinner ? 0.92 : 1,
        },
        { transform: [{ scale: pressed && !blocked && !reduced ? 0.94 : 1 }] },
        pressed && !blocked && reduced ? { opacity: 0.78 } : null,
        style,
      ]}
    >
      {!hollow && (
        <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="v2ctaBtn" cx="36%" cy="26%" r="98%">
              <Stop offset="0" stopColor={c.ctaHi} />
              <Stop offset="0.56" stopColor={c.acc} />
              <Stop offset="1" stopColor={c.ctaLo} />
            </RadialGradient>
          </Defs>
          <Circle cx={size / 2} cy={size / 2} r={size / 2} fill="url(#v2ctaBtn)" />
        </Svg>
      )}
      <View style={styles.roundBtnContent}>
        {showSpinner && <V2BusySpinner color={c.on} testID={testID ? `${testID}-spinner` : 'v2-round-btn-spinner'} />}
        <Text
          allowFontScaling={false}
          style={{
            fontFamily: SONG,
            fontWeight: '700',
            fontSize: showSpinner ? Math.min(fontSize, 17) : fontSize,
            letterSpacing: (showSpinner ? Math.min(fontSize, 17) : fontSize) * 0.06,
            color: hollow ? c.ink3 : c.on,
            textAlign: 'center',
          }}
        >
          {text}
        </Text>
      </View>
    </Pressable>
  );
}

/** 呼吸暖光圆（对应 .lamp；用于等待页与阅读重新授权遮罩）。 */
export function BreathingLamp({ size = 300 }: { size?: number }) {
  const { c, reduced } = useV2();
  const sVal = useSharedValue(reduced ? 1 : 0.82);
  const oVal = useSharedValue(reduced ? 1 : 0.6);

  useEffect(() => {
    if (reduced) {
      sVal.value = 1;
      oVal.value = 1;
      return;
    }
    sVal.value = 0.82;
    oVal.value = 0.6;
    const timingCfg = { ...APP_MOTION.ambientRingSlow, easing: Easing.inOut(Easing.ease) };
    sVal.value = withRepeat(withTiming(1.1, timingCfg), -1, true);
    oVal.value = withRepeat(withTiming(1, timingCfg), -1, true);
  }, [reduced, sVal, oVal]);

  const anim = useAnimatedStyle(() => ({
    transform: [{ scale: reduced ? 1 : sVal.value }],
    opacity: reduced ? 1 : oVal.value,
  }));

  return (
    <Animated.View pointerEvents="none" style={[{ width: size, height: size }, anim]}>
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id="v2lamp" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={c.ctaHi} stopOpacity={0.95} />
            <Stop offset="0.08" stopColor={c.acc} stopOpacity={0.55} />
            <Stop offset="0.34" stopColor={c.acc} stopOpacity={0.16} />
            <Stop offset="0.68" stopColor={c.acc} stopOpacity={0} />
            <Stop offset="1" stopColor={c.acc} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={50} cy={50} r={50} fill="url(#v2lamp)" />
      </Svg>
    </Animated.View>
  );
}

/** 重新确认阅读授权遮罩：zIndex 15 低于 Frame(20)，顶栏与底栏保持可点（对应 .auth）。 */
export function ReauthOverlay({ visible, label = '正在重新确认阅读授权' }: { visible: boolean; label?: string }) {
  const { c } = useV2();
  if (!visible) return null;
  return (
    <View
      testID="reader-reauth-overlay"
      pointerEvents="auto"
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={[StyleSheet.absoluteFill, styles.reauthWrap]}
    >
      <BackdropBlur opacity={0.8} blurPx={26} />
      <BreathingLamp size={160} />
      <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 26, color: c.ink, zIndex: 1 }}>
        {label}
      </Text>
    </View>
  );
}

/** 刚成为管理员提示：不可点击、位于所有弹窗之下，对应 .anx */
export function AdminNoticeBanner({
  visible,
  testID,
  topOffset = 0,
}: {
  visible: boolean;
  testID?: string;
  topOffset?: number;
}) {
  const { c, dt, w } = useV2();
  if (!visible) return null;
  return (
    <View
      testID={testID ? `${testID}-wrap` : 'admin-notice-wrap'}
      pointerEvents="none"
      style={[styles.anxWrap, { top: 76 + dt + topOffset }]}
    >
      <Rise from={22} duration={APP_MOTION.ringEnter.duration}>
        <View
          testID={testID}
          accessibilityLiveRegion="polite"
          style={[styles.anxBox, { maxWidth: Math.round(w * 0.9), backgroundColor: mix(c.pop, 0.92), boxShadow: SHADOW.toast }]}
        >
          <Text numberOfLines={1} style={{ fontFamily: SONG, fontWeight: '600', fontSize: 19, color: c.ink }}>
            你是管理员，由你带大家进入下一环节
          </Text>
        </View>
      </Rise>
    </View>
  );
}

/** 带流程分段外弧环的按住圆钮（对应 .dial 内 arcs(t, n)）。 */
export function PhaseHoldDial({
  totalPhases,
  activePhaseIndex,
  ...holdProps
}: HoldProps & {
  totalPhases: number;
  /** 从 0 数起的当前环节；开局前传 -1 */
  activePhaseIndex: number;
}) {
  const { c } = useV2();
  const count = Math.max(0, totalPhases);
  const gap = count > 0 ? Math.min(0.07, 1.5 / count) : 0;

  return (
    <View style={styles.phaseDialWrap}>
      <Svg
        pointerEvents="none"
        width={136}
        height={136}
        viewBox="0 0 148 148"
        style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}
      >
        {count === 0 ? (
          <Circle cx={74} cy={74} r={68} fill="none" stroke={mix(c.ink, 0.22)} strokeWidth={3} />
        ) : (
          Array.from({ length: count }, (_, k) => {
            const a = (k / count) * 2 * Math.PI + gap;
            const b = ((k + 1) / count) * 2 * Math.PI - gap;
            const largeArc = b - a > Math.PI ? 1 : 0;
            const sx = (74 + 68 * Math.cos(a)).toFixed(2);
            const sy = (74 + 68 * Math.sin(a)).toFixed(2);
            const ex = (74 + 68 * Math.cos(b)).toFixed(2);
            const ey = (74 + 68 * Math.sin(b)).toFixed(2);
            const passed = k < activePhaseIndex;
            const current = k === activePhaseIndex;
            const base = passed || current ? c.acc : c.ink;
            const opacityVal = current ? 1 : passed ? 0.62 : 0.26;
            return (
              <Path
                key={k}
                d={`M${sx} ${sy}A68 68 0 ${largeArc} 1 ${ex} ${ey}`}
                fill="none"
                stroke={mix(base, opacityVal)}
                strokeWidth={current ? 6 : 3}
                strokeLinecap="round"
              />
            );
          })
        )}
      </Svg>
      <HoldDial {...holdProps} />
    </View>
  );
}

/** 剧本封面组件：有图显图，无图或加载失败时降级为设计稿 .ncv 渐变竖排书名封面。 */
export function StoryCoverArt({
  title,
  source,
  publicCover = false,
  paletteIndex = 0,
  titleSize = 30,
  titleTop = 18,
  titleRight = 16,
  radius = 8,
}: {
  title: string;
  source: ImageSource | null;
  publicCover?: boolean;
  paletteIndex?: number;
  titleSize?: number;
  titleTop?: number;
  titleRight?: number;
  radius?: number;
}) {
  const { c } = useV2();
  const [failed, setFailed] = useState<ImageSource | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const colors = c.coverPalettes[Math.abs(paletteIndex) % c.coverPalettes.length]!;
  const hasImage = false;
  void source;
  void failed;
  void setFailed;
  void publicCover;

  if (hasImage && source) {
    const recyclingKey =
      typeof source === 'object' && source !== null
        ? ('cacheKey' in source && typeof source.cacheKey === 'string' && source.cacheKey) ||
          ('uri' in source && typeof source.uri === 'string' ? source.uri : undefined)
        : undefined;
    return (
      <View testID={publicCover ? 'story-public-cover-image' : undefined} style={[styles.coverArtBox, { borderRadius: radius }]}>
        <Image
          source={source}
          alt={`剧本《${title}》封面`}
          accessibilityLabel={`剧本《${title}》封面`}
          contentFit="cover"
          transition={0}
          cachePolicy="memory-disk"
          recyclingKey={recyclingKey}
          onError={() => setFailed(source)}
          style={StyleSheet.absoluteFill}
        />
      </View>
    );
  }

  const columns = verticalColumns(title, 6);
  const maxColChars = Math.max(1, ...columns.map(col => [...col].length));
  const colCount = Math.max(1, columns.length);

  let effSize = titleSize;
  let effTop = titleTop;
  let effRight = titleRight;
  if (box && box.width > 0 && box.height > 0) {
    effTop = Math.min(titleTop, Math.max(8, Math.floor(box.height * 0.14)));
    effRight = Math.min(titleRight, Math.max(8, Math.floor(box.width * 0.14)));
    const availH = Math.max(16, box.height - effTop - Math.min(effTop, 12));
    const availW = Math.max(16, box.width - effRight - Math.min(effRight, 12));
    const maxByH = availH / (maxColChars * 1.06);
    const maxByW = availW / (colCount * 1.15);
    effSize = Math.max(12, Math.floor(Math.min(titleSize, maxByH, maxByW)));
  }

  return (
    <View
      testID={publicCover ? 'story-cover-title-fallback' : undefined}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0) {
          setBox(prev => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
        }
      }}
      style={[styles.coverArtBox, { borderRadius: radius }]}
    >
      <LinearGradient
        colors={colors}
        start={{ x: 0.8, y: 0.1 }}
        end={{ x: 0.15, y: 0.95 }}
        style={StyleSheet.absoluteFill}
      />
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: mix(COVER.ink, 0.18),
          },
        ]}
      />
      <View style={{ position: 'absolute', right: effRight, top: effTop }}>
        <VerticalText
          columns={columns}
          size={effSize}
          pitch={effSize * 1.06}
          columnWidth={effSize * 1.15}
          style={{ fontFamily: SONG, fontWeight: '600', color: COVER.ink }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pc: {
    height: 34,
    borderRadius: 17,
    paddingHorizontal: 12,
    paddingVertical: 0,
    gap: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  dotSlot: {
    width: DOT_W,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdInline: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  holdTextBtn: {
    height: 48,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  holdUnderline: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 6,
    height: 2,
  },
  avatarBox: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  floWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: V2_LAYERS.floatingPill,
    alignItems: 'center',
  },
  floCap: {
    height: 46,
    gap: 12,
  },
  anxWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: V2_LAYERS.adminBanner,
    alignItems: 'center',
  },
  anxBox: {
    maxWidth: '90%',
    paddingVertical: 12,
    paddingHorizontal: 26,
    borderRadius: 26,
  },
  holdIconBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  holdIconUnderline: {
    position: 'absolute',
    left: 4,
    right: 4,
    bottom: 6,
    height: 2,
  },
  roundBtnBase: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  roundBtnContent: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  spinnerWrap: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reauthWrap: {
    zIndex: V2_LAYERS.reauth,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 18,
  },
  phaseDialWrap: {
    width: 136,
    height: 136,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  srOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
    opacity: 0,
  },
  coverArtBox: {
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    position: 'relative',
  },
});
