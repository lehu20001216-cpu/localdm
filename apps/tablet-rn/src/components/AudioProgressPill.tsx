import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, T, Tap, TextTap } from '../v3/kit';
import { useV3 } from '../v3/theme';
import { playSfx } from '../utils/sfx';
import { useAudioClipPlayback, type AudioSourceLike } from './audioClipPlayback';
import { sliderA11y } from './webAria';

/** 声纹是画的，不是真波形：高低只要看着不重复。 */
const barHeight = (k: number, seed: number, max: number) => max * (0.24 + 0.76 * Math.abs(Math.sin((k + seed * 5) * 1.7) * Math.cos((k + seed) * 0.6)));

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

/** 一段能听的话：播放、声纹、时长。只给你一个人的那种放大一号，下面提醒戴耳机。 */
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
  const { c } = useV3();
  const { player, status } = useAudioClipPlayback(source);
  const stopRef = useRef<() => void>(() => {});
  const finishedRef = useRef(false);
  const playbackStartedRef = useRef(false);
  const previousDidJustFinishRef = useRef(status.didJustFinish);
  const [waveWidth, setWaveWidth] = useState(0);

  const inferredExpired = Boolean(
    isExpiredProp ||
      status.errorKind === 'expired' ||
      (status.errorKind == null &&
        status.error &&
        /(?:\b404\b|\b410\b|expired|not found|gone)/i.test(status.error)),
  );
  const isPrivate = Boolean(isPrivateProp || badge === '仅你可听');
  const duration = status.duration > 0 ? status.duration : (durationSeconds ?? 0);

  const isControlledDemo = demoFraction !== undefined || demoPlaying !== undefined;
  const isPlaying = inferredExpired
    ? false
    : demoPlaying !== undefined
      ? demoPlaying
      : status.playing;

  const rawCurrent = demoFraction !== undefined && duration > 0
    ? demoFraction * duration
    : Math.max(0, status.currentTime ?? 0);
  const current = inferredExpired ? 0 : rawCurrent;
  const fraction = inferredExpired
    ? 0
    : demoFraction !== undefined
      ? Math.max(0, Math.min(1, demoFraction))
      : duration > 0
        ? Math.min(1, current / duration)
        : 0;
  const finished = status.didJustFinish;

  const isUnsupported = status.errorKind === 'unsupported';
  const statusMessage =
    inferredExpired || isControlledDemo
      ? null
      : isUnsupported
        ? (status.error || '当前环境不支持音频播放')
        : status.error
          ? '音频加载失败，请检查连接后重试。'
          : status.isLoaded === false
            ? '正在加载音频…'
            : null;

  useEffect(() => {
    const stop = () => {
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
    if (inferredExpired) return;
    for (const stop of live) {
      if (stop !== stopRef.current) stop();
    }
    playSfx('tap');
    try {
      if (status.error) {
        player.reload();
      }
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
    if (finished && !status.error) {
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

  const big = isPrivate, tall = big ? 46 : 30, size = big ? 76 : 52;
  const bars = Math.max(8, Math.floor((waveWidth || 300) / 7)), lit = Math.round(fraction * bars);
  const line = metaLabel ?? title;
  const hint = hintText ?? (isPrivate && !inferredExpired ? '戴上耳机，或者贴近听筒' : null);
  const broken = !!status.error && !isUnsupported;
  return (
    <View style={{ width: '100%', maxWidth: big ? 836 : 520, gap: big ? 14 : 6, marginTop: big ? 4 : 8, alignSelf: alignment === 'right' ? 'flex-end' : 'flex-start' }}>
      {!!line && <T size={big ? 18 : 14} dim={3}>{line}</T>}
      <View testID={testId} accessibilityLabel={inferredExpired ? `${accessibilityLabel} 语音已过期` : accessibilityLabel} style={[styles.row, { gap: big ? 24 : 16 }, inferredExpired && { opacity: 0.5 }]}>
        <Tap testID={testId ? `${testId}-play` : undefined} accessibilityLabel={inferredExpired ? '语音已过期' : isPlaying ? '暂停这段音频' : '播放这段音频'} disabled={inferredExpired} onPress={toggle}
          style={[styles.play, { width: size, height: size, borderRadius: size / 2, backgroundColor: c.btn }]}>
          <Icon name={isPlaying ? 'pause' : 'play'} size={big ? 30 : 22} color={c.btnf} />
        </Tap>
        <Pressable hitSlop={8} {...sliderA11y({ min: 0, max: 100, now: Math.round(fraction * 100), text: `播放进度 ${Math.round(fraction * 100)}%` })}
          accessibilityLabel="点击或拖动调整播放位置" accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} disabled={inferredExpired}
          onAccessibilityAction={e => nudge(e.nativeEvent.actionName === 'increment' ? 10 : -10)}
          onLayout={e => { const next = e.nativeEvent.layout.width; setWaveWidth(prev => (Math.abs(prev - next) < 0.5 ? prev : next)); }}
          onPress={e => { const x = e?.nativeEvent?.locationX; if (typeof x === 'number' && waveWidth > 0) seek(x / waveWidth); }}
          style={[styles.wave, { height: tall }]}>
          {Array.from({ length: bars }, (_, k) => <View key={k} style={{ width: 3, borderRadius: 2, height: barHeight(k, barSeedIndex, tall), backgroundColor: k < lit || (!lit && !isPlaying) ? c.fg : c.ln2 }} />)}
        </Pressable>
        {inferredExpired ? <T dim={2}>语音已过期</T> : (
          <T song bold size={big ? 28 : 19} style={{ fontVariant: ['tabular-nums'] }}>{duration <= 0 ? '' : isPlaying || (current > 0 && current < duration) ? `-${clock(duration - current)}` : clock(duration)}</T>
        )}
      </View>
      {!!badge && !isPrivate && <T size={14} dim={2}>{badge}</T>}
      {!!hint && <T size={18} dim={2}>{hint}</T>}
      {!!statusMessage && (
        <View accessibilityRole="alert" style={[styles.row, { gap: 4 }]}>
          <T dim={2}>{statusMessage}</T>
          {broken && <TextTap testID={testId ? `${testId}-retry` : undefined} accessibilityLabel="重试加载音频" label="再试一次" bold size={16} onPress={toggle} />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  play: { alignItems: 'center', justifyContent: 'center' },
  wave: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4, overflow: 'hidden' },
});
