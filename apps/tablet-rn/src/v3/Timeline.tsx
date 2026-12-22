import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg from 'react-native-svg';
import { useAndroidBack } from '../components/androidSystemUi';
import { StylusInkOverlay } from '../components/StylusInkOverlay';
import { renderStrokeNode, TIMELINE_INK_COLORS, TimelineStaticStrokes } from '../components/TimelineStrokeSurface';
import type { AppClipboardItem } from '../data/appClipboard';
import type { BoardStrokePoint } from '../data/personalBoardStore';
import { buildTimelineRangeExport, type PersonalTimelineStore, type TimelineEvent, type TimelineLane, type TimelineRangeExport, type TimelineTick } from '../data/personalTimelineStore';
import { Frame, type FrameProps } from '../v2/Frame';
import { ClueFace } from './ClueFace';
import { ratioOf, sideOf, type Clue, type ClueImage } from './clueLayout';
import { Face, Icon, IconButton, Mark, Panel, T, Tap, TextTap } from './kit';
import { Field } from './ReaderTools';
import { INK, MARK, SONG, useV3 } from './theme';
import { erase, eventText, inkOn, layoutRow, toCell, zoom, type Cell, type Row } from './timelineLayout';

const YELLOW = '#e9e2b4';
const HEAD = 58;
const PEN_WIDTH = 2.6;
const COLORS = [['chalk', '白'], ['yellow', '黄'], ['red', '红'], ['blue', '蓝'], ['green', '绿']] as const;
type Color = (typeof COLORS)[number][0];
const HScroll = Animated.createAnimatedComponent(ScrollView);

export interface TimelinePerson { id: string; name: string; face: ImageSource | null }
export interface TimelineProps {
  frame: Omit<FrameProps, 'section'>;
  /** 已经 bind 过这一局、这个角色 */
  store: PersonalTimelineStore;
  /** 这本所有的角色，自己排第一 */
  people: readonly TimelinePerson[];
  /** 现在能看的线索，已经排好次序 */
  clues: readonly Clue[];
  image: ClueImage;
  groupName: (key: string) => string;
  /** 复制着的东西，没有就不出「贴进来」 */
  clip: Omit<AppClipboardItem, 'id' | 'createdAt'> | null;
  onCopy: (item: { kind: 'text' | 'card'; text: string; label: string; cardId?: string | null; page?: number | null; roleId?: string | null; width?: number; height?: number }) => void;
  /** 贴到大家的黑板 */
  onBoard: (block: TimelineRangeExport) => void;
  /** 翻到出处。去不了的理由由外面用 tip 说 */
  onSource: (event: TimelineEvent) => void;
  /** 打开这个人的笔记 */
  onPerson: (id: string) => void;
  tip?: string | null;
  /** 设置、座位、笔记这类整屏弹窗 */
  overlay?: React.ReactNode;
}

/** 点了菜单里的「拉长」「挪到别处」「框一块」以后，下一次点格子是在选地方 */
type Choosing = { kind: 'end' | 'move'; event: TimelineEvent; laneId: string } | { kind: 'crop'; a: [number, number] | null; b: [number, number] | null };
type Menu = { kind: 'add' | 'more' } | { kind: 'head'; at: number; x: number } | { kind: 'name'; laneId: string; y: number };
interface Spot { laneId: string; at: number; x: number; y: number; w: number; h: number }

export function Timeline(p: TimelineProps) {
  const { store, people, clues } = p;
  const { c, dim, main, tall } = useV3();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.subscribe(redraw), [store]);
  const revision = store.revision;
  const ticks = store.getTicks();
  const [spot, setSpot] = useState<Spot | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pick, setPick] = useState<Choosing | null>(null);
  const [marked, setMarked] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const [color, setColor] = useState<Color>('chalk');
  const [say, setSay] = useState<string | null>(null);
  useEffect(() => { if (!say) return; const t = setTimeout(() => setSay(null), 2600); return () => clearTimeout(t); }, [say]);

  // ---------- 尺寸 ----------
  const nameW = tall ? 96 : 132, view = main.width - 24 - nameW;
  const fits = Math.max(1, Math.round(view / 238));
  // 一个时间都没有时摆满一屏空列，点哪列都能开始
  const ghosts = ticks.length ? 1 : fits;
  const base = view / fits;
  const colW = small ? Math.max(120, Math.min(base, view / Math.max(1, ticks.length))) : base;
  const minH = small ? 72 : tall ? 150 : 103, font = small ? 13 : 18;
  const rows = useMemo(() => {
    let top = 0;
    return store.getVisibleLanes().map(lane => {
      const person = people.find(x => x.id === lane.roleId);
      const row = layoutRow({ ticks: store.getTicks(), laneId: lane.id, events: store.getEvents(), strokes: store.getAllCellStrokes(), spans: store.getAllCellSpans(), colW, minH, font });
      const out = { lane, name: person?.name ?? lane.name, face: person?.face ?? null, row, top };
      top += row.height;
      return out;
    });
    // store 是同一个对象，内容变没变看 revision
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, revision, people, colW, minH, font]);
  const bodyH = rows.length ? rows.at(-1)!.top + rows.at(-1)!.row.height : 0;
  const width = (ticks.length + ghosts) * colW;
  const cards = useMemo(() => new Map(clues.map(x => [x.id, x])), [clues]);

  // ---------- 滚动 ----------
  const x = useSharedValue(0), y = useRef(0);
  const across = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const onScroll = useAnimatedScrollHandler(e => { x.value = e.contentOffset.x; });
  const follow = useAnimatedStyle(() => ({ transform: [{ translateX: -x.value }] }));
  const lastId = ticks.at(-1)?.id, seen = useRef({ id: lastId, count: ticks.length });
  useEffect(() => {
    // 在末尾加了时间就跟过去
    if (lastId !== seen.current.id && ticks.length > Math.max(1, seen.current.count) && spot === null) across.current?.scrollToEnd({ animated: true });
    seen.current = { id: lastId, count: ticks.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastId, ticks.length]);

  // ---------- 动作 ----------
  /** 还没建的列，写了东西才真的建 */
  const tickAt = useCallback((at: number) => {
    while (store.getTicks().length <= at) store.insertTick({ label: '' });
    return store.getTicks()[at]!.id;
  }, [store]);
  const closeAll = () => { Keyboard.dismiss(); setMenu(null); setSpot(null); setPick(null); };
  useAndroidBack(61, !!(menu || spot || pick), () => { closeAll(); return true; });

  const live = useRef({ rows, pick, colW, minH });
  live.current = { rows, pick, colW, minH };
  const open = useCallback((laneId: string, at: number) => {
    const { rows: list, colW: wide } = live.current, lane = list.findIndex(r => r.lane.id === laneId);
    const cell = list[lane]?.row.cells.find(k => at >= k.at && at < k.at + k.span);
    setMarked(store.getTicks()[at]?.id ?? null);
    setSpot({ laneId, at: cell?.at ?? at, x: (cell?.left ?? at * wide) - x.value, y: HEAD + list[lane]!.top - y.current, w: cell?.width ?? wide, h: list[lane]!.row.height });
  }, [store, x]);
  const press = useCallback((laneId: string, at: number) => {
    const { pick: now, rows: list } = live.current, lane = list.findIndex(r => r.lane.id === laneId);
    setMenu(null);
    if (!now) return open(laneId, at);
    if (now.kind === 'crop') {
      if (at >= store.getTicks().length) return;
      return setPick(now.a && !now.b ? { ...now, b: [lane, at] } : { ...now, a: [lane, at], b: null });
    }
    if (now.kind === 'end') store.resizeEventSpan(now.event.id, tickAt(at));
    else store.moveEvent(now.event.id, { fromLaneId: now.laneId, toLaneId: laneId, toStartTickId: tickAt(at) });
    setPick(null);
  }, [open, store, tickAt]);

  const inkedAt = useRef(0);
  const write = (points: BoardStrokePoint[]) => {
    const first = points[0]!, at = Math.floor(first.x / colW), hit = rows.find(r => first.y >= r.top && first.y < r.top + r.row.height);
    if (!hit || at < 0 || at >= ticks.length + ghosts) return;
    // 笔尖点一下是打开这格；正写着的时候点的是字里的点
    const dot = points.every(q => Math.hypot(q.x - first.x, q.y - first.y) < 4);
    if (pick || (dot && Date.now() - inkedAt.current > 1500)) return press(hit.lane.id, at);
    inkedAt.current = Date.now();
    const cell = hit.row.cells.find(k => at >= k.at && at < k.at + k.span);
    const tickId = tickAt(cell?.at ?? at);
    const local = points.map(q => ({ x: q.x - (cell?.left ?? at * colW), y: q.y - hit.top }));
    setMarked(tickId);
    store.addCellStroke(hit.lane.id, tickId, { color: TIMELINE_INK_COLORS[color], width: PEN_WIDTH, highlighter: false, ...(cell ? toCell(cell.geo, local) : { points: local }) });
  };
  const writeHead = (points: BoardStrokePoint[]) => {
    const at = Math.floor(points[0]!.x / colW);
    if (at < 0 || at >= ticks.length + ghosts || pick) return;
    if (ticks[at]?.label) return pressHead(at);
    store.addTickStroke(tickAt(at), { color: TIMELINE_INK_COLORS[color], width: PEN_WIDTH, highlighter: false, points: points.map(q => ({ x: q.x - at * colW, y: q.y })) });
  };
  const pressHead = (at: number) => {
    if (pick) return;
    setMarked(ticks[at]?.id ?? null);
    setSpot(null);
    setMenu({ kind: 'head', at, x: nameW + at * colW - x.value });
  };

  const crop = pick?.kind === 'crop' && pick.a ? { l0: Math.min(pick.a[0], (pick.b ?? pick.a)[0]), l1: Math.max(pick.a[0], (pick.b ?? pick.a)[0]), t0: Math.min(pick.a[1], (pick.b ?? pick.a)[1]), t1: Math.max(pick.a[1], (pick.b ?? pick.a)[1]) } : null;
  const cut = () => buildTimelineRangeExport(
    // 导出的文字里写名字，不写「我」
    { ...store.getSnapshot(), lanes: rows.map(r => ({ ...r.lane, name: r.name })) },
    { laneIds: rows.slice(crop!.l0, crop!.l1 + 1).map(r => r.lane.id), tickIds: ticks.slice(crop!.t0, crop!.t1 + 1).map(t => t.id) },
    id => { const clue = cards.get(id); return clue ? p.groupName(clue.group) : '线索'; });

  const absent = people.filter(x => !rows.some(r => r.lane.roleId === x.id));
  const gone = store.getAllLanes().filter(l => l.hidden && !l.roleId);
  const spotRow = spot && rows.find(r => r.lane.id === spot.laneId);
  const menuLane = menu?.kind === 'name' ? rows.find(r => r.lane.id === menu.laneId) : null;
  const tip = p.tip ?? say;

  return (
    <Frame {...p.frame} fit section="timeline"
      tools={<>
        <IconButton testID="line-undo" icon="undo" label="撤销" disabled={!store.canUndo} onPress={() => store.undo()} />
        <IconButton testID="line-add" icon="addUser" label="加一个人" onPress={() => { setSpot(null); setMenu(menu?.kind === 'add' ? null : { kind: 'add' }); }} />
        <IconButton testID="line-more" icon="more" label="更多" onPress={() => { setSpot(null); setMenu(menu?.kind === 'more' ? null : { kind: 'more' }); }} />
      </>}
      overlay={<>
        {!!tip && <View pointerEvents="none" accessibilityLiveRegion="polite" style={[styles.tip, { top: main.top + 20 }]}><Mark testID="line-tip">{tip}</Mark></View>}
        {p.overlay}
      </>}>
      <View style={{ flex: 1, marginLeft: 24, overflow: 'hidden' }}>
        <View style={{ height: HEAD, marginLeft: nameW, overflow: 'hidden', zIndex: 1 }}>
          <Animated.View style={[{ width, height: HEAD }, follow]}>
            <Ink color={inkOn(TIMELINE_INK_COLORS[color], !dim)} onStroke={writeHead}>
              {[...ticks, ...Array<null>(ghosts).fill(null)].map((tick, at) => (
                <Head key={tick?.id ?? `ghost${at}`} tick={tick} left={at * colW} width={colW} small={small} on={!!tick && tick.id === marked}
                  strokes={tick ? store.getTickStrokes(tick.id) : []} onPress={() => pressHead(at)} />
              ))}
            </Ink>
          </Animated.View>
        </View>
        <ScrollView testID="line-rows" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" scrollEventThrottle={16} onScroll={e => { y.current = e.nativeEvent.contentOffset.y; }}>
          <View style={{ flexDirection: 'row' }}>
            <View style={{ width: nameW }}>
              {rows.map(({ lane, name, face, row, top }) => (
                <Tap key={lane.id} testID={`line-name-${lane.id}`} accessibilityLabel={name} onPress={() => { setSpot(null); setMenu({ kind: 'name', laneId: lane.id, y: HEAD + top - y.current }); }}
                  style={[styles.name, tall && styles.nameTall, { height: row.height, borderColor: c.ln }]}>
                  <Face source={face} name={name} size={small ? 32 : tall ? 46 : 42} />
                  <T bold size={small ? 13 : 15} lines={2} style={{ flexShrink: 1 }}>{name}</T>
                  {/* 旧版能在名字上手写，写过的照样显示 */}
                  {store.getLaneNameStrokes(lane.id).length > 0 && <TimelineStaticStrokes strokes={store.getLaneNameStrokes(lane.id).map(s => ({ ...s, color: inkOn(s.color, !dim) }))} width={nameW} height={row.height} scale={0.6} />}
                </Tap>
              ))}
            </View>
            <HScroll ref={across as never} testID="line-cells" horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" scrollEventThrottle={16} onScroll={onScroll} style={{ flex: 1 }}>
              <View style={{ width, height: bodyH }}>
                <Ink color={inkOn(TIMELINE_INK_COLORS[color], !dim)} onStroke={write}>
                  {rows.map(({ lane, name, row, top }) => (
                    <Lane key={lane.id} lane={lane} name={name} row={row} top={top} colW={colW} ticks={ticks} ghosts={ghosts} font={font} cards={cards} image={p.image} groupName={p.groupName}
                      marked={ticks.findIndex(t => t.id === marked)} onPress={press} />
                  ))}
                  {crop && <View pointerEvents="none" style={[styles.crop, { left: crop.t0 * colW, width: (crop.t1 - crop.t0 + 1) * colW, top: rows[crop.l0]!.top, height: rows[crop.l1]!.top + rows[crop.l1]!.row.height - rows[crop.l0]!.top }]} />}
                </Ink>
              </View>
            </HScroll>
          </View>
          {rows.length < 2 && absent.length > 0 && (
            <Tap testID="line-everyone" onPress={() => absent.forEach(x => store.addRoleLane(x.id, x.name))} style={styles.everyone}><T song bold size={20}>把其他人都加上</T></Tap>
          )}
          <View style={{ height: 90 }} />
        </ScrollView>

        {pick && (
          <View testID="line-pick" style={[styles.bar, styles.pickBar, { backgroundColor: c.sf }]}>
            <T song bold size={19} style={{ marginHorizontal: 14 }}>
              {pick.kind !== 'crop' ? (pick.kind === 'end' ? '点它到哪一格为止' : '点要挪到的那格') : !pick.a ? '点一个角上的格子' : !pick.b ? '再点对面那个角' : '框好了'}
            </T>
            {crop && pick.kind === 'crop' && pick.b && <>
              <TextTap testID="line-crop-board" label="贴到大家的黑板" bold onPress={() => { p.onBoard(cut()); setPick(null); }} />
              <TextTap testID="line-crop-copy" label="复制" bold onPress={() => { const b = cut(); p.onCopy({ kind: 'text', text: b.summaryText, label: b.sourceLabel, width: b.width, height: b.height }); setPick(null); }} />
            </>}
            <TextTap testID="line-pick-cancel" label="算了" onPress={() => setPick(null)} />
          </View>
        )}

        {spot && spotRow && (
          <CellCard key={`${spot.laneId}-${spot.at}`} spot={spot} laneId={spot.laneId} name={spotRow.name} face={spotRow.face} left={nameW} colW={colW} row={spotRow.row}
            color={color} onColor={setColor} tickAt={tickAt} cards={cards} lanes={rows} {...p} onSay={setSay}
            onPick={next => { setSpot(null); setPick(next); }} onClose={() => setSpot(null)} />
        )}

        {menu && menu.kind !== 'name' && (
          <Pop key={menu.kind + (menu.kind === 'head' ? menu.at : '')} testID={`line-menu-${menu.kind}`} onClose={() => { Keyboard.dismiss(); setMenu(null); }}
            style={menu.kind === 'head' ? { top: HEAD, left: Math.max(0, Math.min(menu.x, main.width - 24 - 320)), width: 300 } : { top: 4, right: 18, width: 300 }}>
            {menu.kind === 'head' && <HeadMenu store={store} at={menu.at} tickAt={tickAt} onClose={() => { Keyboard.dismiss(); setMenu(null); }} />}
            {menu.kind === 'add' && <>
              {absent.map(x => (
                <Tap key={x.id} testID={`line-add-${x.id}`} accessibilityLabel={`加上${x.name}`} onPress={() => { store.addRoleLane(x.id, x.name); }} style={styles.item}>
                  <Face source={x.face} name={x.name} size={38} /><T size={18}>{x.name}</T>
                </Tap>
              ))}
              {gone.map(l => <Item key={l.id} label={l.name} onPress={() => { store.addCustomLane(l.name); }} />)}
              <Entry testID="line-add-other" placeholder="剧本里没有的人" onDone={name => { store.addCustomLane(name); }} />
            </>}
            {menu.kind === 'more' && <>
              <Item testID="line-redo" label="重做" disabled={!store.canRedo} onPress={() => { store.redo(); }} />
              <Item testID="line-small" label={small ? '恢复大小' : '缩小看全部'} onPress={() => { setSmall(!small); setMenu(null); }} />
              <Item testID="line-crop" label="框一块" disabled={!ticks.length} onPress={() => { setMenu(null); setPick({ kind: 'crop', a: null, b: null }); }} />
              <Item testID="line-clear" label="全部清空" disabled={store.isEmpty && rows.length < 2} onPress={() => { store.clearTimeline(); setMenu(null); setSay('清空了，点撤销能找回来'); }} />
            </>}
          </Pop>
        )}
        {menu?.kind === 'name' && menuLane && (
          <Pop testID="line-menu-name" onClose={() => setMenu(null)} style={{ left: nameW - 8, top: Math.max(HEAD, Math.min(menu.y, main.height - 150)), width: 240 }}>
            {!!menuLane.lane.roleId && <Item testID="line-notes" label={menuLane.lane.isSelf ? '我的笔记' : 'TA 的笔记'} onPress={() => { setMenu(null); p.onPerson(menuLane.lane.roleId!); }} />}
            {!menuLane.lane.isSelf && <Item testID="line-hide" label="收起这一行" onPress={() => { store.hideLane(menuLane.lane.id); setMenu(null); setSay('收起了，加回来时内容还在'); }} />}
          </Pop>
        )}
      </View>
    </Frame>
  );
}

// ---------- 笔 ----------
/** 笔写的一层。手指照样能滑能点，写的时候只重画自己。 */
function Ink({ color, width = PEN_WIDTH, mouse, rubber, onStroke, onRub, children }: {
  color: string; width?: number; /** 网页上鼠标也能写 */ mouse?: boolean; rubber?: boolean;
  onStroke: (points: BoardStrokePoint[]) => void; onRub?: (x: number, y: number) => void; children?: React.ReactNode;
}) {
  const points = useRef<BoardStrokePoint[]>([]);
  const [draft, setDraft] = useState<BoardStrokePoint[] | null>(null);
  const add = (x: number, y: number) => {
    if (rubber) return onRub?.(x, y);
    points.current = [...points.current, { x, y }];
    setDraft(points.current);
  };
  const end = (done: boolean, straight?: boolean) => {
    const list = points.current;
    points.current = [];
    setDraft(null);
    if (done && list.length) onStroke(straight && list.length > 1 ? [list[0]!, list.at(-1)!] : list);
  };
  return (
    <StylusInkOverlay allowWebMouse={mouse} onStrokeStart={add} onStrokeMove={add} onStrokeEnd={straight => end(true, straight)} onStrokeCancel={() => end(false)}>
      {children}
      {!!draft && <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}>{renderStrokeNode({ id: 'draft', color, width, highlighter: false, points: draft }, 'draft')}</Svg>}
    </StylusInkOverlay>
  );
}

// ---------- 表 ----------
function Head({ tick, left, width, small, on, strokes, onPress }: {
  tick: TimelineTick | null; left: number; width: number; small: boolean; on: boolean; strokes: ReturnType<PersonalTimelineStore['getTickStrokes']>; onPress: () => void;
}) {
  const { dim } = useV3();
  const size = small ? 16 : 21;
  return (
    <Tap testID={tick ? `line-tick-${tick.id}` : undefined} accessibilityLabel={tick ? `时间，${tick.label || '还没写'}` : '加一个时间'} onPress={onPress} style={[styles.head, { left, width }]}>
      {tick?.label ? on ? <Mark size={size - 1}>{tick.label}</Mark> : <T song bold size={size} lines={1} style={{ marginLeft: 7 }}>{tick.label}</T>
        : strokes.length ? <TimelineStaticStrokes strokes={strokes.map(s => ({ ...s, color: inkOn(s.color, !dim) }))} width={width} height={HEAD} scale={small ? 0.6 : 1} />
          : <T song size={size - 2} dim={3} style={{ marginLeft: 7 }}>{tick ? '几点' : '加时间'}</T>}
    </Tap>
  );
}

const Lane = React.memo(function Lane({ lane, name, row, top, colW, ticks, ghosts, font, cards, image, groupName, marked, onPress }: {
  lane: TimelineLane; name: string; row: Row; top: number; colW: number; ticks: readonly TimelineTick[]; ghosts: number; font: number;
  cards: ReadonlyMap<string, Clue>; image: ClueImage; groupName: (key: string) => string; /** 正看着第几列 */ marked: number; onPress: (laneId: string, at: number) => void;
}) {
  const { c, dim } = useV3();
  const on = (at: number, span: number) => marked >= at && marked < at + span;
  const label = (cell: Cell) => [name, ticks[cell.at]!.label || '还没写时间', ...row.blocks.filter(b => b.from < cell.at + cell.span && b.to >= cell.at).map(b => (b.event.kind === 'card' ? '一张线索' : eventText(b.event))), cell.strokes.length > 0 && '有手写'].filter(Boolean).join('，');
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, top, height: row.height }}>
      {row.cells.map(cell => (
        <Pressable key={cell.at} testID={`line-cell-${lane.id}-${cell.at}`} accessibilityRole="button" accessibilityLabel={label(cell)}
          // 合并过的长格，点哪一列就认哪一列
          onPress={e => onPress(lane.id, cell.at + Math.max(0, Math.min(cell.span - 1, Math.floor((e.nativeEvent.locationX ?? 0) / colW))))}
          style={({ pressed }) => [styles.cell, { left: cell.left, width: cell.width, height: row.height, borderColor: c.ln }, pressed && { backgroundColor: c.ln }]}>
          {cell.strokes.length > 0 && on(cell.at, cell.span) && <View style={[styles.paper, { bottom: Math.max(4, row.height - cell.inked - 12), backgroundColor: YELLOW }]} />}
          <TimelineStaticStrokes width={cell.width} height={row.height} geo={cell.geo} strokes={cell.strokes.map(s => ({ ...s, color: inkOn(s.color, !dim || on(cell.at, cell.span)) }))} />
        </Pressable>
      ))}
      {Array.from({ length: ghosts }, (_, i) => (
        <Pressable key={`ghost${i}`} testID={`line-cell-${lane.id}-${ticks.length + i}`} accessibilityRole="button" accessibilityLabel={`${name}，后面空着的一格`} onPress={() => onPress(lane.id, ticks.length + i)}
          style={({ pressed }) => [styles.cell, { left: (ticks.length + i) * colW, width: colW, height: row.height, borderColor: c.ln }, pressed && { backgroundColor: c.ln }]} />
      ))}
      {row.blocks.map(b => {
        const lit = on(b.from, b.to - b.from + 1), fg = lit ? INK : c.fg, clue = b.event.cardId ? cards.get(b.event.cardId) : null;
        return (
          <View key={b.event.id} pointerEvents="none" style={[styles.block, { left: b.left, top: b.top, width: b.width, height: b.height, backgroundColor: lit ? YELLOW : c.sf }]}>
            {b.event.kind === 'card'
              ? <CardLine clue={clue} height={Math.min(b.height - 16, font * 5 - 16)} font={font} color={fg} image={image} groupName={groupName} />
              : <T song size={font} lines={Math.max(1, Math.floor((b.height - 14) / Math.round(font * 1.45)))} style={{ color: fg, lineHeight: Math.round(font * 1.45) }}>{eventText(b.event)}</T>}
          </View>
        );
      })}
    </View>
  );
});

function CardLine({ clue, height, font, color, image, groupName }: { clue: Clue | null | undefined; height: number; font: number; color: string; image: ClueImage; groupName: (key: string) => string }) {
  if (!clue) return <T song size={font} style={{ color, opacity: 0.7 }}>这张线索收回了</T>;
  const width = Math.min(height * ratioOf(clue), height * 1.5);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width, height }}><ClueFace clue={clue} side={sideOf(clue, clue.showBack)} size="thumb" width={width} image={image} label={groupName(clue.group)} radius={5} /></View>
      <T song size={font} lines={2} style={{ color, flexShrink: 1 }}>{groupName(clue.group)}</T>
    </View>
  );
}

// ---------- 小菜单 ----------
function Pop({ style, onClose, testID, children }: { style: ViewStyle; onClose: () => void; testID?: string; children: React.ReactNode }) {
  const { c, main } = useV3();
  return (
    <>
      <Pressable accessibilityLabel="关闭菜单" onPress={onClose} style={[StyleSheet.absoluteFill, { zIndex: 8 }]} />
      <View testID={testID} accessibilityRole="menu" style={[styles.pop, { backgroundColor: c.sf, maxHeight: main.height - (Number(style.top) || 0) - 16 }, style]}>
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </View>
    </>
  );
}
function Item({ label, disabled, onPress, testID, on }: { label: string; disabled?: boolean; onPress: () => void; testID?: string; on?: boolean }) {
  const { c } = useV3();
  return (
    <Tap testID={testID} accessibilityRole="menuitem" accessibilityLabel={label} accessibilityState={on === undefined ? undefined : { selected: on }} disabled={disabled} onPress={onPress} style={styles.item}>
      <T size={18} bold={on}>{label}</T>
      {on && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.fg }} />}
    </Tap>
  );
}
/** 写一行字，回车就算数；点到别处也算，不丢。 */
function Entry({ initial = '', placeholder, onDone, testID }: { initial?: string; placeholder: string; onDone: (text: string) => void; testID?: string }) {
  const { c } = useV3();
  const [text, setText] = useState(initial);
  const now = useRef({ text, onDone, sent: initial });
  now.current.text = text;
  now.current.onDone = onDone;
  const send = useCallback(() => {
    const value = now.current.text.trim();
    if (!value || value === now.current.sent) return;
    now.current.sent = value;
    now.current.onDone(value);
  }, []);
  useEffect(() => send, [send]);
  return (
    <View style={[styles.entry, { backgroundColor: c.ln }]}>
      <Field testID={testID} value={text} placeholder={placeholder} accessibilityLabel={placeholder} maxLength={30} returnKeyType="done" onChangeText={setText}
        onSubmitEditing={() => { send(); if (!initial) setText(''); }} />
    </View>
  );
}

function HeadMenu({ store, at, tickAt, onClose }: { store: PersonalTimelineStore; at: number; tickAt: (at: number) => string; onClose: () => void }) {
  const tick = store.getTicks()[at], last = store.getTicks().length - 1;
  const act = (f: () => void) => () => { f(); onClose(); };
  return (
    <>
      <Entry testID="line-tick-label" initial={tick?.label ?? ''} placeholder="几点，或者什么时候" onDone={text => { store.updateTickLabel(tick?.id ?? tickAt(at), text); if (!tick) onClose(); }} />
      {tick && <>
        <Item testID="line-tick-before" label="前面加一个时间" onPress={act(() => store.insertTickRelative(tick.id, 'before'))} />
        <Item testID="line-tick-after" label="后面加一个时间" onPress={act(() => store.insertTickRelative(tick.id, 'after'))} />
        <Item testID="line-tick-left" label="往前挪" disabled={at === 0} onPress={act(() => store.reorderTick(tick.id, at - 1))} />
        <Item testID="line-tick-right" label="往后挪" disabled={at === last} onPress={act(() => store.reorderTick(tick.id, at + 1))} />
        <Item testID="line-tick-delete" label="删掉这一列" onPress={act(() => store.deleteTick(tick.id))} />
      </>}
    </>
  );
}

// ---------- 写一格 ----------
function CellCard({ spot, name, face, left, laneId, store, row, colW, color, onColor, tickAt, cards, clues, image, groupName, lanes, clip, onCopy, onSource, onSay, onPick, onClose }: Pick<TimelineProps, 'store' | 'clues' | 'image' | 'groupName' | 'clip' | 'onCopy' | 'onSource'> & {
  spot: Spot; name: string; face: ImageSource | null; left: number; laneId: string; row: Row; colW: number;
  color: Color; onColor: (color: Color) => void; tickAt: (at: number) => string; cards: ReadonlyMap<string, Clue>;
  lanes: readonly { lane: TimelineLane; name: string; face: ImageSource | null }[];
  onSay: (text: string) => void; onPick: (pick: Choosing) => void; onClose: () => void;
}) {
  const { c, main, reduced } = useV3();
  const at = spot.at, tick = store.getTicks()[at];
  const cell = row.cells.find(k => k.at === at);
  const [tool, setTool] = useState<'pen' | 'rub'>('pen');
  const [colors, setColors] = useState(false);
  const [more, setMore] = useState<TimelineEvent | 'cell' | null>(null);
  const [hang, setHang] = useState(false);
  const [picking, setPicking] = useState(false);
  // 正在打的字：id 空着是新的一条
  const [draft, setDraft] = useState<{ id: string | null; text: string } | null>(null);
  const typing = useRef(draft);
  typing.current = draft;
  const save = useCallback(() => {
    const now = typing.current;
    if (!now) return;
    typing.current = null;
    setDraft(null);
    const text = now.text.trim();
    if (now.id && !text) store.deleteEvent(now.id);
    else if (now.id) store.updateEvent(now.id, { place: '', text });
    else if (text) store.addEvent({ laneIds: [laneId], startTickId: tickAt(at), text });
  }, [at, laneId, store, tickAt]);
  // 换到别的页、点到外面都算写完
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => latest.current(), []);
  const close = () => { save(); Keyboard.dismiss(); onClose(); };
  useAndroidBack(63, true, () => { if (more) setMore(null); else close(); return true; });

  const events = row.blocks.filter(b => b.from < at + (cell?.span ?? 1) && b.to >= at).map(b => b.event);
  const inked = cell?.inked ?? 0, [inkFirst] = useState(inked > 0), width0 = cell?.width ?? colW;
  const words = events.length > 0 || !!draft;
  const zone = Math.max(words ? inked ? 40 : 56 : 98, inked + 34);
  const k = Math.min(2, (main.width - 72) / width0, (main.height - (words ? 330 : 170)) / zone);
  const width = Math.max(380, width0 * k), inkH = zone * k;
  const geo = cell ? zoom(cell.geo, k) : null;
  const wordsH = events.length * 76 + (draft && !draft.id ? 76 : 0) + (words ? 14 : 0);
  const height = 52 + inkH + Math.min(wordsH, 210) + 8;
  const boxW = main.width - 24;
  const x = Math.max(6, Math.min(left + spot.x + spot.w / 2 - width / 2, boxW - width - 18));
  const y = draft ? 6 : Math.max(6, Math.min(spot.y + spot.h / 2 - height / 2, main.height - height - 84));

  const grow = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { grow.value = withTiming(1, { duration: reduced ? 1 : 220, easing: Easing.out(Easing.cubic) }); }, [grow, reduced]);
  const [from] = useState({ dx: left + spot.x + spot.w / 2 - (x + width / 2), dy: spot.y + spot.h / 2 - (y + height / 2), s: spot.w / width });
  const rise = useAnimatedStyle(() => ({
    opacity: Math.min(1, grow.value * 3),
    transform: [{ translateX: from.dx * (1 - grow.value) }, { translateY: from.dy * (1 - grow.value) }, { scale: from.s + (1 - from.s) * grow.value }],
  }), [from]);

  const stroke = (points: BoardStrokePoint[]) => {
    const local = points.map(q => ({ x: q.x / k, y: q.y / k }));
    store.addCellStroke(laneId, tickAt(at), { color: TIMELINE_INK_COLORS[color], width: PEN_WIDTH, highlighter: false, ...(cell ? toCell(cell.geo, local) : { points: local }) });
  };
  const rub = (px: number, py: number) => {
    if (!tick || !cell) return;
    const now = store.getCellStrokes(laneId, tick.id), kept = erase(cell.geo, now, px / k, py / k, 16 / k);
    if (kept !== now) store.setCellStrokes(laneId, tick.id, kept);
  };
  const type = () => { save(); setMore(null); setDraft({ id: null, text: '' }); };
  const ev = more && more !== 'cell' ? more : null;
  const source = (e: TimelineEvent) => (e.kind === 'card' ? !!e.cardId && cards.has(e.cardId) : (e.sourcePage ?? 0) > 0);
  const input = (
    <Field testID="line-text" autoFocus multiline value={draft?.text ?? ''} placeholder="谁，在哪，做什么" accessibilityLabel={`写${name}这一格`} placeholderTextColor="rgba(23,32,28,.5)"
      onChangeText={text => setDraft(d => (d ? { ...d, text } : d))} style={styles.input} />
  );
  const inkZone = (
    <View style={{ height: inkH }}>
      {geo && <TimelineStaticStrokes width={width} height={inkH} geo={geo} strokes={cell!.strokes.map(s => ({ ...s, color: inkOn(s.color, true) }))} />}
      <Ink mouse color={inkOn(TIMELINE_INK_COLORS[color], true)} width={PEN_WIDTH * k} rubber={tool === 'rub'} onStroke={stroke} onRub={rub}>
        {Platform.OS !== 'web' && <Pressable accessibilityLabel="打字" onPress={type} style={StyleSheet.absoluteFill} />}
      </Ink>
    </View>
  );
  const menuBox: ViewStyle = { left: Math.max(6, Math.min(x + width - 264, boxW - 270)), top: Math.max(6, Math.min(y + 40, main.height - 380)), width: 264 };

  return (
    <>
      <Pressable testID="line-card-out" accessibilityLabel="写好了" onPress={close} style={[StyleSheet.absoluteFill, { zIndex: 5 }]} />
      <Animated.View testID="line-card" style={[styles.card, { left: x, top: y, width }, rise]}>
        <View style={styles.cardHead}>
          <Face source={face} name={name} size={30} />
          <T bold size={15} lines={1} style={{ color: INK, flexShrink: 1 }}>{[name, tick?.label].filter(Boolean).join('，')}</T>
        </View>
        {/* 没手写过的格子，字紧跟在名字下面 */}
        {inkFirst && inkZone}
        {words && (
          <ScrollView style={{ maxHeight: 210, marginBottom: inkFirst ? 14 : 0 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {events.map(e => draft?.id === e.id ? <View key={e.id}>{input}</View> : (
              <View key={e.id} style={styles.line}>
                <Tap testID={`line-event-${e.id}`} accessibilityLabel={e.kind === 'card' ? '这张线索' : `改「${eventText(e)}」`} style={{ flex: 1, minHeight: 56, justifyContent: 'center' }}
                  onPress={() => { if (e.kind === 'card') { if (source(e)) onSource(e); } else { save(); setDraft({ id: e.id, text: eventText(e) }); } }}>
                  {e.kind === 'card' ? <CardLine clue={cards.get(e.cardId ?? '')} height={66} font={20} color={INK} image={image} groupName={groupName} />
                    : <T song size={24} style={{ color: INK, lineHeight: 34 }}>{eventText(e)}</T>}
                </Tap>
                <Tap testID={`line-event-more-${e.id}`} accessibilityLabel="这一条还能做什么" onPress={() => { save(); setHang(false); setMore(e); }} style={styles.dots}><Icon name="more" color={INK} /></Tap>
              </View>
            ))}
            {draft && !draft.id && input}
          </ScrollView>
        )}
        {!inkFirst && inkZone}
      </Animated.View>
      <Animated.View testID="line-tools" style={[styles.bar, { left: x, top: y + height + 14, backgroundColor: c.sf }, rise]}>
        <IconButton testID="line-pen" icon="pen" label={colors ? '收起颜色' : tool === 'pen' ? '换笔的颜色' : '笔'} on={tool === 'pen'} onPress={() => { save(); if (tool === 'pen') setColors(!colors); setTool('pen'); }} />
        {colors && tool === 'pen' && COLORS.map(([key, label]) => (
          <Tap key={key} testID={`line-color-${key}`} accessibilityRole="radio" accessibilityState={{ checked: key === color }} accessibilityLabel={`${label}色`} onPress={() => { onColor(key); setColors(false); }} style={styles.dot}>
            <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: TIMELINE_INK_COLORS[key], boxShadow: key === color ? `0 0 0 3px ${c.sf}, 0 0 0 5px ${c.fg}` : undefined }} />
          </Tap>
        ))}
        <IconButton testID="line-rub" icon="rub" label="橡皮" on={tool === 'rub'} onPress={() => { save(); setColors(false); setTool('rub'); }} />
        <IconButton testID="line-card-undo" icon="undo" label="撤销" disabled={!store.canUndo} onPress={() => { save(); store.undo(); }} />
        <IconButton testID="line-hang" icon="stack" label="挂一张线索" disabled={!clues.length} onPress={() => { save(); Keyboard.dismiss(); setPicking(true); }} />
        <IconButton testID="line-type" icon="type" label="打字" on={!!draft} onPress={type} />
        <IconButton testID="line-wipe" icon="trash" label="清掉这格" disabled={!cell || (!cell.strokes.length && !events.length)}
          onPress={() => {
            typing.current = null; setDraft(null);
            // 从前面拉过来的一条，两头都不在这格，清格子不动它
            if (store.clearCell(laneId, tick!.id)) onSay('清掉了，点撤销能找回来');
          }} />
        <IconButton testID="line-cell-more" icon="more" label="这一格还能做什么" onPress={() => { save(); setMore('cell'); }} />
      </Animated.View>

      {more && (
        <Pop testID="line-menu-cell" style={{ ...menuBox, zIndex: 10 }} onClose={() => setMore(null)}>
          {more === 'cell' && <>
            <Item testID="line-paste" label="贴进来" disabled={!clip} onPress={() => { store.pasteClipboardItem({ ...clip!, id: '', createdAt: 0 }, laneId, tickAt(at)); setMore(null); }} />
            <Item testID="line-wider" label="和后一格连起来" disabled={!tick || at + (cell?.span ?? 1) >= store.getTicks().length} onPress={() => { store.extendCellSpan(laneId, tick!.id); onClose(); }} />
            {(cell?.span ?? 1) > 1 && <Item testID="line-narrower" label="分开一格" onPress={() => { store.shrinkCellSpan(laneId, tick!.id); onClose(); }} />}
          </>}
          {ev && !hang && <>
            <Item testID="line-event-end" label="拉长" onPress={() => onPick({ kind: 'end', event: ev, laneId })} />
            <Item testID="line-event-move" label="挪到别处" onPress={() => onPick({ kind: 'move', event: ev, laneId })} />
            <Item testID="line-event-hang" label="别人也在" disabled={lanes.length < 2} onPress={() => setHang(true)} />
            <Item testID="line-event-copy" label="复制" onPress={() => {
              onCopy({ kind: ev.kind === 'card' ? 'card' : 'text', text: eventText(ev), label: ev.sourceLabel ?? '时间线', cardId: ev.cardId, page: ev.sourcePage, roleId: ev.sourceRoleId });
              setMore(null);
            }} />
            {source(ev) && <Item testID="line-event-source" label="看出处" onPress={() => { onSource(ev); setMore(null); }} />}
            <Item testID="line-event-delete" label="删掉" onPress={() => { store.deleteEvent(ev.id); setMore(null); }} />
          </>}
          {ev && hang && lanes.map(l => {
            const on = !!store.getEvents().find(e => e.id === ev.id)?.laneIds.includes(l.lane.id);
            return (
              <Tap key={l.lane.id} testID={`line-with-${l.lane.id}`} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={l.name} disabled={l.lane.id === laneId}
                onPress={() => { store.toggleEventLane(ev.id, l.lane.id); }} style={styles.item}>
                <Face source={l.face} name={l.name} size={38} /><T size={18} bold={on} style={{ flex: 1 }}>{l.name}</T>
                {on && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: MARK }} />}
              </Tap>
            );
          })}
        </Pop>
      )}
      <CluePanel visible={picking} title="挂一张线索" prefix="line-clue" clues={clues} image={image} groupName={groupName} onClose={() => setPicking(false)}
        onPick={clue => { store.addEvent({ kind: 'card', cardId: clue.id, laneIds: [laneId], startTickId: tickAt(at), sourceLabel: groupName(clue.group) }); setPicking(false); }} />
    </>
  );
}

export function CluePanel({ visible, title, prefix, clues, image, groupName, onClose, onPick }: { visible: boolean; title: string; /** testID 的开头 */ prefix: string; clues: readonly Clue[]; image: ClueImage; groupName: (key: string) => string; onClose: () => void; onPick: (clue: Clue) => void }) {
  const groups = [...new Set(clues.map(x => x.group))];
  return (
    <Panel visible={visible} title={title} testID={`${prefix}s`} onClose={onClose}>
      {groups.map(group => (
        <View key={group} style={{ marginBottom: 26 }}>
          <T song bold size={19} style={{ marginBottom: 12 }}>{groupName(group)}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {clues.filter(x => x.group === group).map(clue => {
              const width = Math.min(200, 130 * ratioOf(clue));
              return (
                <Tap key={clue.id} testID={`${prefix}-${clue.id}`} accessibilityLabel={`${groupName(group)}，第 ${clue.order} 张`} onPress={() => onPick(clue)} style={{ width, height: 130 }}>
                  <ClueFace clue={clue} side={sideOf(clue, clue.showBack)} size="thumb" width={width} image={image} label={groupName(group)} radius={8} />
                </Tap>
              );
            })}
          </View>
        </View>
      ))}
    </Panel>
  );
}

const styles = StyleSheet.create({
  tip: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 70 },
  head: { position: 'absolute', top: 0, height: HEAD, justifyContent: 'center', alignItems: 'flex-start', paddingHorizontal: 7 },
  name: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, paddingRight: 8 },
  nameTall: { flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start', gap: 8 },
  cell: { position: 'absolute', top: 0, borderTopWidth: 1, borderLeftWidth: 1 },
  paper: { position: 'absolute', left: 4, right: 4, top: 4, borderRadius: 9 },
  block: { position: 'absolute', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  crop: { position: 'absolute', borderWidth: 3, borderColor: MARK, borderRadius: 10 },
  everyone: { alignSelf: 'flex-start', minHeight: 60, justifyContent: 'center', marginTop: 14 },
  bar: { position: 'absolute', zIndex: 6, flexDirection: 'row', alignItems: 'center', gap: 2, padding: 6, borderRadius: 18, boxShadow: '0 20px 50px rgba(0,0,0,.45)' },
  pickBar: { alignSelf: 'center', bottom: 22 },
  pop: { position: 'absolute', zIndex: 9, paddingVertical: 8, borderRadius: 20, boxShadow: '0 20px 50px rgba(0,0,0,.45)' },
  item: { minHeight: 56, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', gap: 14 },
  entry: { marginHorizontal: 14, marginVertical: 8, borderRadius: 14, minHeight: 50, flexDirection: 'row' },
  card: { position: 'absolute', zIndex: 6, borderRadius: 12, backgroundColor: YELLOW, boxShadow: `0 0 0 3px ${MARK}, 0 26px 60px rgba(0,0,0,.5)` },
  cardHead: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 22, paddingTop: 8 },
  line: { flexDirection: 'row', alignItems: 'center', paddingLeft: 22, paddingRight: 8, minHeight: 76 },
  dots: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 44, height: 46, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 0, minHeight: 76, marginHorizontal: 6, paddingTop: 12, fontFamily: SONG, fontWeight: '600', fontSize: 24, lineHeight: 34, color: INK, textAlignVertical: 'top' },
});
