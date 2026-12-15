import React, { act } from 'react';
import { friction, FrictionProbe, shareFriction } from '../src/data/friction';
import { getPref, resetMemoryKeyValueStore, setPref } from '../src/data/storage';
import { ReadingSheet } from '../src/components/ReadingSheet';

const mockWrite = jest.fn();
const mockShare = jest.fn(async (_uri: string) => undefined);
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  File: class {
    uri: string;
    constructor(_dir: string, name: string) { this.uri = name; }
    create() {}
    write(value: string) { mockWrite(value); }
  },
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: async () => true,
  shareAsync: (uri: string) => mockShare(uri),
}));
jest.mock('react-native', () => {
  const { createElement: el } = require('react');
  return {
    Platform: { OS: 'ios', Version: '27' },
    StyleSheet: { create: (obj: object) => obj, hairlineWidth: 1 },
    View: 'div', Text: 'span', ScrollView: 'section',
    Pressable: (p: any) => el('button', { 'aria-label': p.accessibilityLabel, onClick: p.onPress, disabled: p.disabled }, p.children),
  };
});
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => ({ model: 'example', build: '7', runtime: 'test' }) }));
jest.mock('expo-image', () => ({ Image: 'img' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('../src/components/GlassModal', () => ({ GlassModal: 'article' }));
jest.mock('../src/components/GlassSurface', () => ({ GlassSurface: 'div' }));
jest.mock('../src/components/SegmentedControl', () => ({ SegmentedControl: () => null }));
jest.mock('../src/components/AppIcon', () => ({ AppIcon: () => null }));
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => ({ readerCache: {} }) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({}) }));
jest.mock('../src/theme/tokens', () => ({ FONT: {}, SHAPE: { touch: 44, androidTouch: 48 } }));
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const digest = async (value: string) => (value.includes('private-a') ? 'a' : 'b').repeat(64);

beforeEach(() => {
  resetMemoryKeyValueStore();
  jest.clearAllMocks();
});

test('settings exports a five-event local drill in frequency order with an anonymous header', async () => {
  const oldDoc = globalThis.document;
  const g = globalThis as Record<string, unknown>;
  const oldAct = g.IS_REACT_ACT_ENVIRONMENT;
  const dom = new JSDOM('<html><body></body></html>');
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.body);
  const started = Date.now();
  try {
    friction.bind('private-a', 1);
    for (let i = 0; i < 5; i++) friction.cancelInk();
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 5; j++) friction.tap('sealed', false, i * 2000 + j);
    }
    for (let i = 0; i < 3; i++) friction.fight('talk');
    friction.request('catalog')(503);
    friction.request('catalog')(409);
    friction.request('catalog')(200);
    friction.mode('book', true, 0);
    friction.mode('book', false, 300);
    friction.mode('book', true, 5000);
    await act(async () => root.render(<ReadingSheet visible onClose={() => {}} wallpaperUri={null}
      wallpaperBusy={false} wallpaperError={null} onChooseWallpaper={() => {}} onResetWallpaper={() => {}} />));
    const click = (label: string) => act(async () => {
      dom.window.document.querySelector('button[aria-label="' + label + '"]').click();
    });
    await click('展开平板设备与离线管理');
    await click('导出数据');
    const report = JSON.parse(mockWrite.mock.calls[0]![0]);
    expect(report.header).toMatchObject({ model: 'example', build: '7', os: 'ios 27', runtime: 'test', session: expect.stringMatching(/^[a-f0-9]{32}$/) });
    expect(report.ranked.map((row: any) => [row.event, row.count])).toEqual([
      ['gesture_cancelled_by_second_finger', 5], ['rage_tap', 4], ['scroll_fight', 3],
      ['http_409_503_retry', 2], ['mode_bounce', 1],
    ]);
    await click('导出榜单');
    expect(mockShare.mock.calls).toEqual([['localdm-experience.json'], ['localdm-experience.md']]);
    expect(mockWrite.mock.calls[1]![0]).toContain('同区无效连点：4 次');
    expect(JSON.stringify(mockWrite.mock.calls)).not.toContain('private-a');
    expect(Date.now() - started).toBeLessThan(60000);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    g.document = oldDoc;
    g.IS_REACT_ACT_ENVIRONMENT = oldAct;
  }
});

test('ring wraps, survives restart and delayed rehydration, rejects stale replies and hostile persisted fields', async () => {
  const probe = new FrictionProbe(digest);
  probe.bind('private-a', 1);
  for (let i = 0; i < 300; i++) probe.cancelInk();
  const id = probe.report().header.session;
  expect(await getPref('localdm.ux.v1')).toBeNull();
  await probe.flush();
  const raw = await getPref('localdm.ux.v1');
  expect(raw).not.toContain('private-a');
  const saved = JSON.parse(raw!);
  expect(saved.recent).toHaveLength(256);
  saved.recent[100].body = 'never-export';
  saved.recent[101].area = 'never-export';
  await setPref('localdm.ux.v1', JSON.stringify(saved));
  const resumed = new FrictionProbe(digest);
  resumed.bind('private-a', 1);
  resumed.cancelInk();
  await resumed.flush();
  expect(resumed.report().header.session).toBe(id);
  expect(resumed.report().ranked[0]?.count).toBe(301);
  expect(resumed.report().recent).toHaveLength(256);
  expect(JSON.stringify(resumed.report())).not.toContain('never-export');
  const late = resumed.request('catalog');
  resumed.bind('private-b', 2);
  late(503);
  resumed.request('catalog')(200);
  await resumed.flush();
  expect(resumed.report().header.session).not.toBe(id);
  expect(resumed.report().ranked).toEqual([]);
});

test('separate bursts, mode and retry boundaries; a denial or a response alone is not a retry', async () => {
  const probe = new FrictionProbe(digest);
  probe.bind('private-a', 1);
  probe.request('ui')(403);
  probe.request('ui')(409);
  probe.request('catalog')(200);
  probe.tap('send', false, 0);
  probe.tap('send', false, 1);
  probe.tap('send', false, 1501);
  probe.tap('send', true, 1502);
  probe.tap('sealed', false, 1502);
  probe.mode('book', true, 1);
  probe.mode('book', false, 2);
  probe.mode('book', true, 5002);
  expect(probe.report().ranked).toEqual([]);
  probe.tap('sealed', false, 1503);
  probe.tap('sealed', false, 3002);
  expect(probe.report().ranked).toMatchObject([{ event: 'rage_tap', count: 1 }]);
  await shareFriction('md', probe);
});

test('sliding mode bursts, superseded requests and different retry targets are distinct', async () => {
  const probe = new FrictionProbe(digest);
  probe.bind('burst', 1);
  probe.mode('book', true, 0);
  probe.mode('book', false, 4800);
  probe.mode('book', true, 5600);
  probe.mode('book', false, 6900);
  probe.mode('book', true, 7100);
  probe.mode('book', false, 7200);
  const old = probe.request('public');
  probe.request('public')(200);
  old(503);
  probe.request('public')(200);
  probe.request('unseal', Date.now(), 2)(409);
  probe.request('unseal', Date.now(), 3)(503);
  expect(probe.report().ranked).toMatchObject([{ event: 'mode_bounce', count: 1 }]);
  probe.request('unseal', Date.now(), 3)(200);
  expect(probe.report().ranked.find(r => r.event === 'http_409_503_retry')?.count).toBe(1);
  await probe.flush();
});

test('local frame estimate ignores stale and incomplete windows and persists the current session only', async () => {
  const probe = new FrictionProbe(digest);
  probe.bind('session-only', 21);
  const old = probe.epoch;
  expect(probe.report().performance.hitchRateMsPerSec).toBeNull();
  probe.frames(old, 500, 35, 29);
  probe.frames(old, 500, 25, 30);
  expect(probe.report().performance).toMatchObject({
    activeMs: 1000, intervals: 59, hitchRateMsPerSec: 60, source: 'ui-interval-60hz-estimate',
  });
  await probe.snapshot();
  const report = JSON.parse((await getPref('localdm.ux.v1.report'))!);
  expect(report.performance.hitchRateMsPerSec).toBe(60);
  expect(JSON.stringify(report)).not.toContain('session-only');
  const restart = new FrictionProbe(digest);
  restart.bind('session-only', 21);
  await restart.flush();
  expect(restart.report().performance.activeMs).toBe(1000);
  probe.bind('session-next', 22);
  probe.frames(old, 2000, 40, 100);
  probe.frames(probe.epoch, -10, 4, 1);
  probe.frames(probe.epoch, 2000, NaN, 1);
  expect(probe.report().performance.activeMs).toBe(0);
  await probe.flush();
});
