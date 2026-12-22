import type { ImageSource } from 'expo-image';
import React, { useState } from 'react';
import { AudioProgressPill } from '../../components/AudioProgressPill';
import type { ClueCard } from '../../data/models';
import type { ChatAvatarSource } from '../../v2-pages/kitExtra';
import type { FrameProps } from '../../v2/Frame';
import type { Clue, ClueImage } from '../clueLayout';
import { useHoldMic } from '../mic';
import { Secret, type SecretItem } from '../Secret';
import { Talk, type TalkMessage } from '../Talk';

const QUESTIONS: SecretItem[] = [
  { id: 'a', kind: 'SecretText', title: '第一个梦境代表了什么？' },
  { id: 'b', kind: 'SecretChoice', title: '你要把钥匙交出去吗？', options: ['交', '不交', '先问问别人'] },
  { id: 'c', kind: 'Passcode', title: '手机的锁屏密码' },
];
const LONG = '各位，现在是凌晨零点四十。你们已经把第一轮能查的地方都走了一遍。接下来请每个人用两分钟说说自己醒来之前最后记得的事，**从小野开始，顺时针**。别人说话的时候先不要打断，有想问的记下来，等六个人都说完再一起问。说完以后，大家可以回到「查」里再看一遍案发现场。';

/** 说。t27 对话、t28 话里的卡、t29 附卡、t30 要提示、t31 私密答案、t33 一起翻、t35 只给主持人、t52 音频、t53 进下一环；talk-none、talk-long、talk-busy、talk-speak、talk-stream、talk-many、talk-fail、talk-rec、secret-pick、secret-code、secret-done。 */
export function DemoTalk({ state, on, clues, people, image, groupName, file }: {
  state: string; on: (key: string) => string | null; clues: readonly Clue[]; people: readonly { id: string; name: string; face: ImageSource | null }[]; image: ClueImage; groupName: (key: string) => string; file: (name: string) => ImageSource;
}) {
  const [section, setSection] = useState<'talk' | 'whisper'>(['t35', 't52', 'talk-fail'].includes(state) ? 'whisper' : 'talk');
  const [draft, setDraft] = useState(state === 't29' ? '这张是不是说反了' : on('draft') ?? '');
  const [attached, setAttached] = useState<string[]>(state === 't29' ? ['c5-1'] : []);
  const [open, setOpen] = useState(/^(t31|secret)/.test(state)), [at, setAt] = useState(state === 'secret-pick' ? 1 : state === 'secret-code' ? 2 : 0);
  const [answers, setAnswers] = useState<Record<string, string>>(state === 't31' ? { a: '是她一直没说出口的那件事' } : {}), [picks, setPicks] = useState<Record<string, string[]>>({}), [done, setDone] = useState(state === 'secret-done');
  const [voice, setVoice] = useState<'idle' | 'recording'>(state === 'talk-rec' ? 'recording' : 'idle');
  const [more, setMore] = useState<TalkMessage[]>([]), [tip, setTip] = useState(on('tip'));
  const mic = useHoldMic();
  const face = (i: number): ChatAvatarSource => ({ kind: 'image', source: people[i]!.face!, fallbackName: people[i]!.name });
  const from = (i: number, text: string, extra: object = {}): TalkMessage => ({ id: `p${text}`, kind: 'peer', speakerId: people[i]!.id, speakerName: people[i]!.name, avatar: face(i), showHeader: true, text, ...extra });
  const host = (text: string, extra: object = {}): TalkMessage => ({ id: `h${text}`, kind: 'host', text, isLatest: false, showHeader: false, canReplay: true, onReplay: () => {}, ...extra });
  const seen = clues.filter(clue => clue.showBack);
  const talk: TalkMessage[] = state === 'talk-none' ? [] : state === 't28' ? [
    host('第一轮搜证开始，每人三次行动点。'), from(1, '我想查办公室大门。'),
    host('看案发现场的办公室大门，念给大家听。', { isLatest: true, clues: seen.slice(0, 6) }),
  ] : state === 'talk-many' ? [
    { id: 'f0', kind: 'flow', text: '序章' },
    ...Array.from({ length: 26 }, (_, k) => (k % 3 ? from(1 + (k % 5), ['我醒来的时候手里拿着画笔。', '@主持人 走廊的灯是谁关的？我记得十点以后就没人上来过，门卫那边也有登记。', '先看卷宗吧。'][k % 3]! + (k > 3 ? k : ''), { mentionsMe: k === 22 }) : host(`${['记下来，一会儿一起对。', '灯不是人关的，是跳闸。', '可以看，**别念出来**。'][k % 2]!}${k}`))),
    { id: 'f1', kind: 'flow', text: '第一轮搜证', latest: true }, host('抽到的线索必须公开。', { isLatest: true }),
  ] : [
    ...(state === 't53' ? [] : [host('翻开下篇，读完再说话。'), from(2, '陈述的时候能看本吗？'), host('可以看，别念出来。')]),
    { id: 'f', kind: 'flow', text: '案发现场、校园走访、初步调查', latest: true },
    host(state === 'talk-long' ? LONG : state === 't53' ? '这几组都在「查」里，点名字就能打开。' : '第一轮搜证开始，每人三次行动点，\n**抽到的线索必须公开**。', { isLatest: true, ...(state === 'talk-stream' && { revealedCount: 12, text: '第一轮搜证开始，每人三次' }) }),
  ];
  const whisper: TalkMessage[] = [
    { id: 'w1', kind: 'me', text: '我能不能不说自己去过二楼？', showHeader: true, sendState: 'sent' },
    host('可以先不说。要是有人直接问，就不能否认。', { isLatest: state !== 't52' }),
    ...(state === 't52' ? [host('', { id: 'audio', isLatest: true, canReplay: false, extra: <AudioProgressPill source="" isPrivate durationSeconds={72} demoFraction={0} demoPlaying={false} accessibilityLabel="只给你听的语音" /> })] : []),
    ...(state === 'talk-fail' ? [{ id: 'w2', kind: 'me', text: '那钥匙呢？', showHeader: true, sendState: 'failed', error: '主持人还在回应上一句', onResend: () => {} } as TalkMessage] : []),
  ];
  const frame: Omit<FrameProps, 'section'> = {
    onSection: to => { if (to === 'talk' || to === 'whisper') setSection(to); }, fresh: on('fresh') ? ['whisper'] : ['cards'], seat: { name: people[0]!.name, avatar: people[0]!.face, admin: on('admin') === '1' }, onSeat: () => {}, onDevices: () => {},
    phase: { number: 2, name: '第一轮搜证，你还能查三次' }, onPhase: () => {}, network: on('off') ? 'offline' : 'online', onReconnect: () => {}, onSettings: () => {}, mic: section === 'talk' && voice === 'idle' ? mic : null,
  };
  return (
    <Talk key={section} section={section} frame={frame} messages={[...(section === 'talk' ? talk : whisper), ...more]} roles={people.slice(1).map((x, i) => ({ id: x.id, name: x.name, avatar: face(i + 1) }))}
      hostAvatar={on('face') ? { kind: 'image', source: file('脸-4'), fallbackName: '主持' } : { kind: 'model', vendor: on('gpt') ? 'codex' : 'claude' }} meAvatar={face(0)} hostModelLabel={on('gpt') ? 'gpt-6.2-sol' : 'claude/opus-5.5'} onPressHostAvatar={() => {}} onPressMeAvatar={() => {}}
      isAdmin={on('admin') !== '0'} online={!on('off')} hostBusy={state === 'talk-busy'} waiting={on('queue') ? people.slice(1, 1 + Number(on('queue'))).map(x => x.name) : []} playback={state === 'talk-speak' ? 'speaking' : 'idle'} onTogglePlayback={() => {}} onStopPlayback={() => {}}
      advanceProposal={state === 't53' ? { phaseName: '补充调查', adminName: people[3]!.name, holdMs: 900, onConfirm: () => setTip('进去了'), onDismiss: () => {} } : null}
      adminNotice={!!on('notice')} downloadBanner={on('down') ? { state: on('down') === 'x' ? 'failed' : 'downloading', progress: 42 } : null}
      draft={draft} onDraftChange={setDraft} onSend={() => { setMore([...more, { id: `m${more.length}`, kind: 'me', text: draft, showHeader: true, sendState: 'sent', clues: clues.filter(x => attached.includes(x.id)) }]); setDraft(''); setAttached([]); }}
      attachedCardIds={attached} onAttachCardsChange={setAttached} voiceState={voice} voiceSeconds={14} onMicPress={() => setVoice(voice === 'idle' ? 'recording' : 'idle')} onVoiceCancel={() => setVoice('idle')} hostMentionOnly={!!on('at')} sendLocked={!!on('wait')}
      availableCards={clues} clueIndexCards={clues.map(x => ({ cardId: x.id, groupName: groupName(x.group), sourceOrder: x.order, isAvailable: true, displayName: '', hasBack: x.hasBack }) as unknown as ClueCard)} clueImage={image} groupName={key => groupName(key)}
      onFlipClue={() => {}} onToggleClueSeen={() => {}} onClueShown={() => {}} tip={tip} onDismissTip={() => setTip(null)}
      hintTopicStates={[['密码从哪来', 1], ['第一个梦境代表什么', 0], ['那晚听到过哪些声音', 2], ...(state === 'hint-many' ? [['她最后见到的人是谁，为什么没有告诉其他人', 3], ['画室', 1]] : [])].map(([topicLabel, n]) => ({ topicLabel: String(topicLabel), hintLevelGiven: Number(n), maxHintLevel: 3, isExhausted: n === 3, isSolved: false }))} onRequestHint={() => setTip('已经跟主持人说了')}
      question={(/^(t31|secret)/.test(state) || on('ask')) && <Secret items={QUESTIONS} drafts={answers} selections={picks} activeIndex={at} onChangeIndex={setAt} expanded={open} onToggleExpanded={setOpen} submitted={done} canEdit online={!on('off')} belowDownload={!!on('down')} submittedCount={3} requiredCount={6}
        onChangeDraft={(id, text) => setAnswers({ ...answers, [id]: text })} onToggleOption={(id, option) => setPicks({ ...picks, [id]: [option] })} onSubmit={() => setDone(true)} onStartEdit={() => setDone(false)} />} />
  );
}
