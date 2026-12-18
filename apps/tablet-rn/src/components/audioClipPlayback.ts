import { useMemo, useRef } from 'react';

/**
 * expo-audio 的薄适配层。
 *
 * 单独一层，是为了让「不涉及音频的测试」或「没有原生音频模块的宿主」也能渲染富文本块：
 * 原生模块不可用时退回无声控制器，卡片照常显示与计时，只是点不出声。
 */
export type AudioErrorKind = 'expired' | 'network' | 'unsupported' | 'unknown';

export type AudioPlayerLike = {
  play(): void;
  pause(): void;
  seekTo(seconds: number): Promise<void> | void;
  reload(): void;
};

export type AudioStatusLike = {
  playing: boolean;
  currentTime: number;
  duration: number;
  didJustFinish: boolean;
  isLoaded?: boolean;
  error?: string | null;
  errorKind?: AudioErrorKind | null;
};

type ExpoAudioModule = typeof import('expo-audio');

const silentPlayer: AudioPlayerLike = { play() {}, pause() {}, seekTo() {}, reload() {} };
const silentStatus: AudioStatusLike = {
  playing: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  isLoaded: false,
  error: '当前环境不支持音频播放',
  errorKind: 'unsupported',
};

let expoAudio: ExpoAudioModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expoAudio = require('expo-audio') as ExpoAudioModule;
} catch {
  expoAudio = null;
}

const useAudioPlayerHook = expoAudio?.useAudioPlayer;
const useAudioPlayerStatusHook = expoAudio?.useAudioPlayerStatus;

/**
 * 取音频播放器与状态。模块是否存在对整个进程是常量，
 * 在模块加载期选定实现，保证单次渲染内绝不条件调用钩子。
 */
export const useAudioClipPlayback: (source: AudioSourceLike) => {
  player: AudioPlayerLike;
  status: AudioStatusLike;
} =
  useAudioPlayerHook && useAudioPlayerStatusHook
    ? function useNativeAudioClipPlayback(source: AudioSourceLike) {
        const player = useAudioPlayerHook(source);
        const status = useAudioPlayerStatusHook(player) as AudioStatusLike;
        const sourceRef = useRef(source);
        sourceRef.current = source;
        const wrappedPlayer = useMemo<AudioPlayerLike>(
          () => ({
            play() {
              player.play();
            },
            pause() {
              player.pause();
            },
            seekTo(seconds: number) {
              return player.seekTo(seconds);
            },
            reload() {
              const candidate = player as unknown as { replace?: (nextSource: AudioSourceLike) => void };
              if (typeof candidate.replace === 'function') {
                candidate.replace(sourceRef.current);
              }
            },
          }),
          [player],
        );
        return { player: wrappedPlayer, status };
      }
    : function useSilentAudioClipPlayback() {
        return { player: silentPlayer, status: silentStatus };
      };

/** 音频源：字符串或带设备凭据的 { uri, headers }。 */
export type AudioSourceLike = string | { uri: string; headers: Record<string, string> };
