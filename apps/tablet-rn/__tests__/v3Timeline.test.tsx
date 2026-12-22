/** 第三版时间线：没写东西不建列；点到外面不丢字；笔写在哪格就进哪格；笔迹和字不叠。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PersonalTimelineStore } from '../src/data/personalTimelineStore';
import { Timeline, type TimelineProps } from '../src/v3/Timeline';
import { erase, inkOn, layoutRow, toCell, zoom } from '../src/v3/timelineLayout';

const mockSeen: Record<string, any> = {};
const mockPens: any[] = [];
const mockEl = (tag: string, props: object, ...children: any[]) => require('react').createElement(tag, props, ...children);
jest.mock('../src/data/storage', () => ({ getPref: async () => null, setPref: async () => {}, removePref: async () => {} }));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: { View: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children), createAnimatedComponent: () => ({ children }: any) => children }, Easing: { out: () => 0, cubic: 0 },
  useSharedValue: (value: unknown) => ({ value }), useAnimatedStyle: () => ({}), useAnimatedScrollHandler: () => () => {}, withTiming: (v: unknown) => v }));
jest.mock('react-native-gesture-handler', () => ({ ScrollView: ({ children }: any) => children }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native', () => {
  const View = ({ children, testID, onPress, disabled }: any) => mockEl(onPress ? 'button' : 'div', { 'data-testid': testID, onClick: onPress && (() => onPress({ nativeEvent: {} })), disabled }, children);
  return { Platform: { OS: 'ios' }, StyleSheet: { create: (s: object) => s, absoluteFill: {} }, Keyboard: { dismiss: () => {} }, View, Pressable: View };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/StylusInkOverlay', () => ({ StylusInkOverlay: (p: any) => { mockPens.push(p); return p.children; } }));
jest.mock('../src/components/TimelineStrokeSurface', () => ({ TimelineStaticStrokes: () => null, renderStrokeNode: () => null, TIMELINE_INK_COLORS: { chalk: '#f4f1e6', yellow: '#f5d76e', red: '#ff8a7a', blue: '#7fb4ff', green: '#9be29b' } }));
jest.mock('../src/v2/Frame', () => ({ Frame: (p: any) => mockEl('div', {}, p.tools, p.children, p.overlay) }));
jest.mock('../src/v3/theme', () => ({ MARK: '', INK: '', useV3: () => ({ c: {}, dim: true, w: 1194, h: 834, tall: false, reduced: true, main: { left: 88, top: 64, width: 1106, height: 770 } }) }));
jest.mock('../src/v3/ClueFace', () => ({ ClueFace: () => null }));
jest.mock('../src/v3/ReaderTools', () => ({ Field: (p: any) => { mockSeen[p.testID] = p; return null; } }));
jest.mock('../src/v3/kit', () => {
  const Tap = ({ testID, onPress, disabled, children, label }: any) => mockEl('button', { 'data-testid': testID, onClick: onPress, disabled }, children ?? label);
  const Text = ({ children, testID }: any) => mockEl('span', { 'data-testid': testID }, children);
  return { Tap, IconButton: Tap, TextTap: Tap, T: Text, Mark: Text, Icon: () => null, Face: () => null, Panel: ({ visible, children }: any) => (visible ? mockEl('div', {}, children) : null) };
});

const pt = (x: number, y: number) => ({ x, y });
const ink = (anchorTickId: string, ...points: { x: number; y: number }[]) => ({ id: anchorTickId, color: '#f4f1e6', width: 2, highlighter: false, anchorTickId, points }) as any;
const TICKS = ['a', 'b', 'c'].map(id => ({ id, label: id }));
const event = (id: string, from: string, to = from, patch = {}) => ({ id, kind: 'event', laneIds: ['L'], startTickId: from, endTickId: to, place: '', text: '在走廊', createdAt: 0, updatedAt: 0, ...patch }) as any;
const lay = (patch = {}) => layoutRow({ ticks: TICKS, laneId: 'L', events: [], strokes: {}, spans: {}, colW: 240, minH: 100, font: 18, ...patch });

describe('排布', () => {
  test('笔迹、短的、跨几列的都不互相压，放不下就长高', () => {
    const row = lay({ strokes: { 'L|b': [ink('b', pt(10, 60))] }, events: [event('1', 'b'), event('2', 'a', 'c'), event('3', 'c', 'c', { kind: 'card' })] });
    const [wide, one, card] = ['2', '1', '3'].map(id => row.blocks.find(b => b.event.id === id)!);
    expect(wide!.width).toBe(702);
    expect(wide!.top).toBeGreaterThan(60);
    expect(one!.top).toBeGreaterThanOrEqual(wide!.top + wide!.height);
    expect(card!.top).toBeGreaterThanOrEqual(wide!.top + wide!.height);
    expect(row.height).toBeGreaterThanOrEqual(Math.max(one!.top + one!.height, card!.top + card!.height));
    expect(lay({ events: [event('1', 'a')] }).blocks[0]).toMatchObject({ top: 9, height: 82 });
  });

  test('时间挪过先后以后，头尾反过来的也摆得出来；没有这列的不画', () => {
    expect(lay({ events: [event('1', 'c', 'a'), event('2', '没了')] }).blocks).toMatchObject([{ from: 0, to: 2 }]);
  });

  test('连起来的格子：第二列落的笔归第二列，放大以后换算得回来，橡皮擦得到', () => {
    const row = lay({ spans: { 'L|a': 2 }, strokes: { 'L|a': [ink('a', pt(5, 5)), ink('b', pt(400, 20))] } });
    expect(row.cells.map(x => [x.at, x.span])).toEqual([[0, 2], [2, 1]]);
    const geo = row.cells[0]!.geo, scale = geo.cols[1]!.scale;
    expect(scale).toBeLessThan(1);
    const local = toCell(zoom(geo, 2), [pt(2 * (240 + 100 * scale), 2 * 20 * scale)]);
    expect(local.anchorTickId).toBe('b');
    expect(local.points[0]!.x).toBeCloseTo(100);
    expect(local.points[0]!.y).toBeCloseTo(20);
    expect(erase(geo, row.cells[0]!.strokes, 240 + 400 * scale, 20 * scale)).toHaveLength(1);
    expect(erase(geo, row.cells[0]!.strokes, 120, 90)).toBe(row.cells[0]!.strokes);
  });

  test('白笔落在黄纸上换成深色，暗底不动', () => {
    expect(inkOn('#f4f1e6', false)).toBe('#f4f1e6');
    expect(inkOn('#F4F1E6', true)).toBe(inkOn('#f5ede0', true));
    expect(inkOn('#224466', true)).toBe('#224466');
  });
});

describe('操作', () => {
  let root: Root, store: PersonalTimelineStore, n = 0;
  const spy = { onCopy: jest.fn(), onBoard: jest.fn(), onSource: jest.fn(), onPerson: jest.fn() };
  const people = ['r0', 'r1'].map(id => ({ id, name: `角色${id}`, face: null }));
  const $ = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  const press = (id: string) => act(async () => { $(id)!.click(); });
  const type = (text: string) => act(async () => { mockSeen['line-text'].onChangeText(text); });
  const pen = async (which: 'grid' | 'head', ...points: { x: number; y: number }[]) => {
    const layer = mockPens.filter(x => x.allowWebMouse === undefined).slice(-2)[which === 'head' ? 0 : 1];
    await act(async () => { points.forEach((q, i) => (i ? layer.onStrokeMove : layer.onStrokeStart)(q.x, q.y)); layer.onStrokeEnd(); });
  };
  const show = (patch: Partial<TimelineProps> = {}) => act(async () => {
    root.render(<Timeline frame={{} as never} store={store} people={people} clues={[]} image={() => null} groupName={x => x} clip={null} {...spy} {...patch} />);
  });
  beforeEach(async () => {
    const dom = new JSDOM('<div id="app"></div>');
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
    root = createRoot(document.getElementById('app')!);
    store = new PersonalTimelineStore();
    await store.bind('s', 'r0', ++n);
    Object.values(spy).forEach(f => f.mockClear());
    await show();
  });
  afterEach(() => act(async () => { root.unmount(); }));

  test('点开空格不建列，打了字点到外面才建，内容不丢', async () => {
    await press('line-cell-lane-me-1');
    expect(store.getTicks()).toHaveLength(0);
    await press('line-type');
    await type(' 在走廊 ');
    await press('line-card-out');
    expect(store.getTicks()).toHaveLength(2);
    expect(store.getEvents()).toMatchObject([{ text: '在走廊', startTickId: store.getTicks()[1]!.id }]);
    expect($('line-card')).toBeNull();
  });

  test('改成空的就是删；直接离开这一页也算写完', async () => {
    let e!: { id: string };
    await act(async () => { const tick = store.insertTick({ label: '早上' }); e = store.addEvent({ laneIds: ['lane-me'], startTickId: tick.id, place: '走廊', text: '等人' })!; });
    await press('line-cell-lane-me-0');
    await press(`line-event-${e.id}`);
    expect(mockSeen['line-text'].value).toBe('走廊 等人');
    await type('走廊里等人');
    await act(async () => { root.render(null); });
    expect(store.getEvents()).toMatchObject([{ place: '', text: '走廊里等人' }]);
    await show();
    await press('line-cell-lane-me-0');
    await press(`line-event-${e.id}`);
    await type(' ');
    await press('line-card-out');
    expect(store.getEvents()).toHaveLength(0);
  });

  test('笔直接写进那一格；笔尖点一下是打开', async () => {
    await pen('grid', pt(300, 20), pt(320, 40));
    const tick = store.getTicks()[1]!;
    expect(store.getCellStrokes('lane-me', tick.id)).toHaveLength(1);
    expect(store.getCellStrokes('lane-me', tick.id)[0]!.points[0]!.x).toBeCloseTo(300 - 237.5);
    const later = Date.now() + 5000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    await pen('grid', pt(20, 20));
    clock.mockRestore();
    expect($('line-card')).not.toBeNull();
    expect(store.getCellStrokes('lane-me', store.getTicks()[0]!.id)).toHaveLength(0);
    await press('line-card-out');
    await pen('head', pt(10, 10), pt(40, 30));
    expect(store.getTickStrokes(store.getTicks()[0]!.id)).toHaveLength(1);
  });

  test('拉长、挪走、框一块都是再点格子；收起的人加回来内容还在', async () => {
    await press('line-everyone');
    const lane = store.getVisibleLanes()[1]!.id;
    let a = '', b = '', e = '';
    await act(async () => {
      [a, b] = ['早', '午', '晚'].map(label => store.insertTick({ label }).id) as [string, string];
      e = store.addEvent({ laneIds: ['lane-me'], startTickId: a, text: '等人' })!.id;
    });
    await press('line-cell-lane-me-0');
    await press(`line-event-more-${e}`);
    await press('line-event-end');
    await press('line-cell-lane-me-1');
    expect(store.getEvents()[0]).toMatchObject({ startTickId: a, endTickId: b });
    await press('line-cell-lane-me-1');
    await press(`line-event-more-${e}`);
    await press('line-event-move');
    await press(`line-cell-${lane}-1`);
    expect(store.getEvents()[0]).toMatchObject({ laneIds: [lane], startTickId: b });
    await press('line-more');
    await press('line-crop');
    await press(`line-cell-${lane}-2`);
    await press('line-cell-lane-me-1');
    await press('line-crop-board');
    expect(spy.onBoard.mock.calls[0][0].summaryText).toContain('角色r1：午～晚 等人');
    await press(`line-name-${lane}`);
    await press('line-hide');
    expect($(`line-name-${lane}`)).toBeNull();
    await press('line-add');
    await press('line-add-r1');
    expect(store.getEvents()).toHaveLength(1);
    expect($(`line-name-${lane}`)).not.toBeNull();
  });

  test('线索收回了还占着位置，但看不了出处', async () => {
    let id = '';
    await act(async () => { const tick = store.insertTick({ label: '早' }); id = store.addEvent({ kind: 'card', cardId: 'x', laneIds: ['lane-me'], startTickId: tick.id })!.id; });
    await press('line-cell-lane-me-0');
    expect($(`line-event-${id}`)!.textContent).toContain('收回');
    await press(`line-event-${id}`);
    expect(spy.onSource).not.toHaveBeenCalled();
    await press(`line-event-more-${id}`);
    expect($('line-event-source')).toBeNull();
  });
});
