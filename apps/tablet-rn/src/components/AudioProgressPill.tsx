import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from './AppIcon';
import { useAudioClipPlayback, type AudioSourceLike } from './audioClipPlayback';
import { useTheme } from '../theme/ThemeContext';

/** 同一时刻只让一条语音胶囊在响：开始新的先把其它条暂停。 */
const live = new Set<() => void>();

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface AudioProgressPillProps {
  title: string
  source: AudioSourceLike
  /** 元数据测出来之前的时长兜底。 */
  durationSeconds?: number
  /** 胶囊右侧极小徽标，例如「🎧 仅你可听」。 */
  badge?: string
  /** 开始播放（含跳转后继续播）时回调：调用方据此重置回执状态。 */
  onPlaybackStarted?: () => void
  /** 这一遍放完了：调用方据此回报「已听完」。 */
  onPlaybackFinished?: () => void
  accessibilityLabel: string
  testId?: string
}

/**
 * 单行语音胶囊：左边播放键、一行截断标题、可选徽标、等宽时钟，
 * 底层是按 current / duration 铺满的高度填充条。
 *
 * 点静音区域任意水平位置直接跳转并继续播；填充条用既有 brass 令牌加透明度，
 * 不新增主题色。
 */
export function AudioProgressPill({
  title,
  source,
  durationSeconds,
  badge,
  onPlaybackStarted,
  onPlaybackFinished,
  accessibilityLabel,
  testId,
}: AudioProgressPillProps) {
  const palette = useTheme();
  const { player, status } = useAudioClipPlayback(source);
  const stopRef = useRef<() => void>(() => {});
  const finishedRef = useRef(false);
  const playbackStartedRef = useRef(false);
  const previousDidJustFinishRef = useRef(status.didJustFinish);
  const [width, setWidth] = useState(0);

  const duration = status.duration > 0 ? status.duration : (durationSeconds ?? 0);
  const current = Math.max(0, status.currentTime ?? 0);
  const fraction = duration > 0 ? Math.min(1, current / duration) : 0;
  const finished = status.didJustFinish;
  const statusMessage = status.error
    ? /(?:\b404\b|\b410\b|expired|not found|gone)/i.test(status.error)
      ? '这段音频已过期或无法读取，请联系主持人重新发送。'
      : '音频加载失败，请检查连接后重试。'
    : status.isLoaded === false
      ? '正在加载音频…'
      : null;

  useEffect(() => {
    const stop = () => {
      try {
        player.pause();
      } catch {
        // 播放器未就绪时保持安静，不影响阅读。
      }
    };
    stopRef.current = stop;
    live.add(stop);
    return () => {
      live.delete(stop);
    };
  }, [player]);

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
    for (const stop of live) {
      if (stop !== stopRef.current) stop();
    }
    try {
      player.play();
      playbackStartedRef.current = true;
    } catch {
      // 播放器未就绪时不报错。
    }
  };

  const toggle = () => {
    if (status.playing) {
      stopRef.current();
      return;
    }
    if (finished) {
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
    if (duration <= 0) return;
    const target = Math.min(1, Math.max(0, ratio)) * duration;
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

  return (
    <View style={styles.wrap}>
      <View
        style={[styles.pill, { borderColor: palette.line }]}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        accessibilityLabel={accessibilityLabel}
        testID={testId}
      >
        <View
          style={[
            styles.fill,
            {
              width: `${Math.round(fraction * 100)}%`,
              backgroundColor: palette.brass,
              opacity: status.playing ? 0.34 : 0.22,
            },
          ]}
        />
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="点击或拖动调整播放位置"
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') nudge(10);
            else if (event.nativeEvent.actionName === 'decrement') nudge(-10);
          }}
          onPress={(event) => {
            const x = (event as unknown as { nativeEvent?: { locationX?: number } })?.nativeEvent?.locationX;
            if (typeof x === 'number' && width > 0) seek(x / width);
          }}
          style={styles.seekLayer}
        >
          <View />
        </Pressable>
        <View style={styles.row} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={status.playing ? '暂停这段音频' : '播放这段音频'}
            onPress={toggle}
            style={[styles.btn, { borderColor: palette.brass }]}
          >
            <AppIcon name={status.playing ? 'pause' : 'play'} size={13} color={palette.brass} />
          </Pressable>
          <Text style={[styles.title, { color: palette.ink }]} numberOfLines={1}>
            {title}
          </Text>
          {badge ? (
            <Text style={[styles.badge, { color: palette.ink2 }]} numberOfLines={1}>
              {badge}
            </Text>
          ) : null}
          <Text style={[styles.clock, { color: palette.ink3 }]}>
            {`${clock(current)} / ${duration > 0 ? clock(duration) : '--:--'}`}
          </Text>
        </View>
      </View>
      {statusMessage ? (
        <Text accessibilityRole="status" style={[styles.status, { color: status.error ? palette.warn : palette.ink2 }]}>
          {statusMessage}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
    maxWidth: '100%',
  },
  status: {
    marginTop: 4,
    fontSize: 11,
  },
  pill: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  seekLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    paddingHorizontal: 4,
    paddingRight: 8,
  },
  btn: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flexShrink: 1,
    flexGrow: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  badge: {
    flexShrink: 0,
    fontSize: 11,
    letterSpacing: 0.2,
  },
  clock: {
    flexShrink: 0,
    fontSize: 11.5,
    letterSpacing: 0.3,
    fontVariant: ['tabular-nums'],
  },
});
