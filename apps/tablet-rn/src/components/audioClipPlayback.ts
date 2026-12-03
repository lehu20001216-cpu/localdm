/**
 * expo-audio 的薄适配层。
 *
 * 单独一层，是为了让「不涉及音频的测试」或「没有原生音频模块的宿主」也能渲染富文本块：
 * 原生模块不可用时退回无声控制器，卡片照常显示与计时，只是点不出声。
 */
type AudioPlayerLike = {
  play(): void;
  pause(): void;
  seekTo(seconds: number): Promise<void> | void;
};

type AudioStatusLike = {
  playing: boolean;
  currentTime: number;
  duration: number;
  didJustFinish: boolean;
  isLoaded?: boolean;
  error?: string | null;
};

type ExpoAudioModule = typeof import('expo-audio');

const silentPlayer: AudioPlayerLike = { play() {}, pause() {}, seekTo() {} };
const silentStatus: AudioStatusLike = {
  playing: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  isLoaded: false,
  error: '当前环境不支持音频播放',
};

let expoAudio: ExpoAudioModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expoAudio = require('expo-audio') as ExpoAudioModule;
} catch {
  expoAudio = null;
}

/**
 * 取音频播放器与状态。模块是否存在对整个进程是常量，
 * 所以这里的条件不会在两次渲染之间改变钩子顺序。
 */
export function useAudioClipPlayback(source: AudioSourceLike): { player: AudioPlayerLike; status: AudioStatusLike } {
  const usePlayer = expoAudio?.useAudioPlayer;
  const useStatus = expoAudio?.useAudioPlayerStatus;
  if (!usePlayer || !useStatus) return { player: silentPlayer, status: silentStatus };

  // 原生模块存在时走真实播放器；见上方说明，模块存在性对进程是常量。
  const player = usePlayer(source);
  return { player, status: useStatus(player) as AudioStatusLike };
}

/** 音频源：字符串或带设备凭据的 { uri, headers }。 */
export type AudioSourceLike = string | { uri: string; headers: Record<string, string> };
