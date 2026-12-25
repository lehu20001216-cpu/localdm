/** 第三版「说」：断线和没回完时不发、没发出去能重发；附卡最多三张；提示、点名、推进各归各；找到的话跳得回去。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { HintTopicState } from '../src/data/models';
import type { Clue } from '../src/v3/clueLayout';
import { Talk, type TalkMessage, type TalkProps } from '../src/v3/Talk';
import { bitsOf, gateText, voiceSize } from '../src/v3/talkText';

const mockSeen: Record<string, any> = {};
const mockBack: { priority: number; active: boolean; run: () => boolean }[] = [];
const mockKeys: Record<string, () => void> = {}, mockInset = { value: 0 }, mockRN = { OS: 'ios' };
const mockSay = jest.fn(), mockScroll = { scrollTo: jest.fn(), scrollToEnd: jest.fn() };
const mockEl = (tag: any, props: object, ...children: any[]) => require('react').createElement(tag, props, ...children);
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: ({ children, testID, style }: any) => mockEl('div', { 'data-testid': testID, 'data-bottom': Object.assign({}, ...[style].flat(9).filter(Boolean)).bottom }, children) }, FadeInDown: { duration: () => undefined },
  useAnimatedStyle: (f: () => object) => f(), useDerivedValue: (f: () => unknown) => ({ value: f() }) }));
jest.mock('react-native', () => {
  const { useEffect, useImperativeHandle } = require('react');
  const View: any = ({ children, testID, onLayout }: any) => { useEffect(() => { onLayout?.({ nativeEvent: { layout: { x: 0, y: 500, width: 600, height: 300 } } }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return mockEl('div', { 'data-testid': testID }, children); };
  const ScrollView = ({ ref, ...p }: any) => { useImperativeHandle(ref, () => mockScroll); return mockEl(View, p); };
  const Text = ({ children, onPress }: any) => mockEl('span', onPress ? { 'data-link': '', onClick: onPress } : {}, children);
  const Pressable = ({ children, testID, onPress, onLongPress }: any) => mockEl('div', { 'data-testid': testID, onClick: onPress, onContextMenu: () => onLongPress?.() }, children);
  return { Platform: { get OS() { return mockRN.OS; } }, StyleSheet: { create: (s: object) => s, absoluteFill: {} }, Keyboard: { dismiss: () => {}, addListener: (name: string, run: () => void) => { mockKeys[name] = run; return { remove: () => {} }; } }, View, ScrollView, Text, Pressable };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: (priority: number, active: boolean, run: () => boolean) => { mockBack.push({ priority, active, run }); } }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => mockInset }));
jest.mock('../src/components/PageErrorBoundary', () => ({ PageErrorBoundary: ({ children }: any) => children }));
jest.mock('../src/components/WebDialogContainer', () => ({ WebDialogContainer: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children) }));
jest.mock('../src/v2/FadeMask', () => ({ FadeMask: ({ children }: any) => children }));
jest.mock('../src/v2/Frame', () => ({ Frame: (p: any) => mockEl('div', { 'data-testid': 'frame', 'data-hide': String(!!p.hideNav) }, p.tools, p.children, p.overlay) }));
jest.mock('../src/v2/kit', () => ({ Capsule: ({ children }: any) => mockEl('div', {}, children), ScreenHeading: ({ children }: any) => mockEl('h1', {}, children), useLiveAnnouncement: () => ({ announce: mockSay, LiveRegion: null }),
  V2TextInput: (p: any) => { mockSeen[p.testID] = p; return mockEl('input', { 'data-testid': p.testID, value: p.value, placeholder: p.placeholder, disabled: p.editable === false, readOnly: true }); } }));
jest.mock('../src/v3/Faces', () => ({ Faces: () => null }));
jest.mock('../src/v2-pages/kitExtra', () => ({ WaveBars: () => null, ChatAvatarThumb: () => null }));
jest.mock('../src/v2-pages/icons', () => ({ ...jest.requireActual('../../hostModelName'), ModelLogo: () => null, inferModelVendor: () => 'gpt', formatModelName: (x: string) => x }));
jest.mock('../src/v3/ClueFace', () => ({ COVER: '', ClueFace: () => null, ClueThumb: ({ clue, onOpen, onPeek }: any) => mockEl('button', { 'data-testid': `thumb-${clue.id}`, onClick: () => onOpen(clue, null), onContextMenu: () => onPeek?.(clue, null) }) }));
jest.mock('../src/v3/Clues', () => ({ Hand: ({ clues }: any) => mockEl('div', { 'data-testid': 'hand' }, clues.map((x: any) => `${x.id}${x.showBack ? '背' : '正'}`).join(' ')) }));
jest.mock('../src/v3/ClueViewer', () => ({ ClueViewer: ({ album, index, recalled, onClose }: any) => mockEl('button', { 'data-testid': 'viewer', onClick: onClose }, `${album[index].id}/${album.length}${recalled ? '收回' : ''}`) }));
jest.mock('../src/v3/theme', () => ({ MARK: '', INK: '', HEI: '', SONG: '', useV3: () => ({ c: {}, w: 1194, h: 834, top: 0, bottom: 0, left: 0, right: 0, tall: false, reduced: true, main: { left: 88, top: 64, width: 1106, height: 770 } }) }));
jest.mock('../src/v3/ReaderTools', () => ({ Field: (p: any) => { mockSeen[p.testID] = p; return null; } }));
jest.mock('../src/v3/kit', () => {
  const Tap = ({ testID, onPress, onLongPress, disabled, children, label }: any) => mockEl('button', { 'data-testid': testID, onClick: onPress, onContextMenu: () => onLongPress?.(), disabled }, children ?? label);
  const Text = ({ children, testID }: any) => mockEl('span', { 'data-testid': testID }, children);
  const Seg = ({ items, onChange, testID, fresh }: any) => items.map(([key, text]: [string, string]) => mockEl('button', { key, 'data-testid': `${testID}-${key}`, 'data-fresh': String(fresh === key), onClick: () => onChange(key) }, text));
  return { Tap, IconButton: Tap, TextTap: Tap, T: Text, Mark: Text, Seg, Icon: () => null, Hold: ({ testID, onDone, disabled }: any) => mockEl('button', { 'data-testid': testID, onClick: onDone, disabled }) };
});

let root: Root;
const $ = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => { $(id)!.click(); });
const hold = (id: string) => act(async () => { $(id)!.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true })); });
const text = () => document.body.textContent ?? '';
const type = (id: string, value: string) => act(async () => { mockSeen[id].onChangeText(value); });
const back = () => act(async () => { mockBack.filter(x => x.active).sort((a, b) => b.priority - a.priority)[0]?.run(); });
const clue = (id: string, patch: Partial<Clue> = {}): Clue => ({ id, group: '现场', order: 1, ratio: 0.71, backRatio: 0.71, hasBack: false, showBack: true, opened: true, seen: false, fresh: false, ...patch });
const topic = (topicLabel: string, patch: Partial<HintTopicState> = {}): HintTopicState => ({ topicLabel, hintLevelGiven: 0, maxHintLevel: 3, isExhausted: false, isSolved: false, ...patch });
const host = (id: string, words: string, patch: object = {}): TalkMessage => ({ id, kind: 'host', text: words, isLatest: true, showHeader: true, ...patch });

let props: TalkProps;
/** 草稿和附卡由外面拿着，这里照真的接。 */
async function show(patch: Partial<TalkProps> = {}) {
  props = { ...props, ...patch };
  mockBack.length = 0;
  await act(async () => root.render(<Talk {...props} />));
}
beforeEach(async () => {
  const dom = new JSDOM('<div id="r"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout });
  root = createRoot(dom.window.document.getElementById('r')!);
  jest.clearAllMocks();
  props = {
    section: 'talk', frame: { onSection: jest.fn(), fresh: [] } as unknown as TalkProps['frame'], messages: [host('h1', '第一轮开始')], roles: [{ id: 'r1', name: '酒井艺', avatar: { kind: 'initials', name: '酒' } }],
    hostAvatar: { kind: 'model', vendor: 'gpt' } as unknown as TalkProps['hostAvatar'], meAvatar: { kind: 'initials', name: '我' }, hostModelLabel: 'GPT 6.2 Sol', isAdmin: true, hostBusy: false, playback: 'idle', onTogglePlayback: jest.fn(), onStopPlayback: jest.fn(),
    availableCards: [], clueImage: () => null, groupName: g => g, onFlipClue: jest.fn(), onToggleClueSeen: jest.fn(), onClueShown: jest.fn(),
    online: true, draft: '', onDraftChange: draft => { void show({ draft }); }, onSend: jest.fn(), onOfflineSend: jest.fn(), attachedCardIds: [], onAttachCardsChange: attachedCardIds => { void show({ attachedCardIds }); },
    voiceState: 'idle', onMicPress: jest.fn(), onRequestHint: jest.fn(),
  };
});
afterEach(async () => { await act(async () => root.unmount()); });

describe('拆字和排版', () => {
  test('加粗、点名、直接写的线索链接各归各', () => {
    expect(bitsOf('**先看**@主持人 和[[c1|钥匙]]', ['主持人'])).toEqual([
      { text: '先看', bold: true, mention: false }, { text: '@主持人', bold: false, mention: true }, expect.objectContaining({ text: ' 和', mention: false }), { text: '钥匙', cardId: 'c1' }]);
  });
  test('卡住时写明差什么；没有公开名字的只说件数，让大家问主持人', () => {
    expect(gateText(1, ['时间线核对'])).toBe('还差「时间线核对」没做完');
    expect(gateText(3, ['时间线核对'])).toBe('还差「时间线核对」等 3 件事没做完');
    expect(gateText(2)).toBe('这一环还有 2 件事没做完，问问主持人差什么');
  });
  test('越长字越小；还在说的不用最大号', () => {
    expect([voiceSize(20, false, false), voiceSize(20, true, false), voiceSize(100, false, false), voiceSize(300, false, false)]).toEqual([42, 32, 32, 24]);
    expect(voiceSize(20, false, true)).toBeLessThan(42);
  });
});

describe('发出去', () => {
  test('空的不能发；断线时留着字；上一句没回完不重复发', async () => {
    await show();
    expect($('talk-send-btn')!.disabled).toBe(true);
    await type('chat-text-input', '还没发的话');
    await press('talk-send-btn');
    expect(props.onSend).toHaveBeenCalledTimes(1);
    await show({ online: false });
    await press('talk-send-btn');
    expect(props.onOfflineSend).toHaveBeenCalledTimes(1);
    expect(props.draft).toBe('还没发的话');
    await show({ online: true, sendLocked: true });
    await press('talk-send-btn');
    expect(props.onSend).toHaveBeenCalledTimes(1);
    expect($('chat-tip')!.textContent).toContain('等一下再发');
    await press('chat-tip');
    expect($('chat-tip')).toBeNull();
  });
  test('没发出去的写明原因，点一下重发', async () => {
    const onResend = jest.fn();
    await show({ messages: [{ id: 'm1', kind: 'me', text: '那钥匙呢', showHeader: true, sendState: 'failed', error: '主持人还在回应上一句', onResend }] });
    expect(text()).toContain('主持人还在回应上一句');
    await press('resend-m1');
    expect(onResend).toHaveBeenCalledTimes(1);
  });
  test('录音时能算了，也能说完；听写时不能再按', async () => {
    const onVoiceCancel = jest.fn();
    await show({ voiceState: 'recording', voiceSeconds: 74, onVoiceCancel });
    expect(text()).toContain('1:14');
    await press('talk-voice-cancel');
    expect(onVoiceCancel).toHaveBeenCalledTimes(1);
    await press('talk-mic-btn');
    expect(props.onMicPress).toHaveBeenCalledTimes(1);
    await show({ voiceState: 'transcribing' });
    expect($('talk-mic-btn')!.disabled).toBe(true);
  });
  test('大家和只给主持人在输入条上换；另一边有新话有点', async () => {
    await show({ frame: { ...props.frame, fresh: ['whisper'] } });
    expect($('talk-to-host')!.dataset.fresh).toBe('true');
    await press('talk-to-host');
    expect(props.frame.onSection).toHaveBeenCalledWith('whisper');
    await show({ frame: { ...props.frame, availableSections: ['talk'] } });
    expect($('talk-to-host')).toBeNull();
  });
});

describe('输入条上冒出来的', () => {
  test('附卡：点一下贴上再点拿掉，第四张说清楚上限，搜不到能看全部', async () => {
    await show();
    await press('talk-attach-btn');
    expect($('clue-picker-empty')).not.toBeNull();
    await show({ availableCards: [clue('a', { bookmarked: true }), clue('b'), clue('c'), clue('d', { group: '走访' })] });
    for (const id of ['a', 'b', 'c', 'd']) await press(`thumb-${id}`);
    expect(props.attachedCardIds).toEqual(['a', 'b', 'c']);
    expect($('chat-tip')!.textContent).toContain('最多发 3 张');
    await press('thumb-a');
    expect(props.attachedCardIds).toEqual(['b', 'c']);
    await press('clue-picker-find');
    await press('clue-picker-filter-bookmarked');
    expect([$('thumb-a'), $('thumb-b')].map(Boolean)).toEqual([true, false]);
    await type('clue-picker-search-input', '没有');
    await press('clue-picker-filter-reset');
    expect($('thumb-d')).not.toBeNull();
    expect(props.attachedCardIds).toEqual(['b', 'c']);
    await hold('thumb-d');
    expect($('viewer')!.textContent).toBe('d/1');
  });
  test('默认不摆 @主持人 按钮，输入提示也不要求 @；点名开关打开才出现', async () => {
    await show();
    expect($('talk-ask-host')).toBeNull();
    expect($('chat-text-input')!.getAttribute('placeholder')).not.toContain('@');
    await show({ hostMentionOnly: true });
    expect($('talk-ask-host')).not.toBeNull();
  });
  test('点名条：打 @ 出来，选了补全；返回键先收附卡再收点名条', async () => {
    await show();
    await type('chat-text-input', '@酒');
    expect([$('mention-item-r1'), $('mention-item-host')].map(Boolean)).toEqual([true, false]);
    await press('talk-attach-btn');
    await show();
    await back();
    expect([$('clue-attach-sheet'), $('talk-mention-bar')].map(Boolean)).toEqual([false, true]);
    await show();
    await back();
    expect($('talk-mention-bar')).toBeNull();
    await type('chat-text-input', '');
    await type('chat-text-input', '@');
    await press('mention-item-r1');
    expect(props.draft).toContain('@酒井艺');
  });
  test('提示：没题不画，只有一道没给过的直接要，给过的先摆出来；给完的点不动', async () => {
    await show();
    expect($('talk-hint-btn')).toBeNull();
    await show({ hintTopicStates: [topic('门是怎么锁的')] });
    await press('talk-hint-btn');
    expect(props.onRequestHint).toHaveBeenLastCalledWith('门是怎么锁的');
    await show({ hintTopicStates: [topic('门是怎么锁的', { hintLevelGiven: 1 }), topic('谁来过', { isExhausted: true, hintLevelGiven: 3 })] });
    await press('talk-hint-btn');
    expect(props.onRequestHint).toHaveBeenCalledTimes(1);
    expect([$('hint-topic-0-dot-0-filled'), $('hint-topic-0-dot-1-open'), $('hint-topic-1')!.disabled].map(Boolean)).toEqual([true, true, true]);
    // 换环节题没了：收掉，题再来也不自己弹
    await show({ hintTopicStates: [] });
    await show({ hintTopicStates: [topic('新题', { hintLevelGiven: 1 })] });
    expect($('talk-hint-dialog')).toBeNull();
    await press('talk-hint-btn');
    await press('hint-topic-0');
    expect(props.onRequestHint).toHaveBeenLastCalledWith('新题');
    await show({ hostBusy: true });
    expect($('talk-hint-btn')!.disabled).toBe(true);
  });
  test('只给主持人：不点名、不放提示', async () => {
    await show({ section: 'whisper', draft: '@', hintTopicStates: [topic('门')] });
    expect([$('talk-mention-bar'), $('talk-hint-btn')]).toEqual([null, null]);
    expect($('chat-text-input')!.getAttribute('placeholder')).toBe('问点不想让别人听见的');
  });
});

describe('键盘弹起', () => {
  afterEach(() => { mockInset.value = 0; mockRN.OS = 'ios'; });
  test('iPad：输入条贴着键盘走，不矮于平时', async () => {
    await show();
    const rest = Number($('chat-bottom-dock')!.dataset.bottom);
    mockInset.value = 4;
    await show();
    expect(Number($('chat-bottom-dock')!.dataset.bottom)).toBe(rest);
    mockInset.value = 380;
    await show();
    expect(Number($('chat-bottom-dock')!.dataset.bottom)).toBe(392);
  });
  test('安卓：窗口自己变矮，输入条贴底，导航让开', async () => {
    mockRN.OS = 'android';
    await show();
    expect($('frame')!.dataset.hide).toBe('false');
    await act(async () => mockKeys.keyboardDidShow!());
    expect([$('frame')!.dataset.hide, $('chat-bottom-dock')!.dataset.bottom]).toEqual(['true', '12']);
    await act(async () => mockKeys.keyboardDidHide!());
    expect($('frame')!.dataset.hide).toBe('false');
  });
});

describe('打字', () => {
  test('写字时，已经说过的话一条都不重画', async () => {
    let reads = 0;
    const messages = Array.from({ length: 200 }, (_, i) => Object.defineProperty(
      { id: `m${i}`, kind: 'me', text: '', showHeader: true, sendState: 'sent' }, 'text', { get: () => { reads++; return `第 ${i} 句`; } }) as TalkMessage);
    await show({ messages });
    expect(reads).toBeGreaterThanOrEqual(200);
    reads = 0;
    for (const draft of ['写', '写一', '写一句']) await show({ draft });
    expect(reads).toBe(0);
  });
});

describe('主持人的话', () => {
  test('旧话平时不摆按钮，点一下才出再听一遍；正说着时按不动', async () => {
    const onReplay = jest.fn();
    await show({ messages: [host('h0', '旧话', { isLatest: false, onReplay }), host('h1', '新话')] });
    expect($('chat-replay-h0')).toBeNull();
    await act(async () => { $('chat-msg-text-body-h0')!.click(); });
    await press('chat-replay-h0');
    expect(onReplay).toHaveBeenCalledTimes(1);
    expect($('chat-replay-h0')).toBeNull();
    await show({ messages: [host('h0', '旧话', { isLatest: false, onReplay, canReplay: false }), host('h1', '新话')] });
    await act(async () => { $('chat-msg-text-body-h0')!.click(); });
    expect($('chat-replay-h0')!.disabled).toBe(true);
  });
  test('写模型名；最新一句能再听，念着时换成停和别念了', async () => {
    const onReplay = jest.fn();
    await show({ messages: [host('h0', '旧话', { isLatest: false, onReplay }), host('h1', '新话', { onReplay })] });
    expect(text()).toContain('GPT 6.2 Sol');
    expect($('talk-replay-h0')).toBeNull();
    await press('talk-replay-h1');
    expect(onReplay).toHaveBeenCalledTimes(1);
    await show({ playback: 'speaking' });
    await press('talk-playback-toggle');
    await press('talk-playback-stop');
    expect([props.onTogglePlayback, props.onStopPlayback].map(f => jest.mocked(f).mock.calls.length)).toEqual([1, 1]);
    expect($('talk-replay-h1')).toBeNull();
    await show({ playback: 'paused' });
    expect(text()).toContain('接着念');
    await show({ playback: 'idle', hostBusy: true });
    expect(text()).toContain('主持人在想');
  });
  test('推进：管理员按住，别人只看到在等谁；主持人在想时先不摆', async () => {
    const advanceProposal = { phaseName: '补充调查', adminName: '酒井艺', holdMs: 800, onConfirm: jest.fn(), onDismiss: jest.fn() };
    await show({ advanceProposal });
    await press('proposal-confirm-btn');
    await press('proposal-dismiss-btn');
    expect([advanceProposal.onConfirm, advanceProposal.onDismiss].map(f => f.mock.calls.length)).toEqual([1, 1]);
    await show({ isAdmin: false });
    expect($('proposal-confirm-btn')).toBeNull();
    expect(text()).toContain('等酒井艺带大家进补充调查');
    await show({ hostBusy: true });
    expect($('chat-proposal-status')).toBeNull();
  });
  test('读屏：正在说的不念，说完念一次', async () => {
    await show();
    mockSay.mockClear();
    await show({ messages: [...props.messages, host('h2', '新的一句', { revealedCount: 2 })] });
    expect(mockSay).not.toHaveBeenCalled();
    const done = [props.messages[0]!, host('h2', '新的一句')];
    await show({ messages: done });
    await show({ messages: [...done] });
    expect(mockSay.mock.calls).toEqual([['主持人：新的一句']]);
  });
  test('话里的线索点得开；看着的卡被收回停在原处；多张一起翻', async () => {
    const clues = [clue('a', { hasBack: true, showBack: false }), clue('b'), clue('c'), clue('d')];
    await show({ availableCards: clues, messages: [host('h1', '看[[a|钥匙]]', { clues })] });
    await act(async () => { document.querySelector<HTMLElement>('[data-link]')!.click(); });
    expect($('viewer')!.textContent).toBe('a/1');
    await show({ availableCards: clues.slice(1) });
    expect($('viewer')!.textContent).toBe('a/1收回');
    await press('viewer');
    await show({ availableCards: clues });
    await press('chat-fan-stack');
    expect($('hand')!.textContent).toBe('a正 b背 c背 d背');
    await press('gallery-side-back');
    expect($('hand')!.textContent).toBe('a背 b背 c背 d背');
    await press('gallery-close-btn');
    expect($('hand')).toBeNull();
  });
  test('长按一句话出菜单；没发出去的不出', async () => {
    const onLongPressMessageText = jest.fn();
    await show({ onLongPressMessageText, messages: [host('h1', '第一轮开始'), { id: 'm1', kind: 'me', text: '好', showHeader: true, sendState: 'failed' }] });
    await hold('chat-msg-text-body-h1');
    expect(onLongPressMessageText).toHaveBeenCalledWith(props.messages[0], null);
    expect($('chat-msg-text-body-m1')).toBeNull();
  });
});

describe('找和跳', () => {
  test('按人按字找，点一句回到原处；别处点来的也跳过去', async () => {
    const onFocusMessageHandled = jest.fn();
    await show({ onFocusMessageHandled, messages: [host('h1', '第一轮开始'), { id: 'p1', kind: 'peer', text: '灯是谁关的', speakerName: '酒井艺', showHeader: true }] });
    await press('chat-filter-toggle');
    await press('chat-speaker-chip-酒井艺');
    expect([$('chat-hit-h1'), $('chat-hit-p1')].map(Boolean)).toEqual([false, true]);
    await type('chat-search-input', '没说过的');
    expect($('chat-filter-empty')).not.toBeNull();
    await type('chat-search-input', '灯');
    await press('chat-hit-p1');
    expect($('chat-filter-bar')).toBeNull();
    expect(mockScroll.scrollTo).toHaveBeenCalledWith({ y: 452, animated: false });
    onFocusMessageHandled.mockClear();
    await show({ focusMessageId: 'h1' });
    expect(onFocusMessageHandled).toHaveBeenCalledTimes(1);
    expect($('chat-back-latest')).not.toBeNull();
    await press('chat-back-latest');
    expect($('chat-back-latest')).toBeNull();
  });
  test('没人说过话时不摆找', async () => {
    await show({ messages: [] });
    expect($('chat-filter-toggle')).toBeNull();
    expect(text()).toContain('还没人开口');
  });
});
