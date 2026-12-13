import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { runOnJS, useAnimatedReaction, type SharedValue } from 'react-native-reanimated';

// Loading an image is not reading it. Both sides and adjacent slots may be mounted
// off screen; only a displayed image on the enlarged, settled content face counts.
export function usePresentedCard(
  id: string | undefined,
  active: boolean,
  report: ((id: string) => void) | undefined,
  presentation: SharedValue<number>,
  flip?: SharedValue<number>,
  contentAngle = 1,
  position?: SharedValue<number>,
  slot = 0,
) {
  const [rendered, setRendered] = useState<string>();
  const [settled, setSettled] = useState(false);
  const [foreground, setForeground] = useState(!AppState?.currentState || AppState.currentState === 'active');
  const sent = useRef<string | undefined>(undefined);
  useEffect(() => {
    const listener = AppState?.addEventListener?.('change', state => setForeground(state === 'active'));
    return () => listener?.remove();
  }, []);
  useAnimatedReaction(
    () => active && presentation.value >= 0.99 &&
      (!flip || Math.abs(flip.value - contentAngle) < 0.01) &&
      (!position || Math.abs(position.value - slot) < 0.02),
    (ready, previous) => {
      if (ready !== previous) runOnJS(setSettled)(ready);
    },
    [active, presentation, flip, contentAngle, position, slot],
  );
  useEffect(() => {
    if (!active || !settled || !foreground || !id || rendered !== id || !report || sent.current === id) return;
    sent.current = id;
    report(id);
  }, [active, foreground, id, rendered, report, settled]);
  return { onDisplay: () => setRendered(id), onError: () => setRendered(undefined) };
}
