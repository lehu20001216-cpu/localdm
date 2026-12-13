import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { dur } from '../theme/design';
import { playSfx } from '../utils/sfx';

export const HOLD_ACTION_MS = 800;
const HOLD_DECAY_MS = Math.max(1, dur('common.holdDecay'));
type HoldFrameHandle =
  | { kind: 'raf'; id: number }
  | { kind: 'timeout'; id: ReturnType<typeof setTimeout> };

function scheduleHoldFrame(cb: () => void): HoldFrameHandle {
  if (typeof requestAnimationFrame === 'function') {
    return { kind: 'raf', id: requestAnimationFrame(() => cb()) };
  }
  return { kind: 'timeout', id: setTimeout(cb, 16) };
}

function cancelHoldFrame(handle: HoldFrameHandle | null): void {
  if (!handle) return;
  if (handle.kind === 'raf') {
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(handle.id);
    }
  } else {
    clearTimeout(handle.id);
  }
}

export function usePhaseHold(prefersReducedMotion: boolean) {
  const [holdKey, setHoldKey] = useState<string | null>(null);
  const [holdProg, setHoldProg] = useState(0);
  const holdFrameRef = useRef<HoldFrameHandle | null>(null);
  const holdModeRef = useRef<'idle' | 'hold' | 'decay'>('idle');
  const holdProgRef = useRef(0);
  const activeHoldKeyRef = useRef<string | null>(null);
  const activeHoldSignatureRef = useRef<string | null>(null);
  const holdTokenRef = useRef(0);
  const holdCallbackRef = useRef<(() => void) | null>(null);
  const isHoldValidRef = useRef<() => boolean>(() => false);

  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const prefersReducedMotionRef = useRef(prefersReducedMotion);
  prefersReducedMotionRef.current = prefersReducedMotion;
  const clearHold = useCallback(
    (animateBack = false) => {
      cancelHoldFrame(holdFrameRef.current);
      holdFrameRef.current = null;
      holdTokenRef.current += 1;
      holdCallbackRef.current = null;
      activeHoldKeyRef.current = null;
      activeHoldSignatureRef.current = null;

      const currentProg = holdProgRef.current;
      if (prefersReducedMotionRef.current || !animateBack || currentProg <= 0.02) {
        holdModeRef.current = 'idle';
        holdProgRef.current = 0;
        setHoldKey(null);
        setHoldProg(0);
        return;
      }
      const token = holdTokenRef.current;
      holdModeRef.current = 'decay';
      const startVal = currentProg;
      const t0 = Date.now();
      const tickBack = () => {
        if (
          !mountedRef.current ||
          holdTokenRef.current !== token ||
          holdModeRef.current !== 'decay'
        ) {
          return;
        }
        const t = Math.min(1, (Date.now() - t0) / HOLD_DECAY_MS);
        const nextVal = startVal * (1 - t);
        holdProgRef.current = nextVal;
        setHoldProg(nextVal);
        if (t >= 1) {
          holdFrameRef.current = null;
          holdModeRef.current = 'idle';
          holdProgRef.current = 0;
          setHoldKey(null);
          setHoldProg(0);
          return;
        }
        holdFrameRef.current = scheduleHoldFrame(tickBack);
      };
      holdFrameRef.current = scheduleHoldFrame(tickBack);
    },
    [],
  );

  const cancelHoldImmediate = useCallback(() => {
    clearHold(false);
  }, [clearHold]);

  const beginHold = useCallback(
    (key: string, signature: string, durationMs: number, onComplete: () => void) => {
      if (activeHoldKeyRef.current !== null || submittingRef.current) return;
      cancelHoldFrame(holdFrameRef.current);
      holdFrameRef.current = null;
      holdTokenRef.current += 1;
      const token = holdTokenRef.current;

      holdModeRef.current = 'hold';
      activeHoldKeyRef.current = key;
      activeHoldSignatureRef.current = signature;
      holdCallbackRef.current = onComplete;
      holdProgRef.current = 0;
      setHoldKey(key);
      setHoldProg(0);
      playSfx('down');

      const t0 = Date.now();
      const safeDuration = Math.max(1, durationMs);
      const tick = () => {
        if (
          !mountedRef.current ||
          holdTokenRef.current !== token ||
          holdModeRef.current !== 'hold' ||
          activeHoldKeyRef.current !== key
        ) {
          return;
        }
        if (!isHoldValidRef.current()) {
          clearHold(false);
          return;
        }
        const p = Math.min(1, (Date.now() - t0) / safeDuration);
        if (p >= 1) {
          holdFrameRef.current = null;
          holdModeRef.current = 'idle';
          activeHoldKeyRef.current = null;
          activeHoldSignatureRef.current = null;
          const cb = holdCallbackRef.current;
          holdCallbackRef.current = null;
          holdProgRef.current = 0;
          setHoldKey(null);
          setHoldProg(0);
          playSfx('done');
          cb?.();
          return;
        }
        holdProgRef.current = p;
        setHoldProg(p);
        holdFrameRef.current = scheduleHoldFrame(tick);
      };
      holdFrameRef.current = scheduleHoldFrame(tick);
    },
    [clearHold],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelHoldFrame(holdFrameRef.current);
      holdFrameRef.current = null;
      holdTokenRef.current += 1;
      holdCallbackRef.current = null;
      activeHoldKeyRef.current = null;
      activeHoldSignatureRef.current = null;
      submittingRef.current = false;
    };
  }, []);

  return { holdKey, holdProg, holdModeRef, activeHoldKeyRef, activeHoldSignatureRef,
    holdCallbackRef, isHoldValidRef, mountedRef, submittingRef, clearHold, cancelHoldImmediate, beginHold };
}

export function PhaseHoldFill({progress, color, testID}: {progress:number; color:string; testID:string}) {
  if (progress <= 0) return null;
  return <View testID={testID} pointerEvents="none" style={{
    position:'absolute', left:0, top:0, bottom:0,
    width:(Math.round(progress * 100) + '%') as `${number}%`, backgroundColor:color,
  }} />;
}
