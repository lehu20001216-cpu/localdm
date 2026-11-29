import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import type { UnsealKind } from './kinds';

// 由 scripts/gen-unseal-sfx.mjs 离线合成；iOS 默认遵循静音开关
/* eslint-disable @typescript-eslint/no-require-imports */
const SRC = {
  fire: require('../../../assets/sfx/unseal-fire.wav'),
  ice: require('../../../assets/sfx/unseal-ice.wav'),
  meteor: require('../../../assets/sfx/unseal-meteor.wav'),
  wax: require('../../../assets/sfx/unseal-wax.wav'),
  ink: require('../../../assets/sfx/unseal-ink.wav'),
  bolt: require('../../../assets/sfx/unseal-bolt.wav'),
  charge: require('../../../assets/sfx/unseal-charge.wav'),
} as const;

const VOLUME = 0.8;
const players: Partial<Record<keyof typeof SRC, AudioPlayer>> = {};

function get(name: keyof typeof SRC): AudioPlayer | null {
  try {
    let p = players[name];
    if (!p) {
      p = createAudioPlayer(SRC[name]);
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

export const playUnsealSfx = (kind: UnsealKind) => play(kind);
export const startChargeSfx = () => play('charge');
export function stopChargeSfx() {
  try {
    players.charge?.pause();
  } catch {
    // 同上
  }
}
