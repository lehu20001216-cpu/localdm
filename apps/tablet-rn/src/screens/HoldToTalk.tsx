import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { nextRecordingSequence } from '../data/api';
import { useAppState } from '../data/AppStateContext';
import type { PendingVoiceRecording } from '../data/appState';
import { seatImageSource } from '../data/pageImages';
import { formatQuotedComposerDraft } from '../data/readerNotes';
import { isTaskIdentityCurrent, type TabletTaskIdentity } from '../data/taskIdentity';
import { isRecordingSaved, useVoiceRecorderController } from '../data/useVoiceRecorderController';
import { HoldToTalk, holdZone, segAt, type HoldMode } from '../v3/HoldToTalk';
import { Mic, type MicHandlers } from '../v3/mic';
import { useV3 } from '../v3/theme';
import { V2Screen } from './V2Screen';

/** 短于这个就当是点了一下：不用一直按着，说完再点一下。 */
const TAP_MS = 300;
/** 写好的字停多久再发，长句多留点时间看。 */
export const reviewMs = (text: string) => Math.min(5000, 1500 + text.length * 40);

/** 前面有谁在等主持人。asking 按先后排，第一个是正在被回应的。 */
export function aheadText(asking: readonly string[], me: string | undefined, hostBusy: boolean): { name: string; text: string } | null {
  const others = [...new Set(asking.filter(name => name !== me))];
  if (others.length === 1) return { name: others[0]!, text: `${others[0]}先问的，说完就轮到你` };
  if (others.length > 1) return { name: others[0]!, text: `前面有${others.slice(0, 3).join('、')}${others.length > 3 ? `等 ${others.length} 人` : ''}，说完就轮到你` };
  if (asking.length > 0) return { name: me ?? '你', text: '你上一句还没答完，这句排在后面' };
  return hostBusy ? { name: '主持人', text: '主持人说完就轮到你' } : null;
}

interface Heard { text: string; identity: TabletTaskIdentity; voice: PendingVoiceRecording | null; problem?: string }
// 上次选的发法，应用开着就一直记着
let lastMode: HoldMode = 'text';

export function HoldToTalkProvider({ children }: { children: React.ReactNode }) {
  const app = useAppState();
  const handlers = useRef<MicHandlers | null>(null);
  // 话筒传给每一页，不能因为录音计时每次都换
  const mic = useMemo<MicHandlers>(() => ({
    onDown: (x, y) => handlers.current?.onDown(x, y), onMove: (x, y) => handlers.current?.onMove(x, y),
    onUp: () => handlers.current?.onUp(), onAbort: () => handlers.current?.onAbort(), onToggle: () => handlers.current?.onToggle(),
  }), []);
  return (
    <Mic.Provider value={app.myRoleId ? mic : null}>
      {children}
      <V2Screen><Holding handlers={handlers} mic={mic} /></V2Screen>
    </Mic.Provider>
  );
}

function Holding({ handlers, mic }: { handlers: React.RefObject<MicHandlers | null>; mic: MicHandlers }) {
  const app = useAppState();
  const v3 = useV3();
  const [open, setOpen] = useState(false), [free, setFree] = useState(false), [away, setAway] = useState(false);
  const [mode, setModeState] = useState<HoldMode>(lastMode);
  const [fail, setFail] = useState<string | null>(null), [heard, setHeard] = useState<Heard | null>(null), [sending, setSending] = useState(false);
  // 手势比界面刷新快，进行到哪一步以这里为准。done 是已经有结果，写好了字或没录成
  const live = useRef({ open: false, at: 0, from: { x: 0, y: 0 }, away: false, free: false, byHand: true, started: false, done: false, failed: false, id: '', seq: 0 });
  const signal = useRef<Promise<unknown> | null>(null);
  const setMode = (next: HoldMode) => { lastMode = next; setModeState(next); };

  const close = useCallback(() => {
    live.current.open = false;
    setOpen(false); setFail(null); setHeard(null); setSending(false);
  }, []);
  const failed = useCallback((message: string) => {
    if (!live.current.open) return;
    live.current.done = live.current.failed = true;
    setFail(message);
  }, []);

  const recorder = useVoiceRecorderController<number>({
    app,
    // 主持人在想的时候也能说，电脑那边会排队；正在念的，电脑收到开录通知会自己停
    hostBusy: false, hostSpeaking: false,
    getDraft: () => '',
    keepRecording: () => lastMode === 'voice',
    messages: {
      webUnsupported: '网页上不能录音，去「说」里打字',
      requireRole: '连上电脑、选好角色再说',
      emptyRecording: '没录到声音，再按住说一次',
      invalidWav: '没录到声音，再按住说一次',
      forbidden: '选好角色再说',
      emptyRecognition: '没听清，再按住说一次',
      emptyFallback: '没听清，再按住说一次',
      backgroundInterrupted: '刚才被打断了，再按住说一次',
    },
    onError: failed,
    onBeforeRecord: () => nextRecordingSequence(),
    onRecordStarted: (identity, seq) => {
      const id = Crypto.randomUUID();
      Object.assign(live.current, { started: true, id, seq });
      signal.current = identity.api.notifySpeechStarted({
        sessionId: identity.sessionId!, generation: identity.generation!, roleId: identity.roleId!, recordingId: id, recordingSeq: seq,
      }).catch(() => undefined);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    },
    onSessionEnded: async identity => {
      const { id, seq } = live.current;
      if (!identity || !id) return;
      await signal.current;
      // 没送到也不要紧，录音占用会自动过期
      await identity.api.notifySpeechEnded(id, seq).catch(() => undefined);
    },
    uploadAudio: async ({ identity, wav, contentType, isCurrent }) => {
      const { id, seq } = live.current;
      await signal.current;
      return isCurrent() ? identity.api.postAudio(wav, contentType, id, seq) : null;
    },
    extractServerRecordingSaved: isRecordingSaved,
    onCommit: ({ after, serverRecordingSaved, identity }) => {
      const { open: still, id, seq } = live.current;
      if (!still) return;
      live.current.done = true;
      setHeard({ text: after, identity, voice: serverRecordingSaved ? { identity, recordingId: id, recordingSeq: seq } : null });
      if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    },
  });

  const start = (byHand: boolean, x = 0, y = 0) => {
    // 没录成的提示还在时可以直接再按；上一段还在收尾就不行
    if ((live.current.open && !live.current.failed) || recorder.voiceMode !== 'idle' || recorder.voiceBusy) return;
    const mine = live.current = { open: true, at: Date.now(), from: { x, y }, away: false, free: !byHand, byHand, started: false, done: false, failed: false, id: '', seq: 0 };
    signal.current = null;
    setFail(null); setHeard(null); setAway(false); setFree(!byHand); setOpen(true);
    if (!app.online) { failed('和电脑断开了，连上再说'); return; }
    void recorder.startVoice().then(() => { if (live.current === mine && mine.open && !mine.started && !mine.done) close(); });
  };
  const cancel = () => { void recorder.cancelVoice(); close(); };
  const stop = () => {
    const mine = live.current;
    if (!mine.started) {
      // 第一次用会弹权限窗口，这时手已经松开了
      void recorder.cancelVoice();
      failed('还没开始录，再按住说一次');
      return;
    }
    void recorder.stopVoice().then(() => { if (live.current === mine && !mine.done) failed('没听清，再按住说一次'); });
  };
  handlers.current = {
    onDown: (x, y) => start(true, x, y),
    onMove: (x, y) => {
      const now = live.current;
      if (!now.open || now.free || now.done) return;
      const zone = holdZone(now.from, { x, y }, segAt(v3));
      if ((zone === 'text' || zone === 'voice') && zone !== lastMode) { setMode(zone); void Haptics.selectionAsync(); }
      if (now.away !== (zone === 'away')) { now.away = zone === 'away'; setAway(now.away); void Haptics.selectionAsync(); }
    },
    onUp: () => {
      const now = live.current;
      if (!now.open || now.free || now.done) return;
      if (now.away) cancel();
      else if (Date.now() - now.at < TAP_MS) { now.free = true; setFree(true); }
      else stop();
    },
    onAbort: () => { const now = live.current; if (now.open && !now.free && !now.done) cancel(); },
    onToggle: () => { if (!live.current.open || live.current.failed) start(false); else if (!live.current.done) stop(); },
  };

  // 换局、换座位时录音会被直接取消，没有任何回调
  useEffect(() => {
    if (open && recorder.voiceMode === 'idle' && live.current.started && !live.current.done) close();
  }, [close, open, recorder.voiceMode]);
  useEffect(() => {
    if (fail === null) return;
    const id = setTimeout(close, 3200);
    return () => clearTimeout(id);
  }, [close, fail]);

  const send = async () => {
    if (!heard || sending) return;
    if (!isTaskIdentityCurrent(app, heard.identity)) { close(); return; }
    const mine = live.current;
    setSending(true);
    const text = app.hostMentionOnly ? formatQuotedComposerDraft(heard.text, { mentionHost: true }) : heard.text;
    const result = await app.say(text, mode === 'voice' && heard.voice ? { recordingId: heard.voice.recordingId, recordingSeq: heard.voice.recordingSeq } : undefined);
    if (live.current !== mine || !mine.open) return;
    if (result.ok) { app.select('talk'); close(); return; }
    setSending(false);
    setHeard({ ...heard, problem: result.message });
  };
  const sendRef = useRef(send);
  sendRef.current = send;
  // 读屏来不及在倒计时里点「改一下」，就等他自己发
  const sendIn = heard && !heard.problem && live.current.byHand ? reviewMs(heard.text) : null;
  useEffect(() => {
    if (sendIn === null) return;
    const id = setTimeout(() => void sendRef.current(), sendIn);
    return () => clearTimeout(id);
  }, [sendIn]);

  if (!open) return null;
  const ahead = aheadText(app.hostAsking ?? [], app.myRole?.displayName, app.hostBusy);
  const seat = ahead && app.catalog.roles.find(r => r.displayName === ahead.name)?.seatImage;
  return (
    <HoldToTalk phase={fail !== null || heard?.problem ? 'fail' : heard ? 'review' : recorder.voiceMode === 'transcribing' ? 'write' : 'listen'}
      text={fail ?? heard?.text ?? ''} problem={heard?.problem} ahead={ahead && { ...ahead, face: seat && app.api ? seatImageSource(app.api, seat) ?? null : null }}
      mode={mode} onMode={setMode} away={away} free={free} seconds={recorder.secs} sendIn={sendIn} sending={sending} voiceLost={mode === 'voice' && !!heard && !heard.voice}
      mic={mic} onCancel={cancel} onSend={() => void send()}
      onEdit={() => {
        if (!heard) return;
        app.prefillComposer({ target: 'talk', mentionHost: app.hostMentionOnly, text: heard.text, voice: mode === 'voice' ? heard.voice : null });
        app.select('talk');
        close();
      }} />
  );
}
