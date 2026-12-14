import { ActionPressable } from './ActionPressable';
import { hitArea } from '../theme/touch';
import { LEADING, SPACE } from '../theme/design';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { MotionView } from '../theme/cssMotion';
import { designAnimation } from '../theme/designAnimation';
import { AppIcon } from './AppIcon';
import { useAudioClipPlayback, type AudioSourceLike } from './audioClipPlayback';
import { mixHex, withAlpha } from './chatPalette';
import { playSfx } from '../utils/sfx';
import { useAppReducedMotion } from '../theme/motion';
import { FONT } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';

const WAVE_HEIGHTS = [
  10, 16, 24, 14, 28, 18, 12, 26, 20, 14, 24, 30,
  16, 12, 22, 26, 14, 18, 24, 12, 16, 22, 14, 10,
] as const;

/** 同一时刻只让一条语音胶囊在响：开始新的先把其它条暂停。 */
const live = new Set<() => void>();

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface AudioProgressPillProps {
  title?: string;
  source: AudioSourceLike;
  /** 元数据测出来之前的时长兜底。 */
  durationSeconds?: number;
  /** 胶囊右侧极小徽标，例如「仅你可听」。 */
  badge?: string;
  /** 胶囊上方小字标签，例如「我 · 玩家原声」或「主持人 · 私聊专属」。 */
  metaLabel?: string;
  /** 右对齐（玩家）或左对齐（主持人）。 */
  alignment?: 'left' | 'right';
  /** 私聊专属样式（细线锁 + 金边柔底）。 */
  isPrivate?: boolean;
  /** 显式过期样式（虚线声纹 + 语音已过期）。 */
  isExpired?: boolean;
  /** 胶囊底部提示语（默认私聊显示「这段语音只给你，请佩戴耳机收听」）。 */
  hintText?: string;
  /** 区分同一对话里多条声纹形状。 */
  barSeedIndex?: number;
  /** 展示/回放模式可控进度与播放态。 */
  demoFraction?: number;
  demoPlaying?: boolean;
  /** 开始播放（含跳转后继续播）时回调：调用方据此重置回执状态。 */
  onPlaybackStarted?: () => void;
  /** 这一遍放完了：调用方据此回报「已听完」。 */
  onPlaybackFinished?: () => void;
  accessibilityLabel: string;
  testId?: string;
}

const WaveBar = React.memo(function WaveBar({
  height,
  lit,
  active,
  expired,
  reducedMotion,
  litColor,
  dimColor,
  expColor,
}: {
  height: number;
  lit: boolean;
  active: boolean;
  expired: boolean;
  reducedMotion: boolean;
  litColor: string;
  dimColor: string;
  expColor: string;
}) {
  const barMotion = useMemo(
    () =>
      active && !expired
        ? designAnimation('t6bar', '#t6s3 .vcaps.playing .vwave b.cur', { reducedMotion })
        : null,
    [active, expired, reducedMotion],
  );

  return (
    <MotionView
      style={[
        styles.bar,
        { height },
        expired
          ? {
              backgroundColor: 'transparent',
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: expColor,
            }
          : {
              backgroundColor: lit ? litColor : dimColor,
            },
        barMotion,
      ]}
    />
  );
});

/**
 * 声纹语音胶囊：圆形播放钮、24 根声纹柱与等宽时长；
 * 支持私聊专属金边锁徽与过期虚线降噪态。
 */
export function AudioProgressPill({
  title,
  source,
  durationSeconds,
  badge,
  metaLabel,
  alignment = 'left',
  isPrivate: isPrivateProp,
  isExpired: isExpiredProp,
  hintText,
  barSeedIndex = 0,
  demoFraction,
  demoPlaying,
  onPlaybackStarted,
  onPlaybackFinished,
  accessibilityLabel,
  testId,
}: AudioProgressPillProps) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const isParitySource = typeof source === 'string' && source.startsWith('parity://');
  const { player, status } = useAudioClipPlayback(isParitySource ? '' : source);
  const stopRef = useRef<() => void>(() => {});
  const finishedRef = useRef(false);
  const playbackStartedRef = useRef(false);
  const previousDidJustFinishRef = useRef(status.didJustFinish);
  const [waveWidth, setWaveWidth] = useState(0);
  const [localPlaying, setLocalPlaying] = useState(false);
  const [localFraction, setLocalFraction] = useState(0);

  const inferredExpired = Boolean(
    isExpiredProp ||
      (status.error && /(?:\b404\b|\b410\b|expired|not found|gone)/i.test(status.error)),
  );
  const isPrivate = Boolean(isPrivateProp || badge === '仅你可听');
  const duration = status.duration > 0 ? status.duration : (durationSeconds ?? 0);

  const isControlledDemo = demoFraction !== undefined || demoPlaying !== undefined;
  const isPlaying = inferredExpired
    ? false
    : demoPlaying !== undefined
      ? demoPlaying
      : isParitySource
        ? localPlaying
        : status.playing;

  const rawCurrent = demoFraction !== undefined && duration > 0
    ? demoFraction * duration
    : isParitySource && duration > 0
      ? localFraction * duration
      : Math.max(0, status.currentTime ?? 0);
  const current = inferredExpired ? 0 : rawCurrent;
  const fraction = inferredExpired
    ? 0
    : demoFraction !== undefined
      ? Math.max(0, Math.min(1, demoFraction))
      : isParitySource
        ? Math.max(0, Math.min(1, localFraction))
        : duration > 0
          ? Math.min(1, current / duration)
          : 0;
  const finished = status.didJustFinish;

  const statusMessage =
    inferredExpired || isParitySource || isControlledDemo
      ? null
      : status.error
        ? '音频加载失败，请检查连接后重试。'
        : status.isLoaded === false
          ? '正在加载音频…'
          : null;

  useEffect(() => {
    const stop = () => {
      if (isParitySource) {
        setLocalPlaying(false);
        return;
      }
      try {
        player.pause();
      } catch {
        // 播放器未就绪时保持安静。
      }
    };
    stopRef.current = stop;
    live.add(stop);
    return () => {
      live.delete(stop);
    };
  }, [isParitySource, player]);

  useEffect(() => {
    if (!isParitySource || !localPlaying || isControlledDemo || inferredExpired) return;
    const totalMs = Math.max(1000, (duration || 13) * 1000);
    const id = setInterval(() => {
      setLocalFraction((prev) => {
        const next = prev + 250 / totalMs;
        if (next >= 1) {
          setLocalPlaying(false);
          onPlaybackFinished?.();
          return 0;
        }
        return next;
      });
    }, 250);
    return () => clearInterval(id);
  }, [duration, inferredExpired, isControlledDemo, isParitySource, localPlaying, onPlaybackFinished]);

  useEffect(() => {
    const justFinished = status.didJustFinish && !previousDidJustFinishRef.current;
    previousDidJustFinishRef.current = status.didJustFinish;
    if (!status.didJustFinish) finishedRef.current = false;
    if (!justFinished || !playbackStartedRef.current || finishedRef.current) return;
    finishedRef.current = true;
    playbackStartedRef.current = false;
    onPlaybackFinished?.();
  }, [status.didJustFinish, onPlaybackFinished]);

  const start = () => {
    if (inferredExpired) return;
    for (const stop of live) {
      if (stop !== stopRef.current) stop();
    }
    playSfx('tap');
    if (isParitySource) {
      setLocalPlaying(true);
      playbackStartedRef.current = true;
      return;
    }
    try {
      player.play();
      playbackStartedRef.current = true;
    } catch {
      // 播放器未就绪时不报错。
    }
  };

  const toggle = () => {
    if (inferredExpired) return;
    if (isPlaying) {
      stopRef.current();
      return;
    }
    if (finished && !isParitySource) {
      try {
        void player.seekTo(0);
      } catch {
        // 忽略：下一帧状态会纠正。
      }
      finishedRef.current = false;
    }
    onPlaybackStarted?.();
    start();
  };

  const seek = (ratio: number) => {
    if (inferredExpired || duration <= 0) return;
    const clamped = Math.min(1, Math.max(0, ratio));
    if (isParitySource) {
      setLocalFraction(clamped);
      if (!localPlaying) {
        onPlaybackStarted?.();
        start();
      }
      return;
    }
    const target = clamped * duration;
    try {
      void player.seekTo(target);
    } catch {
      return;
    }
    finishedRef.current = false;
    if (!status.playing) {
      onPlaybackStarted?.();
      start();
    }
  };

  const nudge = (deltaSeconds: number) => {
    if (duration <= 0) return;
    seek((current + deltaSeconds) / duration);
  };

  const barHeights = useMemo(
    () => WAVE_HEIGHTS.map((h, i) => Math.max(8, h - (((barSeedIndex * 2) + (i % 3)) % 6))),
    [barSeedIndex],
  );
  const litN = Math.round(fraction * barHeights.length);
  const dimBarColor = withAlpha(palette.ink, 0.22);
  const expBarColor = withAlpha(palette.ink, 0.36);

  const pillSurfaceStyle = inferredExpired
    ? {
        opacity: 0.85,
        backgroundColor: withAlpha(palette.panel, 0.58),
        borderStyle: 'dashed' as const,
        borderColor: withAlpha(palette.ink, 0.24),
      }
    : isPrivate
      ? {
          backgroundColor: mixHex(palette.brass, 0.09, palette.panel),
          borderColor: withAlpha(palette.brass, isPlaying ? 0.65 : 0.58),
          ...(Platform.OS === 'web'
            ? ({
                boxShadow: `0 10px 26px -14px ${withAlpha(palette.brass, 0.4)}`,
              } as unknown as Record<string, unknown>)
            : {
                shadowColor: palette.brass,
                shadowOffset: { width: 0, height: 10 },
                shadowOpacity: isPlaying ? 0.45 : 0.4,
                shadowRadius: 16,
                elevation: 6,
              }),
        }
      : {
          backgroundColor: withAlpha(palette.panel, 0.84),
          borderColor: isPlaying ? withAlpha(palette.brass, 0.55) : withAlpha(palette.ink, 0.1),
          ...(isPlaying
            ? Platform.OS === 'web'
              ? ({
                  boxShadow: `0 12px 28px -12px ${withAlpha(palette.brass, 0.45)}`,
                } as unknown as Record<string, unknown>)
              : {
                  shadowColor: palette.brass,
                  shadowOffset: { width: 0, height: 12 },
                  shadowOpacity: 0.45,
                  shadowRadius: 16,
                  elevation: 6,
                }
            : null),
        };

  const resolvedMeta = metaLabel ?? title;
  const resolvedHint = hintText ?? (isPrivate && !inferredExpired ? '这段语音只给你，请佩戴耳机收听' : null);

  return (
    <View style={[styles.vrow, alignment === 'right' ? styles.vrowMine : styles.vrowHost]}>
      {resolvedMeta ? (
        <Text style={[styles.vmeta, { color: palette.ink3, fontFamily: FONT.sans }]}>{resolvedMeta}</Text>
      ) : null}

      <View
        style={[styles.vcaps, pillSurfaceStyle]}
        accessibilityLabel={inferredExpired ? `${accessibilityLabel} 语音已过期` : accessibilityLabel}
        testID={testId}
      >
        <ActionPressable
          hitSlop={hitArea(40)}
          accessibilityRole="button"
          accessibilityLabel={
            inferredExpired ? '语音已过期' : isPlaying ? '暂停这段音频' : '播放这段音频'
          }
          testID={testId ? `${testId}-play` : undefined}
          disabled={inferredExpired}
          onPress={toggle}
          style={[
            styles.vplay,
            {
              backgroundColor: inferredExpired ? withAlpha(palette.ink, 0.1) : palette.brass,
            },
          ]}
        >
          <AppIcon
            name={isPlaying ? 'pause' : 'play'}
            size={16}
            strokeWidth={1.8}
            color={inferredExpired ? palette.ink3 : palette.on}
          />
        </ActionPressable>

        <Pressable
          hitSlop={hitArea(32)}
          accessibilityRole="adjustable"
          accessibilityLabel="点击或拖动调整播放位置"
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          disabled={inferredExpired}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') nudge(10);
            else if (event.nativeEvent.actionName === 'decrement') nudge(-10);
          }}
          onLayout={(event) => {
            const next = event.nativeEvent.layout.width;
            setWaveWidth((prev) => (Math.abs(prev - next) < 0.5 ? prev : next));
          }}
          onPress={(event) => {
            const x = (event as unknown as { nativeEvent?: { locationX?: number } })?.nativeEvent?.locationX;
            if (typeof x === 'number' && waveWidth > 0) seek(x / waveWidth);
          }}
          style={styles.vwave}
        >
          {barHeights.map((h, i) => (
            <WaveBar
              key={i}
              height={h}
              lit={i < litN}
              active={isPlaying && i === Math.max(0, litN - 1)}
              expired={inferredExpired}
              reducedMotion={reducedMotion}
              litColor={palette.brass}
              dimColor={dimBarColor}
              expColor={expBarColor}
            />
          ))}
        </Pressable>

        <View style={styles.vinfo}>
          {inferredExpired ? (
            <Text style={[styles.vexp, { color: palette.ink2, fontFamily: FONT.sans }]}>语音已过期</Text>
          ) : (
            <>
              {isPrivate ? (
                <View style={styles.vlock}>
                  <AppIcon name="seal" size={13} strokeWidth={1.7} color={palette.brass} />
                  <Text style={[styles.vlockTxt, { color: palette.brass, fontFamily: FONT.sans }]}>
                    仅你可听
                  </Text>
                </View>
              ) : badge ? (
                <Text style={[styles.badgeTxt, { color: palette.ink2, fontFamily: FONT.sans }]} numberOfLines={1}>
                  {badge}
                </Text>
              ) : null}
              <Text style={[styles.clock, { color: palette.ink2, fontFamily: FONT.sans }, FONT.tabularNums]}>
                {`${clock(current)} / ${duration > 0 ? clock(duration) : '--:--'}`}
              </Text>
            </>
          )}
        </View>
      </View>

      {resolvedHint ? (
        <Text style={[styles.vhint, { color: palette.ink3, fontFamily: FONT.sans }]}>{resolvedHint}</Text>
      ) : null}

      {statusMessage ? (
        <Text
          accessibilityRole="status"
          style={[styles.status, { color: status.error ? palette.warn : palette.ink2, fontFamily: FONT.sans }]}
        >
          {statusMessage}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  vrow: {
    width: '100%',
    maxWidth: '100%',
    gap: 4,
  },
  vrowMine: {
    alignItems: 'flex-end',
  },
  vrowHost: {
    alignItems: 'flex-start',
  },
  vmeta: {
    fontSize: 12,
    lineHeight: LEADING.control,
    letterSpacing: 0.96,
    paddingHorizontal: SPACE[2],
  },
  vcaps: {
    width: 472,
    maxWidth: '100%',
    height: 64,
    borderRadius: 20,
    paddingLeft: 12,
    paddingRight: SPACE[4],
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[4],
    borderWidth: 1,
  },
  vplay: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  vwave: {
    flex: 1,
    height: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minWidth: 0,
  },
  bar: {
    flex: 1,
    borderRadius: 2,
  },
  vinfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  vlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  vlockTxt: {
    fontSize: 12,
  },
  badgeTxt: {
    fontSize: 12,
  },
  vexp: {
    fontSize: 12,
    letterSpacing: 0.72,
  },
  clock: {
    fontVariant: ['tabular-nums'],
    fontSize: 12,
  },
  vhint: {
    fontSize: 12,
    lineHeight: LEADING.control,
    paddingLeft: SPACE[2],
    marginTop: 2,
  },
  status: {
    marginTop: 2,
    fontSize: 11,
    paddingHorizontal: SPACE[2],
  },
});
