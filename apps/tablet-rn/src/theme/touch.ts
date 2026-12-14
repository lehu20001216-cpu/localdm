import { Platform } from 'react-native';
import { SHAPE } from './semantic.generated';

export const targetFor = (platform: string) => platform === 'android' ? SHAPE.androidTouch : SHAPE.touch;
type Insets = { top?: number; bottom?: number; left?: number; right?: number };

// Keep the painted size and any existing asymmetric hit area.
export function hitArea(size: number, previous?: number, platform?: string): number;
export function hitArea(size: number, previous: Insets, platform?: string): Required<Insets>;
export function hitArea(size: number, previous?: number | Insets, platform?: string): number | Required<Insets>;
export function hitArea(size: number, previous?: number | Insets, platform: string = Platform?.OS ?? 'ios') {
  const edge = Math.max(0, Math.ceil((targetFor(platform) - size) / 2));
  if (typeof previous === 'number') return Math.max(previous, edge);
  if (!previous) return edge;
  return {
    top: Math.max(previous.top ?? 0, edge),
    bottom: Math.max(previous.bottom ?? 0, edge),
    left: Math.max(previous.left ?? 0, edge),
    right: Math.max(previous.right ?? 0, edge),
  };
}

export function controlState(disabled: boolean, busy: boolean, pressed: boolean, focus: boolean, hover: boolean) {
  return busy ? 'loading' : disabled ? 'disabled' : pressed ? 'pressed'
    : focus ? 'focus-visible' : hover ? 'hover' : 'default';
}
