import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';
import { APP_MOTION } from '../theme/appMotion';
import { Rise } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { ModelLogo } from './icons';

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

// ---------- 聊天头像 ----------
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

const styles = StyleSheet.create({
  avatarBox: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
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
});
