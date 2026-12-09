import { useEffect, useMemo, useRef, useState } from 'react';
import type { AudioSourceLike } from './audioClipPlayback';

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

const emptyStatus: AudioStatusLike = {
  playing: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  isLoaded: false,
  error: null,
};

function resolveUri(source: AudioSourceLike): string {
  return typeof source === 'string' ? source : source?.uri ?? '';
}

/**
 * Web 端语音胶囊播放器：直走 HTML5 Audio，支持服务器 Range (206) 拖动与状态回传。
 */
export function useAudioClipPlayback(source: AudioSourceLike): {
  player: AudioPlayerLike;
  status: AudioStatusLike;
} {
  const uri = resolveUri(source);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [status, setStatus] = useState<AudioStatusLike>(emptyStatus);

  useEffect(() => {
    if (!uri || typeof Audio === 'undefined') {
      audioRef.current = null;
      setStatus(emptyStatus);
      return;
    }

    const element = new Audio(uri);
    element.preload = 'metadata';
    audioRef.current = element;
    setStatus({
      playing: false,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
      isLoaded: false,
      error: null,
    });

    const sync = (overrides?: Partial<AudioStatusLike>) => {
      if (audioRef.current !== element) return;
      const duration = Number.isFinite(element.duration) ? element.duration : 0;
      const currentTime = Number.isFinite(element.currentTime) ? element.currentTime : 0;
      const playing = !element.paused && !element.ended;
      setStatus((prev) => ({
        playing,
        currentTime,
        duration,
        didJustFinish: element.ended,
        isLoaded: element.readyState >= 1 || duration > 0 || prev.isLoaded === true,
        error: prev.error,
        ...overrides,
      }));
    };

    const onLoaded = () => sync({ isLoaded: true, error: null });
    const onTime = () => sync();
    const onPlay = () => sync({ didJustFinish: false, error: null });
    const onPause = () => sync();
    const onEnded = () => sync({ playing: false, didJustFinish: true });
    const onError = () => {
      if (audioRef.current !== element) return;
      setStatus({
        playing: false,
        currentTime: 0,
        duration: 0,
        didJustFinish: false,
        isLoaded: false,
        error: '音频加载失败 (404/network)',
      });
    };

    element.addEventListener('loadedmetadata', onLoaded);
    element.addEventListener('durationchange', onLoaded);
    element.addEventListener('canplay', onLoaded);
    element.addEventListener('timeupdate', onTime);
    element.addEventListener('play', onPlay);
    element.addEventListener('pause', onPause);
    element.addEventListener('ended', onEnded);
    element.addEventListener('error', onError);

    return () => {
      try {
        if (!element.paused) element.pause();
      } catch {
        // ignore
      }
      element.removeEventListener('loadedmetadata', onLoaded);
      element.removeEventListener('durationchange', onLoaded);
      element.removeEventListener('canplay', onLoaded);
      element.removeEventListener('timeupdate', onTime);
      element.removeEventListener('play', onPlay);
      element.removeEventListener('pause', onPause);
      element.removeEventListener('ended', onEnded);
      element.removeEventListener('error', onError);
      element.src = '';
      audioRef.current = null;
    };
  }, [uri]);

  const player = useMemo<AudioPlayerLike>(
    () => ({
      play() {
        const element = audioRef.current;
        if (!element) return;
        void Promise.resolve(element.play()).catch(() => {
          if (audioRef.current !== element) return;
          setStatus((prev) => ({ ...prev, playing: false, error: '浏览器拒绝或无法播放音频' }));
        });
      },
      pause() {
        const element = audioRef.current;
        if (!element) return;
        try {
          if (!element.paused) element.pause();
        } catch {
          // ignore
        }
      },
      seekTo(seconds: number) {
        const element = audioRef.current;
        if (!element || !Number.isFinite(seconds)) return;
        const duration = Number.isFinite(element.duration) ? element.duration : 0;
        const clamped = duration > 0 ? Math.min(duration, Math.max(0, seconds)) : Math.max(0, seconds);
        try {
          element.currentTime = clamped;
          setStatus((prev) => ({ ...prev, currentTime: clamped, didJustFinish: false }));
        } catch {
          // ignore before metadata
        }
      },
    }),
    [],
  );

  return { player, status };
}
