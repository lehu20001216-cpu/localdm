import type { ImageSource } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { HoldToTalk, holdZone, segAt, type HoldMode, type HoldToTalkProps } from '../HoldToTalk';
import { Mic, type MicHandlers } from '../mic';
import { useV3 } from '../theme';

const SAID = '我想查办公室大门，再看一下门锁是不是从里面反锁的';
const LONG = `${SAID}。${'还有走廊那盏灯，十点以后是谁关的，门卫那边有没有登记，'.repeat(3)}最后想问画室的钥匙一共有几把。`;
const FIXED: Record<string, Partial<HoldToTalkProps>> = {
  't32': { phase: 'listen' }, 'hold-free': { phase: 'listen', free: true }, 'hold-away': { phase: 'listen', away: true }, 'hold-write': { phase: 'write' },
  'hold-review': { phase: 'review', text: SAID }, 'hold-long': { phase: 'review', text: LONG }, 'hold-lost': { phase: 'review', text: SAID, voiceLost: true, mode: 'voice' },
  'hold-fail': { phase: 'fail', text: '没听清，再按住说一次' }, 'hold-unsent': { phase: 'fail', text: SAID, problem: '发得太快了，请稍等一下。' },
};

/** 按住说。t32、hold-free 点一下开始、hold-away 滑去取消、hold-write、hold-review、hold-long、hold-lost、hold-fail、hold-unsent；其他页按话筒能走一遍假的。 */
export function DemoHold({ state, face, children }: { state: string; face: ImageSource; children: React.ReactNode }) {
  const v = useV3();
  const fixed = FIXED[state];
  const [phase, setPhase] = useState<HoldToTalkProps['phase'] | null>(null), [mode, setMode] = useState<HoldMode>('text');
  const [away, setAway] = useState(false), [free, setFree] = useState(false), [seconds, setSeconds] = useState(0);
  const from = useRef({ x: 0, y: 0, at: 0 });
  useEffect(() => {
    if (phase !== 'listen' && phase !== 'write') return;
    const id = setInterval(() => (phase === 'listen' ? setSeconds(n => n + 1) : setPhase('review')), 1000);
    return () => clearInterval(id);
  }, [phase]);
  const start = (hands: boolean) => { setSeconds(0); setAway(false); setFree(hands); setPhase('listen'); };
  const mic: MicHandlers = {
    onDown: (x, y) => { from.current = { x, y, at: Date.now() }; start(false); },
    onMove: (x, y) => {
      if (free) return;
      const zone = holdZone(from.current, { x, y }, segAt(v));
      if (zone === 'text' || zone === 'voice') setMode(zone);
      setAway(zone === 'away');
    },
    onUp: () => { if (away) setPhase(null); else if (Date.now() - from.current.at < 300) setFree(true); else setPhase('write'); },
    onAbort: () => setPhase(null),
    onToggle: () => { if (phase === 'listen') setPhase('write'); else start(true); },
  };
  const shown = fixed ?? (phase && { phase, text: SAID, away, free });
  return (
    <Mic.Provider value={mic}>
      {children}
      {shown && <HoldToTalk phase="listen" text="" mode={mode} onMode={setMode} seconds={fixed ? 7 : seconds} sendIn={shown.phase === 'review' ? (fixed ? 600_000 : 3000) : null} mic={mic}
        ahead={{ text: '酒井艺先问的，说完就轮到你', name: '酒井艺', face }} onCancel={() => setPhase(null)} onEdit={() => setPhase(null)} onSend={() => setPhase(null)} {...shown} />}
    </Mic.Provider>
  );
}
