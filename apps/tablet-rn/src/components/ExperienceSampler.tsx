import React, { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { runOnJS, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { friction } from '../data/friction';

// Fixed budget to make 60 Hz and high refresh tablets comparable at a 60 fps target.
// This measures UI callbacks, never displayed frames or Apple's compositor hitches.
export function excessAt60Hz(dt: number) {
  'worklet';
  return dt > 25 ? dt - 1000 / 60 : 0;
}

function record(epoch: number, elapsed: number, excess: number, intervals: number) {
  friction.frames(epoch, elapsed, excess, intervals);
}

const ForegroundSampler = React.memo(function ForegroundSampler({ epoch }: { epoch: number }) {
  const elapsed = useSharedValue(0);
  const excess = useSharedValue(0);
  const intervals = useSharedValue(0);
  useFrameCallback(({ timeSincePreviousFrame: dt }) => {
    'worklet';
    if (dt == null || !Number.isFinite(dt) || dt <= 0) return;
    elapsed.value += dt;
    excess.value += excessAt60Hz(dt);
    intervals.value += 1;
    if (elapsed.value >= 1000) {
      runOnJS(record)(epoch, elapsed.value, excess.value, intervals.value);
      elapsed.value = 0;
      excess.value = 0;
      intervals.value = 0;
    }
  });
  return null;
});

export const ExperienceSampler = React.memo(function ExperienceSampler({ epoch }: { epoch: number }) {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setActive(state === 'active'));
    setActive(AppState.currentState === 'active');
    return () => {
      listener.remove();
      void friction.snapshot();
    };
  }, []);
  return active ? <ForegroundSampler key={epoch} epoch={epoch} /> : null;
});
