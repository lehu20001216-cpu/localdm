import { useEffect, useMemo, useRef, useState } from 'react';
import type { AudioPlayerLike, AudioSourceLike, AudioStatusLike } from './audioClipPlayback';

const emptyStatus: AudioStatusLike = {
  playing: false,
  currentTime: 0,
  duration: 0,
  didJustFinish: false,
  isLoaded: false,
  error: null,
  errorKind: null,
};

function resolveUri(source: AudioSourceLike): string {
  return typeof source === 'string' ? source : source?.uri ?? '';
}

function resolveHeaders(source: AudioSourceLike): Record<string, string> | undefined {
  return typeof source === 'string' ? undefined : source?.headers;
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
  const uriRef = useRef(uri);
  uriRef.current = uri;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const probeSeqRef = useRef(0);
  const [status, setStatus] = useState<AudioStatusLike>(emptyStatus);

  useEffect(() => {
    probeSeqRef.current += 1;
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
      errorKind: null,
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
        errorKind: prev.errorKind,
        ...overrides,
      }));
    };

    const onLoaded = () => sync({ isLoaded: true, error: null, errorKind: null });
    const onTime = () => sync();
    const onPlay = () => sync({ didJustFinish: false, error: null, errorKind: null });
    const onPause = () => sync();
    const onEnded = () => sync({ playing: false, didJustFinish: true });
    const onError = () => {
      if (audioRef.current !== element) return;
      const probeSeq = ++probeSeqRef.current;
      setStatus({
        playing: false,
        currentTime: 0,
        duration: 0,
        didJustFinish: false,
        isLoaded: false,
        error: '音频加载失败',
        errorKind: 'network',
      });
      if (typeof fetch !== 'function') return;
      const headers = resolveHeaders(sourceRef.current);
      void fetch(uri, {
        method: 'HEAD',
        ...(headers ? { headers } : {}),
      })
        .then((res) => {
          if (audioRef.current !== element || probeSeqRef.current !== probeSeq) return;
          if (res.status === 404 || res.status === 410) {
            setStatus((prev) => ({
              ...prev,
              playing: false,
              isLoaded: false,
              error: `音频已过期 (${res.status})`,
              errorKind: 'expired',
            }));
          }
        })
        .catch(() => {
          // 离线或探测失败时保持 errorKind: 'network'，允许玩家重试。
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
      probeSeqRef.current += 1;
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
        const seq = probeSeqRef.current;
        void Promise.resolve(element.play()).catch(() => {
          if (audioRef.current !== element || probeSeqRef.current !== seq) return;
          setStatus((prev) => {
            if (prev.errorKind === 'expired' || prev.errorKind === 'network') {
              return prev.playing ? { ...prev, playing: false } : prev;
            }
            return {
              ...prev,
              playing: false,
              error: '浏览器拒绝或无法播放音频',
              errorKind: 'unknown',
            };
          });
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
      reload() {
        const element = audioRef.current;
        if (!element) return;
        probeSeqRef.current += 1;
        setStatus((prev) => ({
          ...prev,
          playing: false,
          didJustFinish: false,
          isLoaded: false,
          error: null,
          errorKind: null,
        }));
        try {
          if (uriRef.current && element.src !== uriRef.current) {
            element.src = uriRef.current;
          }
          element.load();
        } catch {
          // ignore
        }
      },
    }),
    [],
  );

  return { player, status };
}
