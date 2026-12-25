/** 第三版读本：没拆的页不取图、不越过去；自己拆的才揭；裁白边整本一个大小；截取的框换回原页。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { bookBox, pageBox, placePage, toOriginal } from '../src/v3/pageFlip';
import { ReaderPage, type ReaderLeaf, type ReaderPageProps } from '../src/v3/ReaderPage';
import { hitOf } from '../src/v3/ReaderTools';

const mockSeen: Record<string, any> = {};
function mockStub(name: string) { return (props: any) => { mockSeen[name] = props; return null; }; }
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: 'div' }, useSharedValue: (value: unknown) => ({ value }), useAnimatedStyle: () => ({}), withTiming: (v: unknown) => v }));
jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, StyleSheet: { create: (s: object) => s, absoluteFill: {} }, View: ({ children }: any) => children ?? null, ScrollView: 'div', FlatList: () => null, useWindowDimensions: () => ({ width: 1194, height: 834 }) }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/unseal/UnsealFx', () => ({ UnsealFx: mockStub('meteor') }));
jest.mock('../src/v2/kit', () => ({ V2TextInput: () => null }));
jest.mock('../src/v2/theme', () => ({ V2_PEN: {} }));
jest.mock('../src/v3/kit', () => new Proxy({ __esModule: true } as object, { get: (t: any, k) => t[k] ?? (() => null) }));
jest.mock('../src/v2/Frame', () => ({ Frame: (p: any) => { mockSeen.frame = p; return require('react').createElement('div', null, p.children, p.overlay); } }));
jest.mock('../src/v3/Reader', () => ({
  Paper: (p: any) => { mockSeen.papers.push(p); return null; }, Seal: mockStub('seal'), Blank: (p: any) => { mockSeen.blanks.push(p.pageNumber); return null; },
  SealOff: mockStub('peel'), Zoom: mockStub('zoom'),
  Book: (p: any) => { mockSeen.book = p; const s = { width: 500, height: 700 }; return require('react').createElement('div', null, [0, 1, 2, 3, 4, 5, 6].map(i => require('react').createElement('i', { key: i }, p.renderPage(i, s))), p.live?.(s)); },
}));

let root: Root;
const box = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
const leaves: ReaderLeaf[] = Array.from({ length: 9 }, (_, num) => ({ num, source: { uri: `p${num}` }, box: num ? box : null, text: '甲乙丙' }));
const base = (): ReaderPageProps => ({
  kind: 'role', frame: { seat: { name: '甲' }, phase: { number: 1, name: '读本' } } as any, leaves, ratio: 0.7, index: 3, onIndex: jest.fn(), opened: 4, onOpen: jest.fn(),
  two: true, trim: true, tone: 'orig', ink: { still: () => null }, pen: { on: false, onToggle: jest.fn(), finger: false } as any, jump: { open: false, onOpen: jest.fn() },
});
async function show(p: ReaderPageProps) {
  Object.assign(mockSeen, { papers: [], blanks: [], peel: null, seal: null, zoom: null, book: null });
  await act(async () => root.render(<ReaderPage {...p} />));
}
beforeEach(() => {
  const dom = new JSDOM('<div id="r"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(dom.window.document.getElementById('r')!);
});
afterEach(async () => { await act(async () => root.unmount()); jest.useRealTimers(); });

test('没拆的页不画原图，最多翻到下一张封页', async () => {
  await show(base());
  expect(mockSeen.papers.map((x: any) => x.source.uri)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4']);
  expect(mockSeen.seal.pageNumber).toBe(5);
  expect(mockSeen.blanks).toEqual([6]);
  expect(mockSeen.book.last).toBe(5);
});

test('连上时页数变多不揭，自己按过才揭，图出来以后才开始', async () => {
  const p = { ...base(), index: 5 };
  await show({ ...p, opened: 0 });
  await show(p);
  expect(mockSeen.peel).toBeNull();
  await act(async () => mockSeen.seal.onOpen());
  expect(p.onOpen).toHaveBeenCalledWith(5);
  await show({ ...p, opened: 5 });
  expect(mockSeen.peel).toBeNull();
  await act(async () => mockSeen.papers.findLast((x: any) => x.source?.uri === 'p5').onReady());
  expect(mockSeen.peel).not.toBeNull();
  await act(async () => mockSeen.peel.onEnd());
});

test('图一直没来，最多等一会儿也会揭开', async () => {
  jest.useFakeTimers();
  const p = { ...base(), index: 5 };
  await show(p);
  await act(async () => mockSeen.seal.onOpen());
  await show({ ...p, opened: 5 });
  await act(async () => { jest.advanceTimersByTime(1300); });
  expect(mockSeen.peel).not.toBeNull();
});

test('放大着也能翻到下一张封页，拆完不留封条，再下一张接着能拆', async () => {
  const p = { ...base(), index: 4 };
  await show(p);
  await act(async () => mockSeen.book.onZoom(4, 0.5, 0.5));
  await show({ ...p, index: 5 });
  expect(mockSeen.zoom.sealed).toBe(true);
  await act(async () => { mockSeen.zoom.renderPage(5, { width: 100, height: 140 }).props.onOpen(); });
  await show({ ...p, index: 5, opened: 5 });
  expect(mockSeen.zoom.sealed).toBe(false);
  expect(mockSeen.zoom.renderPage(6, { width: 100, height: 140 }).props.onOpen).toBeDefined();
});

test('双击放大只对拆开的页；手指写字时书页不跟着翻', async () => {
  const p = base();
  await show(p);
  await act(async () => mockSeen.book.onZoom(5, 0.5, 0.5));
  expect(mockSeen.zoom).toBeNull();
  await act(async () => mockSeen.book.onZoom(4, 0.5, 0.5));
  expect(p.onIndex).toHaveBeenCalledWith(4);
  expect(mockSeen.zoom.count).toBe(6); // 最后一张是下一页的封条
  expect(mockSeen.frame.hideChrome).toBe(true);
  await act(async () => mockSeen.zoom.onExit());
  await show({ ...p, pen: { ...p.pen, on: true, finger: true } });
  expect(mockSeen.book.enabled).toBe(false);
});

test('停读提示写在顶栏，不停时写环节名', async () => {
  await show({ ...base(), stop: { num: 8, onOpenAll: jest.fn() } });
  expect(mockSeen.frame.phase.name).toBe('读到第 8 页停下');
  await show(base());
  expect(mockSeen.frame.phase.name).toBe('读本');
});

test('裁白边：整本同一个大小，字超出去的页才放宽，没测出来的按整页', () => {
  const wide = { x: 0.02, y: 0.1, width: 0.95, height: 0.8 }, small = { x: 0.2, y: 0.3, width: 0.4, height: 0.2 };
  const book = bookBox([null, box, box, small, wide]);
  expect(book).toMatchObject({ x: 0.1, y: 0.1 });
  expect(pageBox(small, book)).toEqual(pageBox(box, book));
  expect(pageBox(wide, book)!.width).toBeCloseTo(0.95);
  expect(pageBox(null, book)).toBeNull();
  expect(pageBox({ x: 0, y: 0, width: 1, height: 1 }, book)).toBeNull();
  expect(bookBox([null, undefined])).toBeNull();
});

test('截取的框换回原页坐标，和摆放互为反算', () => {
  const at = placePage(box, 0.7, 500, 700);
  const got = toOriginal({ x: (at.left + 0.3 * at.width) / 500, y: (at.top + 0.4 * at.height) / 700, width: (0.2 * at.width) / 500, height: (0.1 * at.height) / 700 }, box, 0.7, 500, 700);
  expect(got.x).toBeCloseTo(0.3); expect(got.y).toBeCloseTo(0.4); expect(got.width).toBeCloseTo(0.2); expect(got.height).toBeCloseTo(0.1);
});

test('搜索只看拆开的页', () => {
  expect(hitOf({ num: 1, text: '前面一些字找到这里后面' }, '找到')).toContain('找到');
  expect(hitOf({ num: 2, text: '找到', sealed: true }, '找到')).toBeNull();
});
