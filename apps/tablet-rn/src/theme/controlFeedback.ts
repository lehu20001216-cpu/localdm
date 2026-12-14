import { useEffect, useState } from 'react';
import * as R from 'react-native-reanimated';
import { MOTION } from './tokens';
import { timing } from './designEasing';
import { controlState } from './touch';

// Keep the authored downstroke. Releasing interrupts it and springs back from
// the current scale, independently of any hold-to-confirm progress clock.
export function setPressScale(scale: R.SharedValue<number>, down: ReturnType<typeof timing> | null, reduced: boolean) {
  if (typeof R.cancelAnimation === 'function') R.cancelAnimation(scale);
  if (reduced) { scale.value = 1; return; }
  scale.value = down ? R.withTiming(MOTION.pressScale, down)
    : typeof R.withSpring === 'function' ? R.withSpring(1, MOTION.springConfig) : 1;
}

export function useControlFeedback(reduced: boolean, disabled: boolean, busy = false) {
  const [focus, setFocus] = useState(false);
  const [hover, setHover] = useState(false);
  const [pressed, setPressed] = useState(false);
  const scale = R.useSharedValue(1);
  const locked = busy || disabled;
  const state = controlState(disabled, busy, pressed, focus, hover);
  const animation = R.useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  useEffect(() => {
    if (reduced || locked) setPressScale(scale, null, true);
    if (locked) { setFocus(false); setHover(false); setPressed(false); }
    return () => { if (typeof R.cancelAnimation === 'function') R.cancelAnimation(scale); };
  }, [locked, reduced, scale]);

  function release() {
    setPressed(false);
    setPressScale(scale, null, reduced || locked);
  }
  return {
    state, animation,
    events: {
      onPressIn() {
        if (!locked) { setPressed(true); setPressScale(scale, timing('common.pressScale'), reduced); }
      },
      onPressOut: release,
      onHoverIn: () => setHover(!locked),
      onHoverOut: () => setHover(false),
      onFocus: () => setFocus(!locked),
      onBlur() { setFocus(false); release(); },
    },
  };
}
