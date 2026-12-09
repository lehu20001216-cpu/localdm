import type { UnsealKind } from './kinds';
import { playSfx } from '../../utils/sfx';

export function preloadUnsealSfx(): void {}

export const playOpenSfx = () => {
  playSfx('done');
};

export const playUnsealSfx = (_kind: UnsealKind) => {
  playSfx('done');
};
