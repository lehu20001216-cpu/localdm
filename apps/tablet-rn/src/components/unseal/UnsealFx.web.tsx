import { useEffect } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import type { UnsealKind } from './kinds';

export const FX_PAD = 160;

export function UnsealFx({ onDone }: {
  kind: UnsealKind;
  width: number;
  height: number;
  paperColor: string;
  clock: SharedValue<number>;
  onDone: () => void;
}) {
  useEffect(() => {
    onDone();
  }, [onDone]);
  return null;
}
