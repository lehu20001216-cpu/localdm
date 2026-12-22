/** 第三版线索：没翻开的不取图；收回了停在原处；并排只换点的那张；没存上不清掉写的字。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fan, found, NO_FILTER, sections, type Clue } from '../src/v3/clueLayout';
import { Clues, type CluesProps } from '../src/v3/Clues';

const mockSeen: Record<string, any> = {};
const mockEl = (tag: string, props: object, ...children: any[]) => require('react').createElement(tag, props, ...children);
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: ({ children }: any) => children ?? null }, Extrapolation: {}, interpolate: () => 1, cancelAnimation: () => {}, runOnJS: (f: unknown) => f,
  useSharedValue: (value: unknown) => ({ value }), useAnimatedStyle: () => ({}), withTiming: (v: unknown) => v, withSpring: (v: unknown) => v, withDecay: () => 0, withDelay: (_: unknown, v: unknown) => v }));
jest.mock('react-native-gesture-handler', () => {
  const chain: any = new Proxy({}, { get: () => () => chain });
  return { Gesture: chain, GestureDetector: ({ children }: any) => children };
});
jest.mock('react-native', () => {
  const View = ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children);
  return { Platform: { OS: 'ios' }, StyleSheet: { create: (s: object) => s, absoluteFill: {} }, Keyboard: { dismiss: () => {} }, View, ScrollView: View, KeyboardAvoidingView: View, Pressable: View, FlatList: () => null };
});
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/WebDialogContainer', () => ({ WebDialogContainer: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children) }));
jest.mock('../src/utils/pagedPosition', () => ({ usePagedPosition: () => ({ position: { value: 0 }, settle: () => {} }) }));
jest.mock('../src/v2/motion', () => ({ MOTION: { flip: { duration: 600 } } }));
jest.mock('../src/v2/Frame', () => ({ Frame: (p: any) => mockEl('div', {}, p.tools, p.children, p.overlay) }));
jest.mock('../src/v3/theme', () => ({ MARK: '', INK: '', useV3: () => ({ c: {}, w: 1194, h: 834, top: 0, bottom: 0, left: 0, right: 0, tall: false, reduced: true, main: { left: 88, top: 64, width: 1106, height: 770 } }) }));
jest.mock('../src/v3/ReaderTools', () => ({ Field: (p: any) => { mockSeen[p.testID] = p; return null; } }));
jest.mock('../src/v3/kit', () => {
  const Tap = ({ testID, onPress, disabled, children, label }: any) => mockEl('button', { 'data-testid': testID, onClick: onPress, disabled }, children ?? label);
  const Text = ({ children, testID }: any) => mockEl('span', { 'data-testid': testID }, children);
  return { Tap, IconButton: Tap, TextTap: Tap, T: Text, Mark: Text, Icon: () => null, Face: () => null, Panel: ({ visible, children, footer }: any) => (visible ? mockEl('div', {}, children, footer) : null) };
});

let root: Root;
const $ = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => { $(id)!.click(); });
const noop = () => {};
const owner = (id: string, mine = false) => ({ id, name: `角色${id}`, face: null, mine });
const card = (id: string, patch: Partial<Clue> = {}): Clue => ({ id, group: '现场', order: 1, ratio: 0.71, backRatio: 0.71, hasBack: false, showBack: true, opened: true, seen: false, fresh: false, ...patch });

describe('排布和筛选', () => {
  test('放得下就压紧，放不下才左右拨；每张都在能拨到的范围里', () => {
    const box = { width: 1060, height: 566 };
    const few = fan(Array(5).fill(0.71), box, false), many = fan(Array(30).fill(0.71), box, false);
    expect(few.max).toBe(0);
    expect(many.max).toBeGreaterThan(0);
    for (const { spots, max } of [few, many]) {
      expect(spots[0]!.x - spots[0]!.w / 2).toBeGreaterThanOrEqual(-531);
      expect(spots.at(-1)!.x + spots.at(-1)!.w / 2 - max).toBeLessThanOrEqual(531);
    }
    expect(fan([], box, false).spots).toEqual([]);
    expect(new Set(fan(Array(4).fill(0.71), { width: 780, height: 830 }, true).spots.map(s => s.y)).size).toBe(2);
  });

  test('一个人不止一张才按人分段，自己的排最前', () => {
    const list = [card('a', { owner: owner('1') }), card('b', { owner: owner('2', true) }), card('c', { owner: owner('1') })];
    expect(sections(list, ['现场', '空的']).map(s => [s.owner?.id, s.clues.map(x => x.id)])).toEqual([['2', ['b']], ['1', ['a', 'c']]]);
    expect(sections(list.slice(0, 2), ['现场']).map(s => s.clues.map(x => x.id))).toEqual([['b', 'a']]);
    expect(sections([...list, card('d')], ['现场'])).toHaveLength(1);
  });

  test('几个条件一起筛', () => {
    const mine = card('a', { owner: owner('1', true), bookmarked: true });
    const yes = () => true;
    expect(found(mine, { ...NO_FILTER, mine: true, marked: true, read: 'opened', person: '角色1' }, yes)).toBe(true);
    expect(found(mine, { ...NO_FILTER, read: 'new' }, yes)).toBe(false);
    expect(found(card('b'), { ...NO_FILTER, person: '角色1' }, yes)).toBe(false);
    expect(found(mine, { ...NO_FILTER, query: ' 门 ' }, (_, q) => q === '门')).toBe(true);
  });
});

const base = (p: Partial<CluesProps> = {}): CluesProps => ({
  frame: {} as any, clues: [card('a'), card('b', { order: 2 }), card('c', { group: '走访' })], groups: [{ key: '现场', paused: false }, { key: '走访', paused: false }, { key: '以后', paused: true }],
  groupName: x => x, image: () => null, matches: () => true, layout: 'fan', onLayout: noop, onFlip: noop, onShown: noop, onSeen: noop, ...p,
});
const show = (p: Partial<CluesProps> = {}) => act(async () => root.render(<Clues {...base(p)} />));
/** 从对话点过来那样放大一张 */
const openCard = async (id: string, p: Partial<CluesProps> = {}) => { await show({ ...p, openId: id }); await show({ ...p, openId: null }); };
beforeEach(() => {
  const dom = new JSDOM('<div id="r"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(dom.window.document.getElementById('r')!);
});
afterEach(async () => { await act(async () => root.unmount()); jest.useRealTimers(); });

describe('整页', () => {
  test('换一叠；还不能看的那叠点不动', async () => {
    await show();
    expect($('clue-c')).toBeNull();
    await press('pile-走访');
    expect($('clue-c')).not.toBeNull();
    expect($('pile-以后')!.disabled).toBe(true);
  });

  test('从对话点过来直接放大；看着时被收回就停在原处写明', async () => {
    const onOpened = jest.fn(), onViewer = jest.fn();
    await openCard('b', { onOpened, onViewer, onBookmark: noop });
    expect(onOpened).toHaveBeenCalled();
    expect(onViewer).toHaveBeenLastCalledWith(true);
    expect($('clue-star')).not.toBeNull();
    await show({ clues: [card('a')], onViewer, onBookmark: noop });
    expect($('clue-recalled')).not.toBeNull();
    expect($('clue-star')).toBeNull();
    await press('clue-close');
    expect(onViewer).toHaveBeenLastCalledWith(false);
  });

  test('没翻开的卡不取正面图，也不算看过；翻开才算', async () => {
    jest.useFakeTimers();
    const image = jest.fn(() => null), onShown = jest.fn(), onFlip = jest.fn();
    const shared = { image, onShown, onFlip };
    await openCard('a', { ...shared, clues: [card('a', { showBack: false, opened: false })] });
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(image).not.toHaveBeenCalled();
    expect(onShown).not.toHaveBeenCalled();
    await press('clue-flip');
    expect(onFlip).toHaveBeenCalledWith('a');
    await show({ ...shared, clues: [card('a')] });
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(onShown).toHaveBeenCalledWith('a');
  });

  test('私下给一个人：没发出去也有一句话', async () => {
    const send = jest.fn().mockRejectedValue(new Error('断线'));
    await openCard('a', { actions: { share: { people: [{ key: 'x', name: '乙', face: null }], send } } });
    await press('clue-more'); await press('clue-more-share'); await press('clue-share-x');
    expect(send).toHaveBeenCalledWith('a', 'x');
    expect($('clue-said')!.textContent).toBe('没发出去，再试一次');
  });

  test('记一笔：没存上就留着写的字', async () => {
    const onNote = jest.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    await openCard('a', { actions: { records: () => [], onNote } });
    await press('clue-related');
    await act(async () => mockSeen['clue-note'].onChangeText(' 对一下 '));
    await press('clue-note-save');
    expect(mockSeen['clue-note'].value).toBe(' 对一下 ');
    await press('clue-note-save');
    expect(onNote).toHaveBeenLastCalledWith('a', '对一下');
    expect(mockSeen['clue-note'].value).toBe('');
  });

  test('并排：挑第二张，只换掉点的那一张', async () => {
    await openCard('a');
    await press('clue-compare');
    expect($('clue-pinned')).not.toBeNull();
    await press('clue-a');
    expect($('clue-pair')).toBeNull();
    await press('clue-b');
    expect($('clue-pair')).not.toBeNull();
    await press('clue-swap-0');
    expect($('clue-pair')).toBeNull();
    await press('clue-a');
    expect($('clue-pair')).not.toBeNull();
  });
});
