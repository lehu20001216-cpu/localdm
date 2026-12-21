import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '../data/AppStateContext';
import {
  computeRoundCountdownRemainingSeconds, createRoundCountdownAnchor, roundCountdownTransitionKey, type RoundCountdownAnchor,
} from '../data/models';
import { Mark, T } from '../v3/kit';

/** 本环节倒计时：以电脑给的剩余秒数为准，本机每秒往下走。 */
export function useRoundCountdown() {
  const raw = useAppState().ui?.countdown;
  const countdown = raw && raw.status !== 'Idle' ? raw : null;
  const key = useMemo(() => roundCountdownTransitionKey(countdown), [countdown]);
  const running = countdown?.status === 'Running';
  const latest = useRef(countdown);
  latest.current = countdown;
  const [now, setNow] = useState(() => Date.now());
  const [anchor, setAnchor] = useState<RoundCountdownAnchor | null>(null);
  useEffect(() => {
    if (!running || !key) { setAnchor(null); return; }
    const at = Date.now();
    setAnchor(createRoundCountdownAnchor(latest.current, at));
    setNow(at);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [key, running]);
  const remaining = useMemo(() => computeRoundCountdownRemainingSeconds(countdown, now, anchor), [countdown, now, anchor]);
  return { countdown, remaining };
}

/** 顶栏里的时间。单独成组件，每秒只重画这几个字。 */
export function RoundCountdown() {
  const { countdown, remaining } = useRoundCountdown();
  if (!countdown || remaining === null) return null;
  const left = Math.max(0, Math.floor(remaining));
  const clock = [Math.floor(left / 60), left % 60].map(n => String(n).padStart(2, '0')).join(':');
  if (countdown.status === 'Expired' || left === 0) return <Mark testID="tablet-countdown-text">时间到</Mark>;
  if (countdown.status === 'Paused') return <T testID="tablet-countdown-text" dim={2} lines={1}>{`已暂停 ${clock}`}</T>;
  return left <= 60
    ? <Mark testID="tablet-countdown-text" size={20}>{clock}</Mark>
    : <T testID="tablet-countdown-text" song bold size={22} lines={1} style={{ fontVariant: ['tabular-nums'] }}>{clock}</T>;
}
