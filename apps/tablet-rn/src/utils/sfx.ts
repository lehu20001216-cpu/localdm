import { Platform } from 'react-native';

export type SfxKind = 'tap' | 'down' | 'done' | 'land';

const SFX_FREQS: Record<SfxKind, number> = {
  tap: 880,
  down: 520,
  done: 1320,
  land: 660,
};

let soundEnabled = true;
let webAudioCtx: AudioContext | null = null;

export function isSfxEnabled(): boolean {
  return soundEnabled;
}

export function setSfxEnabled(next: boolean): void {
  soundEnabled = next;
  if (next) {
    playSfx('done');
  }
}

export function toggleSfxEnabled(): boolean {
  setSfxEnabled(!soundEnabled);
  return soundEnabled;
}

/** 轻量触感提示音（对齐 base.src.html sfx('tap'|'down'|'done'|'land')，零震动）。 */
export function playSfx(kind: SfxKind): void {
  if (!soundEnabled) return;
  if (Platform?.OS === 'web') {
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      webAudioCtx = webAudioCtx || new Ctor();
      if (webAudioCtx.state === 'suspended') {
        void webAudioCtx.resume().catch(() => {});
      }
      const now = webAudioCtx.currentTime;
      const osc = webAudioCtx.createOscillator();
      const gain = webAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(SFX_FREQS[kind] ?? 880, now);
      if (kind === 'done') {
        osc.frequency.exponentialRampToValueAtTime(1760, now + 0.12);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'done' ? 0.3 : 0.08));
      osc.connect(gain);
      gain.connect(webAudioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.35);
    } catch {
      // 无头浏览器或未触发用户手势前静音兜底
    }
  }
}
