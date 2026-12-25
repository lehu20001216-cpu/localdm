/** REQ-0601：局内导航只有读、查、说，旧七个标签能到的地方、设置、未读提示都还在。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Frame, type FrameProps, type V2Section } from '../src/v2/Frame';
import { V2Provider } from '../src/v2/theme';

let mockWindow = { width: 1194, height: 834 };
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: 'div' }, Easing: { bezier: () => () => 0 },
  useSharedValue: (value: unknown) => ({ value }), useAnimatedStyle: (f: () => object) => f(), useDerivedValue: () => {},
}));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Path: () => null }));
jest.mock('react-native-gesture-handler', () => ({}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('../src/v2/kit', () => ({ useHoldGesture: jest.fn(), webKeyProps: jest.fn() }));
jest.mock('../src/v2/primitives', () => ({ Icon: () => null }));
jest.mock('../src/v2-pages/icons', () => ({ ExtraIcon: () => null }));
jest.mock('react-native', () => {
  const React = require('react');
  const flat = (style: unknown): object => Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : (style as object) || {};
  const box = (tag: string) => function Box({ testID, style, children, onPress, onPressIn, onPressOut, accessibilityLabel, accessibilityState, role, accessibilityRole }: any) {
    return React.createElement(tag, {
      'data-testid': testID, 'data-style': JSON.stringify(flat(typeof style === 'function' ? style({ pressed: false }) : style)), role: role ?? accessibilityRole,
      'aria-label': accessibilityLabel, 'aria-selected': accessibilityState?.selected, onClick: onPress, onMouseDown: onPressIn, onMouseUp: onPressOut,
    }, children);
  };
  return {
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default }, StyleSheet: { create: (s: object) => s, absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }, flatten: flat },
    View: box('div'), Text: box('span'), Pressable: box('button'), useWindowDimensions: () => mockWindow,
  };
});

let root: Root, host: HTMLElement;
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const style = (id: string) => JSON.parse(at(id)!.getAttribute('data-style')!);
const click = (id: string) => act(async () => { at(id)!.click(); });

/** 照真实接法跑：选中哪页就换成哪页的 Frame，换页时重新挂载。 */
let now: { section: V2Section; truth: boolean };
const calls = { seat: jest.fn(), devices: jest.fn(), phase: jest.fn(), settings: jest.fn(), reconnect: jest.fn() };
async function show(extra: Partial<React.ComponentProps<typeof Frame>> = {}) {
  const frame: Omit<FrameProps, 'section'> = {
    fresh: [], seat: { name: '甲', avatar: null, admin: true }, phase: { number: 2, name: '搜证' }, network: 'online',
    truth: { viewing: now.truth, only: false, onView: v => { now.truth = v; } },
    onSection: s => { now.section = s; void show(extra); },
    onSeat: calls.seat, onDevices: calls.devices, onPhase: calls.phase, onSettings: calls.settings, onReconnect: calls.reconnect,
  };
  await act(async () => root.render(
    <V2Provider dark glass="solid" reduced rail>
      <Frame key={now.section} {...frame} {...extra} section={now.section}><i data-testid="body" /></Frame>
    </V2Provider>));
}
beforeEach(() => {
  const dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  host = dom.window.document.getElementById('root')!;
  root = createRoot(host);
  now = { section: 'book', truth: false };
  mockWindow = { width: 1194, height: 834 };
  jest.clearAllMocks();
});
afterEach(() => act(async () => root.unmount()));

test('主导航只有三项，旧七页和真相都点得到', async () => {
  await show();
  expect(host.querySelectorAll('[data-testid="v3-rail"] [role="tab"]')).toHaveLength(3);
  await click('sub-manual'); expect(now).toEqual({ section: 'manual', truth: false });
  await click('sub-truth'); expect(now).toEqual({ section: 'manual', truth: true });
  expect(at('sub-truth')!.getAttribute('aria-selected')).toBe('true');
  await click('nav-look'); expect(now.section).toBe('cards');
  await click('sub-board'); expect(now.section).toBe('board');
  await click('sub-timeline'); expect(now.section).toBe('timeline');
  await click('nav-say'); expect(now.section).toBe('talk');
  // 大家还是只给主持人，在输入条上换
  expect(at('sub-whisper')).toBeNull();
  // 换页会重新挂载外框，仍要回到上次看的那一页
  await click('nav-read'); expect(now).toEqual({ section: 'manual', truth: true });
  await click('nav-look'); expect(now.section).toBe('timeline');
  await click('nav-read'); await click('sub-book'); expect(now.section).toBe('book');
});

test('座位、设备、环节、设置都在；没有管理员身份就没有设备入口', async () => {
  await show();
  for (const [id, fn] of [['nav-seat', calls.seat], ['tool-devices-btn', calls.devices], ['nav-phase', calls.phase], ['tool-settings-btn', calls.settings]] as const) {
    await click(id);
    expect(fn).toHaveBeenCalledTimes(1);
  }
  await show({ seat: { name: '甲', avatar: null, admin: false } });
  expect(at('tool-devices-btn')).toBeNull();
});

test('别的组有新内容亮在导航上，同组的亮在子标签上', async () => {
  await show({ fresh: ['cards', 'whisper', 'manual'] });
  expect(['read', 'look', 'say'].map(k => at(`nav-${k}`)!.getAttribute('aria-label'))).toEqual(['读', '查，有新内容', '说，有新内容']);
  expect(at('sub-manual')!.getAttribute('aria-label')).toBe('手册，有新内容');
});

test('断线时能重连，换页和设置照常', async () => {
  await show({ network: 'offline' });
  expect(at('nav-phase')!.getAttribute('aria-label')).toBe('和电脑断开了，正在重连，搜证，看全部环节');
  await click('nav-phase');
  expect(calls.phase).toHaveBeenCalledTimes(1);
  await click('nav-reconnect');
  expect(calls.reconnect).toHaveBeenCalledTimes(1);
  expect([at('sub-manual'), at('tool-settings-btn')].every(Boolean)).toBe(true);
});

test('横屏导航在左、竖屏在底，内容不被压住；全屏时外框收起但内容不重新挂载', async () => {
  await show({ fit: true });
  expect(style('v3-rail').width).toBe(88);
  expect(style('v3-main')).toMatchObject({ left: 88, top: 64, width: 1106, height: 770 });
  mockWindow = { width: 834, height: 1194 };
  await show({ fit: true });
  expect(style('v3-rail').height).toBe(96);
  expect(style('v3-main')).toMatchObject({ left: 0, top: 64, width: 834, height: 1194 - 64 - 96 });
  const body = at('body');
  await show({ fit: true, hideChrome: true });
  expect([at('v3-rail'), at('v3-now')]).toEqual([null, null]);
  expect(at('body')).toBe(body);
});
