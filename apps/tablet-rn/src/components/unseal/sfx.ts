import type { AudioPlayer } from 'expo-audio';
import type { UnsealKind } from './kinds';

type ExpoAudioModule = typeof import('expo-audio');
let audioMod: ExpoAudioModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  audioMod = require('expo-audio') as ExpoAudioModule;
} catch {
  // Jest/Node 无原生音频模块时静默降级
}

// 由 scripts/gen-unseal-sfx.mjs 离线合成；iOS 默认遵循静音开关
/* eslint-disable @typescript-eslint/no-require-imports */
const SRC = {
  meteor: require('../../../assets/sfx/unseal-meteor.wav'),
  open: require('../../../assets/sfx/unseal-open.wav'),
} as const;

const VOLUME = 0.8;
const players: Partial<Record<keyof typeof SRC, AudioPlayer>> = {};

function get(name: keyof typeof SRC): AudioPlayer | null {
  if (!audioMod) return null;
  try {
    let p = players[name];
    if (!p) {
      p = audioMod.createAudioPlayer(SRC[name]);
      p.volume = VOLUME;
      players[name] = p;
    }
    return p;
  } catch {
    return null;
  }
}

/** 进入阅读页时预加载，避免第一次长按时才解码 */
export function preloadUnsealSfx() {
  (Object.keys(SRC) as (keyof typeof SRC)[]).forEach(get);
}

function play(name: keyof typeof SRC) {
  const p = get(name);
  if (!p) return;
  try {
    void p.seekTo(0);
    p.play();
  } catch {
    // 音效失败不影响拆封
  }
}

export const playOpenSfx = () => {
  if (!audioMod) return;
  void audioMod.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).then(() => play('open')).catch(() => {});
};
export const playUnsealSfx = (kind: UnsealKind) => play(kind);
