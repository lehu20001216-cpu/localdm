/**
 * 「说」和「只给主持人」的控制层：发送、草稿、附卡、录音、提示、推进、重试。
 * 只看交给界面的那份数据和回调，不碰界面长什么样；界面本身由 v3Talk.test.tsx 管。
 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TalkBinding, WhisperBinding } from '../src/screens/ChatPort';
import { TalkScreen, type TalkDraftState } from '../src/screens/TalkScreen';
import { WhisperScreen } from '../src/screens/WhisperScreen';

let mockApp: any;
let mockVoice: any;
let mockVoiceOptions: any;

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/data/useVoiceRecorderController', () => ({
  mergeVoiceDraftText: (before: string, added: string) => ({ after: before + added }),
  useVoiceRecorderController: (options: any) => { mockVoiceOptions = options; return mockVoice; },
}));
jest.mock('../src/data/api', () => ({ nextRecordingSequence: jest.fn(async () => 7) }));
jest.mock('../src/components/ClueAttachmentControl', () => ({ MAX_ATTACHED_CARDS: 3 }));
jest.mock('../src/components/SecretSubmissionCard', () => ({ SecretSubmissionCard: () => null }));
jest.mock('../src/components/usePhaseHold', () => ({ HOLD_ACTION_MS: 600 }));
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'rec-1' }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => {}), notificationAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light' }, NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const card = (id: string) => ({ cardId: id, groupName: '大厅', isAvailable: true, hasBack: false });
const makeApp = (over: object = {}) => ({
  online: true, hostBusy: false, hostSpeaking: false, hostMentionOnly: false, isAdmin: false,
  api: { notifySpeechStarted: jest.fn(async () => {}), notifySpeechEnded: jest.fn(async () => {}), postAudio: jest.fn(async () => ({})), transcribeWhisperAudio: jest.fn(async () => ({})) },
  sessionId: 's1', generation: 1, myRoleId: 'r1', taskIdentityEpoch: 0, readerAuthorizationPending: false,
  pendingComposerPrefill: null as any, pendingWhisper: null as any,
  catalog: { cards: ['a', 'b', 'c', 'd'].map(card) },
  messages: [], ui: { sessionId: 's1', contentGeneration: 1, phaseId: 'p1', revision: 1 } as any,
  say: jest.fn(async () => ({ ok: true, message: '' })), whisper: jest.fn(async () => ({ ok: true, message: '' })),
  requestHint: jest.fn(async () => ({ ok: true, message: '已请求提示' })), executeFlow: jest.fn(async () => ({ ok: true, message: '' })),
  replayMessage: jest.fn(async () => ({ ok: false, message: '这条不能重播' })), stopSpeaking: jest.fn(),
  consumeComposerPrefill(target: string) {
    const item = this.pendingComposerPrefill;
    if (item?.target !== target) return null;
    this.pendingComposerPrefill = null;
    return item;
  },
  ...over,
});

/** 真 app 是同一个对象原地变化，测试也这么改。 */
let root: Root;
let dom: JSDOM;
let talk: TalkBinding;
let whisper: WhisperBinding;
const showTalk = (props: Partial<React.ComponentProps<typeof TalkScreen>> = {}) =>
  act(async () => root.render(<TalkScreen {...props} renderChat={binding => { talk = binding; return <i />; }} />));
const showWhisper = () =>
  act(async () => root.render(<WhisperScreen renderChat={binding => { whisper = binding; return <i />; }} />));
const later = <T,>() => { let done!: (value: T) => void; const promise = new Promise<T>(resolve => { done = resolve; }); return { promise, done }; };

beforeEach(() => {
  dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(dom.window.document.getElementById('root')!);
  mockApp = makeApp();
  mockVoice = { voiceActive: false, voiceMode: 'idle', voiceBusy: false, secs: 0, interruptionMessage: null, clearInterruption: jest.fn(), toggleVoice: jest.fn(), cancelVoice: jest.fn() };
});
afterEach(async () => { await act(async () => root.unmount()); dom.window.close(); jest.useRealTimers(); });

describe('说给大家', () => {
  test('发出去就清空，带上附的卡；没发成把话和卡都放回来并说原因', async () => {
    await showTalk();
    await act(async () => { talk.composer.onDraftChange('看这两张'); talk.composer.onAttachCardsChange(['a', 'b']); });
    await act(async () => talk.composer.onSend());
    expect(mockApp.say).toHaveBeenCalledWith('看这两张', expect.objectContaining({ attachedCardIds: ['a', 'b'] }));
    expect(talk.composer.draft).toBe('');
    expect(talk.composer.attachedCardIds).toEqual([]);

    mockApp.say.mockResolvedValueOnce({ ok: false, message: '没连上电脑' });
    await act(async () => { talk.composer.onDraftChange('再来'); talk.composer.onAttachCardsChange(['c']); });
    await act(async () => talk.composer.onSend());
    expect(mockApp.say).toHaveBeenLastCalledWith('再来', expect.objectContaining({ attachedCardId: 'c' }));
    expect(talk.composer.draft).toBe('再来');
    expect(talk.composer.attachedCardIds).toEqual(['c']);
    expect(talk.tip).toBe('没连上电脑');
  });

  test('等回执时又写了新的，没发成也不盖掉新写的', async () => {
    const reply = later<{ ok: boolean; message: string }>();
    mockApp.say.mockReturnValueOnce(reply.promise);
    await showTalk();
    await act(async () => talk.composer.onDraftChange('旧的'));
    await act(async () => talk.composer.onSend());
    await act(async () => talk.composer.onDraftChange('新的'));
    await act(async () => reply.done({ ok: false, message: '超时' }));
    expect(talk.composer.draft).toBe('新的');
  });

  test('等回执时换了人，上一个人的话不回到新的人手里', async () => {
    const reply = later<{ ok: boolean; message: string }>();
    mockApp.say.mockReturnValueOnce(reply.promise);
    await showTalk();
    await act(async () => talk.composer.onDraftChange('只有我知道'));
    await act(async () => talk.composer.onSend());
    mockApp.myRoleId = 'r2';
    await showTalk();
    await act(async () => reply.done({ ok: false, message: '超时' }));
    expect(talk.composer.draft).toBe('');
    expect(talk.tip).toBeNull();
  });

  test('断线、正在听写时不发，字都留着', async () => {
    mockApp.online = false;
    await showTalk();
    await act(async () => talk.composer.onDraftChange('留着'));
    await act(async () => talk.composer.onSend());
    expect(talk.tip).toContain('离线');
    mockApp.online = true; mockVoice.voiceBusy = true;
    await showTalk();
    await act(async () => talk.composer.onSend());
    expect(talk.tip).toContain('语音处理中');
    expect(mockApp.say).not.toHaveBeenCalled();
    expect(talk.composer.draft).toBe('留着');
    mockVoice.voiceBusy = false;
    await showTalk();
    await act(async () => talk.composer.onSend());
    expect(mockApp.say).toHaveBeenCalledTimes(1);
  });

  test('主持人在回别人时照样能发，排上队就说一声', async () => {
    mockApp.hostBusy = true;
    mockApp.say.mockResolvedValueOnce({ ok: true, message: '已排队等待主持人回应' });
    await showTalk();
    await act(async () => talk.composer.onDraftChange('@主持人 这是什么'));
    await act(async () => talk.composer.onSend());
    expect(mockApp.say).toHaveBeenCalledTimes(1);
    expect(talk.tip).toContain('排队');
    expect(mockVoiceOptions.hostBusy).toBe(false);
  });

  test('按住说写好的话拿来改：接在草稿后面，原声跟着', async () => {
    await showTalk();
    await act(async () => talk.composer.onDraftChange('先说一句。'));
    const identity = { api: mockApp.api, sessionId: 's1', generation: 1, roleId: 'r1', epoch: 0 };
    mockApp.pendingComposerPrefill = { target: 'talk', text: '门是谁开的', voice: { identity, recordingId: 'v1', recordingSeq: 3 } };
    await showTalk();
    expect(talk.composer.draft).toBe('先说一句。门是谁开的');
    await act(async () => talk.composer.onSend());
    expect(mockApp.say).toHaveBeenCalledWith('先说一句。门是谁开的', expect.objectContaining({ recordingId: 'v1', recordingSeq: 3 }));
  });

  test('从线索页带卡来问：附上卡、点好名；重复的和第四张说清楚', async () => {
    mockApp.pendingComposerPrefill = { target: 'talk', cardId: 'a', mentionHost: true };
    await showTalk();
    expect(talk.composer.attachedCardIds).toEqual(['a']);
    expect(talk.composer.draft).toContain('@主持人');
    mockApp.pendingComposerPrefill = { target: 'talk', cardId: 'a', mentionHost: true };
    await showTalk();
    expect(talk.tip).toBe('这张线索卡已在附件里');
    expect(talk.composer.draft.match(/@主持人/g)).toHaveLength(1);
    await act(async () => talk.composer.onAttachCardsChange(['a', 'b', 'c']));
    mockApp.pendingComposerPrefill = { target: 'talk', cardId: 'd' };
    await showTalk();
    expect(talk.composer.attachedCardIds).toEqual(['a', 'b', 'c']);
    expect(talk.tip).toContain('已满');
  });

  test('附着的卡没了就拿掉', async () => {
    await showTalk();
    await act(async () => talk.composer.onAttachCardsChange(['a', 'b']));
    mockApp.catalog = { cards: [card('b')] };
    await showTalk();
    expect(talk.composer.attachedCardIds).toEqual(['b']);
  });

  test('离开再回来草稿还在；换了人就是空的', async () => {
    let kept: TalkDraftState | undefined;
    await showTalk({ onDraftPersist: next => { kept = next; } });
    await act(async () => { talk.composer.onDraftChange('写到一半'); talk.composer.onAttachCardsChange(['a']); });
    await act(async () => root.render(null));
    await showTalk({ initialDraftState: kept });
    expect(talk.composer.draft).toBe('写到一半');
    expect(talk.composer.attachedCardIds).toEqual(['a']);
    mockApp.myRoleId = 'r2';
    await showTalk();
    expect(talk.composer.draft).toBe('');
  });

  test('听写进来的话带原声发；撤回去就不带', async () => {
    await showTalk();
    const dictate = async (saved: boolean) => {
      const identity = { api: mockApp.api, sessionId: 's1', generation: 1, roleId: 'r1', epoch: 0 };
      await act(async () => {
        mockVoiceOptions.onRecordStarted(identity, 7);
        mockVoiceOptions.onCommit({ before: '先前', after: '先前说的话', serverRecordingSaved: saved, identity });
      });
    };
    await dictate(true);
    expect(mockApp.api.notifySpeechStarted).toHaveBeenCalledWith(expect.objectContaining({ roleId: 'r1', recordingId: 'rec-1', recordingSeq: 7 }));
    expect(mockApp.say).not.toHaveBeenCalled();
    await act(async () => talk.composer.onSend());
    expect(mockApp.say).toHaveBeenLastCalledWith('先前说的话', expect.objectContaining({ recordingId: 'rec-1', recordingSeq: 7 }));

    await dictate(true);
    expect(talk.composer.canUndoVoice).toBe(true);
    await act(async () => talk.composer.onUndoVoice?.());
    expect(talk.composer.draft).toBe('先前');
    await act(async () => talk.composer.onSend());
    expect(mockApp.say.mock.lastCall[1].recordingId).toBeUndefined();

    await dictate(false);
    await act(async () => talk.composer.onSend());
    expect(mockApp.say.mock.lastCall[1].recordingId).toBeUndefined();
  });

  test('主持人在念时按话筒，先停念再录', async () => {
    mockApp.hostSpeaking = true;
    await showTalk();
    await act(async () => talk.composer.onMicPress());
    expect(mockApp.stopSpeaking.mock.invocationCallOrder[0]).toBeLessThan(mockVoice.toggleVoice.mock.invocationCallOrder[0]);
    await act(async () => talk.composer.onVoiceCancel?.());
    expect(mockVoice.cancelVoice).toHaveBeenCalledTimes(1);
  });

  test('录音被打断的话一直留着，点掉才走', async () => {
    jest.useFakeTimers();
    mockVoice.interruptionMessage = '录音已中断';
    await showTalk();
    await act(async () => { jest.advanceTimersByTime(20_000); });
    expect(talk.tip).toBe('录音已中断');
    await act(async () => talk.onDismiss());
    expect(talk.tip).toBeNull();
    expect(mockVoice.clearInterruption).toHaveBeenCalled();
  });

  test('要提示带上题目；给完的、没有的、忙的时候不要', async () => {
    mockApp.ui.hintTopics = ['动机'];
    mockApp.ui.hintTopicStates = [
      { topicLabel: '凶器', hintLevelGiven: 1, maxHintLevel: 3, isExhausted: false, isSolved: false },
      { topicLabel: '时间', hintLevelGiven: 3, maxHintLevel: 3, isExhausted: true, isSolved: false },
    ];
    await showTalk();
    await act(async () => talk.composer.onRequestHint?.('时间'));
    await act(async () => talk.composer.onRequestHint?.('没这题'));
    expect(mockApp.requestHint).not.toHaveBeenCalled();
    await act(async () => talk.composer.onRequestHint?.('动机'));
    await act(async () => talk.composer.onRequestHint?.('凶器'));
    expect(mockApp.requestHint.mock.calls).toEqual([['动机'], ['凶器']]);
    expect(talk.tip).toBe('已请求提示');
    mockApp.hostBusy = true;
    await showTalk();
    expect(talk.composer.hintDisabled).toBe(true);
    await act(async () => talk.composer.onRequestHint?.('动机'));
    expect(mockApp.requestHint).toHaveBeenCalledTimes(2);
  });

  test('推进：带着这一刻的局面去推；没推成留着，推成了收走', async () => {
    mockApp.isAdmin = true;
    mockApp.ui.controls = [{ kind: 'Advance', visible: true, enabled: true }];
    mockApp.ui.phases = [{ title: '一', status: 'Current' }, { title: '二', status: 'Upcoming' }];
    mockApp.executeFlow.mockResolvedValueOnce({ ok: false, message: '还差一项' });
    await showTalk();
    expect(talk.advance?.phaseName).toBe('二');
    await act(async () => talk.advance!.onConfirm());
    expect(mockApp.executeFlow).toHaveBeenCalledWith('Advance', { sessionId: 's1', contentGeneration: 1, phaseId: 'p1', expectedRevision: 1 });
    expect(talk.tip).toBe('还差一项');
    expect(talk.advance).not.toBeNull();
    await act(async () => talk.advance!.onConfirm());
    expect(talk.advance).toBeNull();
  });

  test('推进：按下去的那一刻局面已经变了，不推，说清楚', async () => {
    mockApp.isAdmin = true;
    mockApp.ui.controls = [{ kind: 'Advance', visible: true, enabled: true }];
    await showTalk();
    mockApp.ui.revision = 2;
    await act(async () => talk.advance!.onConfirm());
    expect(mockApp.executeFlow).not.toHaveBeenCalled();
    expect(talk.tip).toBe('局面已更新，请重新确认');
  });

  test('推进：断线、主持人在回、有改动等确认、没轮到时都不摆', async () => {
    mockApp.ui.canAdvanceNow = true;
    await showTalk();
    expect(talk.advance).not.toBeNull();
    for (const change of [{ online: false }, { hostBusy: true }, { ui: { ...mockApp.ui, canAdvanceNow: false } }, { ui: { ...mockApp.ui, hostActions: { correctionText: '改一下' } } }]) {
      const before = { ...mockApp };
      Object.assign(mockApp, change);
      await showTalk();
      expect(talk.advance).toBeNull();
      Object.assign(mockApp, before);
    }
  });

  test('不能重播时说原因', async () => {
    await showTalk();
    await act(async () => talk.onReplay('m1'));
    expect(talk.tip).toBe('这条不能重播');
  });
});

describe('只给主持人', () => {
  test('发出去清空；没发成放回来；等的时候又写了新的，就把没发成的单独留着能重发', async () => {
    mockApp.whisper.mockResolvedValueOnce({ ok: false, message: '电脑没回' });
    await showWhisper();
    await act(async () => { whisper.composer.onDraftChange('悄悄问'); whisper.composer.onAttachCardsChange(['a']); });
    await act(async () => whisper.composer.onSend());
    expect(mockApp.whisper).toHaveBeenCalledWith('悄悄问', expect.objectContaining({ attachedCardId: 'a', requestId: expect.any(String) }));
    expect(whisper.composer.draft).toBe('悄悄问');
    expect(whisper.composer.attachedCardIds).toEqual(['a']);
    expect(whisper.composer.tip).toBe('电脑没回');
    expect(mockApp.say).not.toHaveBeenCalled();

    const reply = later<{ ok: boolean; message: string }>();
    mockApp.whisper.mockReturnValueOnce(reply.promise);
    await act(async () => whisper.composer.onSend());
    await act(async () => whisper.composer.onDraftChange('下一句'));
    await act(async () => reply.done({ ok: false, message: '又没回' }));
    expect(whisper.composer.draft).toBe('下一句');
    expect(whisper.failed).toMatchObject({ text: '悄悄问', attachedCardIds: ['a'], error: '又没回' });
    await act(async () => whisper.retry());
    expect(mockApp.whisper).toHaveBeenLastCalledWith('悄悄问', expect.objectContaining({ attachedCardId: 'a' }));
    expect(whisper.failed).toBeNull();
  });

  test.each([
    ['换人', () => { mockApp.myRoleId = 'r2'; }, false],
    ['换局', () => { mockApp.sessionId = 's2'; }, false],
    ['代次变化', () => { mockApp.generation = 2; }, false],
    ['同人重领', () => { mockApp.taskIdentityEpoch = 1; }, false],
    ['连接被替换', () => { mockApp.api = { ...mockApp.api }; }, false],
    ['身份未变', () => {}, true],
  ])('重发还没回来时%s，没发成的只回到原来的人手里', async (_name, change, stays) => {
    const replies: ((value: { ok: boolean; message: string }) => void)[] = [];
    mockApp.whisper = jest.fn(() => new Promise(resolve => replies.push(resolve)));
    await showWhisper();
    await act(async () => whisper.composer.onDraftChange('原来的话'));
    await act(async () => whisper.composer.onSend());
    await act(async () => whisper.composer.onDraftChange('下一句'));
    await act(async () => replies[0]!({ ok: false, message: '受阻' }));
    await act(async () => whisper.retry());
    expect(replies).toHaveLength(2);
    change();
    await showWhisper();
    await act(async () => replies[1]!({ ok: false, message: '受阻' }));
    expect(whisper.failed?.text).toBe(stays ? '原来的话' : undefined);
  });

  test('话已经在对话里了就能接着写，后来才到的失败不再打扰', async () => {
    const reply = later<{ ok: boolean; message: string }>();
    mockApp.whisper.mockReturnValueOnce(reply.promise);
    await showWhisper();
    await act(async () => whisper.composer.onDraftChange('第一条'));
    await act(async () => whisper.composer.onSend());
    expect(whisper.composer.pendingReply).toBe(true);
    mockApp.pendingWhisper = { requestId: mockApp.whisper.mock.calls[0][1].requestId };
    await showWhisper();
    mockApp.pendingWhisper = null;
    await showWhisper();
    expect(whisper.composer.pendingReply).toBe(false);
    await act(async () => whisper.composer.onDraftChange('第二条'));
    await act(async () => whisper.composer.onSend());
    expect(mockApp.whisper).toHaveBeenCalledTimes(2);
    await act(async () => reply.done({ ok: false, message: '第一条没连上' }));
    expect(whisper.composer.tip).toBeNull();
    expect(whisper.failed).toBeNull();
  });

  test('听写只写进草稿，走只给主持人的通道；撤回回到原来的字', async () => {
    await showWhisper();
    await act(async () => mockVoiceOptions.uploadAudio({ identity: { api: mockApp.api }, wav: new Uint8Array(), contentType: 'audio/wav' }));
    expect(mockApp.api.transcribeWhisperAudio).toHaveBeenCalledTimes(1);
    expect(mockApp.api.postAudio).not.toHaveBeenCalled();
    await act(async () => mockVoiceOptions.onCommit({ before: '', after: '听写的' }));
    expect(whisper.composer.draft).toBe('听写的');
    expect(mockApp.whisper).not.toHaveBeenCalled();
    await act(async () => whisper.composer.onUndoVoice?.());
    expect(whisper.composer.draft).toBe('');
    await act(async () => mockVoiceOptions.onError('没听清'));
    expect(whisper.composer.tip).toBe('没听清');
  });

  test('断线、没认领、授权还没好时不发，字留着', async () => {
    mockApp.online = false;
    await showWhisper();
    await act(async () => whisper.composer.onDraftChange('留着'));
    await act(async () => whisper.composer.onSend());
    expect(whisper.composer.tip).toContain('离线');
    Object.assign(mockApp, { online: true, readerAuthorizationPending: true });
    await showWhisper();
    expect(whisper.composer.inputLocked).toBe(true);
    await act(async () => whisper.composer.onSend());
    expect(whisper.composer.tip).toContain('正在同步');
    expect(mockApp.whisper).not.toHaveBeenCalled();
    expect(whisper.composer.draft).toBe('留着');
    Object.assign(mockApp, { readerAuthorizationPending: false, myRoleId: null });
    await showWhisper();
    expect(whisper.composer.inputLocked).toBe(true);
    expect(whisper.composer.draft).toBe('');
  });
});
