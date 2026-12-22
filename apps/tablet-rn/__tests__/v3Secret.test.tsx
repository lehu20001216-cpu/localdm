/** 写私密答案：漏一道不交、断线不交、揭晓后不能改、密码去空格并按上限截。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CODE_MAX, Secret, TEXT_MAX, type SecretProps } from '../src/v3/Secret';

const mockSeen: Record<string, any> = {};
const mockBack: { run?: () => boolean } = {};
const mockEl = (tag: string, props: object, ...children: any[]) => require('react').createElement(tag, props, ...children);
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: ({ children }: any) => mockEl('div', {}, children) }, runOnJS: (f: unknown) => f, useAnimatedStyle: () => ({}) }));
jest.mock('react-native-gesture-handler', () => { const chain: any = new Proxy({}, { get: () => () => chain }); return { Gesture: chain, GestureDetector: ({ children }: any) => children }; });
jest.mock('react-native', () => {
  const View = ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children);
  return { StyleSheet: { create: (s: object) => s, absoluteFill: {} }, View, ScrollView: View, Text: View };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: (_: number, active: boolean, run: () => boolean) => { mockBack.run = active ? run : undefined; } }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('../src/components/WebDialogContainer', () => ({ WebDialogContainer: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children) }));
jest.mock('../src/v3/ReaderTools', () => ({ Field: (p: any) => { mockSeen[p.testID] = p; return null; } }));
jest.mock('../src/v3/theme', () => ({ MARK: '', SONG: '', useV3: () => ({ c: {}, w: 1194, h: 834, top: 0, bottom: 0, left: 0, right: 0, main: { top: 64 } }) }));
jest.mock('../src/v3/kit', () => {
  const Tap = ({ testID, onPress, disabled, children, label, accessibilityState }: any) => mockEl('button', { 'data-testid': testID, 'aria-checked': accessibilityState?.checked, onClick: onPress, disabled }, children ?? label);
  const Text = ({ children, testID }: any) => mockEl('span', { 'data-testid': testID }, children);
  return { Tap, TextTap: Tap, Button: Tap, T: Text, Mark: Text };
});

let root: Root, props: SecretProps;
const $ = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => { $(id)!.click(); });
const show = (patch: Partial<SecretProps> = {}) => { props = { ...props, ...patch }; return act(async () => root.render(<Secret {...props} />)); };
beforeEach(() => {
  const dom = new JSDOM('<div id="r"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(dom.window.document.getElementById('r')!);
  props = {
    items: [{ id: 'q1', kind: 'SecretChoice', title: '交不交', options: ['交', '不交'] }, { id: 'q2', kind: 'SecretText', title: '写下来' }, { id: 'q3', kind: 'Passcode', title: '锁屏密码' }],
    drafts: {}, selections: {}, activeIndex: 0, onChangeIndex: activeIndex => { void show({ activeIndex }); }, expanded: true, submitted: false, online: true,
    onToggleExpanded: jest.fn(), onChangeDraft: jest.fn(), onToggleOption: jest.fn(), onSubmit: jest.fn(),
  };
});
afterEach(async () => { await act(async () => root.unmount()); });

test('收着只有一个按钮，按题写不同的字', async () => {
  await show({ expanded: false });
  expect($('secret-toggle')!.textContent).toBe('输入密码');
  await press('secret-toggle');
  expect(props.onToggleExpanded).toHaveBeenCalledWith(true);
  await show({ items: [props.items[0]!] });
  expect($('secret-toggle')!.textContent).toBe('秘密抉择');
  await show({ items: [] });
  expect($('secret-toggle')).toBeNull();
});

test('漏一道跳过去说清楚；都写了才交；断线和正在交时不能按', async () => {
  await show({ selections: { q1: ['交'] } });
  await press('secret-submit-btn');
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(props.activeIndex).toBe(1);
  expect($('secret-submit-error')!.textContent).toBe('这道还没写');
  await show({ drafts: { q2: '走廊', q3: '1234' } });
  expect($('secret-submit-error')).toBeNull();
  await press('secret-submit-btn');
  expect(props.onSubmit).toHaveBeenCalledTimes(1);
  await show({ online: false });
  expect($('secret-submit-btn')!.disabled).toBe(true);
  expect($('secret-submit-error')!.textContent).toContain('断线了');
  await show({ online: true, sending: true });
  expect([$('secret-submit-btn')!.disabled, $('secret-toggle')!.disabled]).toEqual([true, true]);
  mockBack.run!();
  expect(props.onToggleExpanded).not.toHaveBeenCalled();
});

test('没交成的原因跟着报错的那道题', async () => {
  await show({ activeIndex: 2, error: '密码格式不对' });
  expect($('secret-question')!.textContent).toBe('锁屏密码');
  expect($('secret-submit-error')!.textContent).toBe('密码格式不对');
});

test('密码遮着、去掉空格、按上限截；短答也按上限截', async () => {
  await show({ activeIndex: 2 });
  expect(mockSeen['secret-code-input'].secureTextEntry).toBe(true);
  mockSeen['secret-code-input'].onChangeText(' 12 34' + 'x'.repeat(200));
  expect(jest.mocked(props.onChangeDraft).mock.lastCall![1]).toHaveLength(CODE_MAX);
  expect(jest.mocked(props.onChangeDraft).mock.lastCall![1].startsWith('1234x')).toBe(true);
  await show({ activeIndex: 1, drafts: { q2: '字'.repeat(450) } });
  expect($('secret-text-count')!.textContent).toContain('50');
  mockSeen['secret-text-input'].onChangeText('字'.repeat(600));
  expect(jest.mocked(props.onChangeDraft).mock.lastCall![1]).toHaveLength(TEXT_MAX);
});

test('选项可点，揭晓的题点不动', async () => {
  await show({ selections: { q1: ['不交'] } });
  expect($('secret-opt-press-1')!.getAttribute('aria-checked')).toBe('true');
  await press('secret-opt-press-0');
  expect(props.onToggleOption).toHaveBeenCalledWith('q1', '交');
  await show({ items: [{ ...props.items[0]!, revealed: true }] });
  expect($('secret-opt-press-0')!.disabled).toBe(true);
});

test('交过以后：揭晓前能改也能不改了，揭晓后没有改的入口', async () => {
  const onStartEdit = jest.fn(), onCancelEdit = jest.fn();
  await show({ submitted: true, canEdit: true, onStartEdit, onCancelEdit, submittedCount: 2, requiredCount: 6 });
  expect($('secret-done')!.textContent).toContain('6 个人里交了 2 个');
  await press('secret-edit-btn');
  expect(onStartEdit).toHaveBeenCalled();
  await show({ editing: true });
  expect($('secret-question')).not.toBeNull();
  await press('secret-cancel-edit-btn');
  expect(onCancelEdit).toHaveBeenCalled();
  await show({ editing: false, canEdit: false });
  expect($('secret-edit-btn')).toBeNull();
});
