import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import type { BoardRect, BoardStrokePoint } from '../data/personalBoardStore';
import type { SharedBoardLassoSelection, SharedBoardStroke } from '../data/sharedBoardStore';
import { BoardItemView, LassoBox, type BoardCardDisplay, type BoardItem } from '../v3/BoardItems';
import { MARK, useV3 } from '../v3/theme';
import { attachComputedWidthsToPoints, normalizePressure, selectInPolygon, simplifyPolygon, type Vec2 } from './boardStrokeGeometry';
import { BOARD_MIN_TEXT_HEIGHT, BOARD_MIN_TEXT_WIDTH, BOARD_SIZE, clampBoardZoom } from './boardConstants';
import { BoardDotGrid } from './BoardDotGrid';
import { getCachedSkiaStrokeLayerForWeb, loadSkiaStrokeLayerForWeb, type StrokeLayerComponent } from './loadSkiaWeb';
import type { SharedBoardToolMode } from './SharedBoardCanvas';
import { StylusInkOverlay } from './StylusInkOverlay';

/** 屏幕位置 = 画布位置 * k + (x, y) */
export interface BoardView { x: number; y: number; k: number }
export interface SkiaBoardHandle {
  /** 让这一块正好露全，不放大到超过原大 */
  show: (rect: BoardRect) => void;
  center: () => Vec2;
}

export interface SkiaBoardCanvasProps {
  handle?: React.Ref<SkiaBoardHandle>;
  size: { width: number; height: number };
  currentRoleId: string | null;
  items: readonly BoardItem[];
  ownStrokes: readonly SharedBoardStroke[];
  otherStrokes: readonly SharedBoardStroke[];
  toolMode: SharedBoardToolMode;
  penColor: string;
  focusedId?: string | null;
  lassoSelection: SharedBoardLassoSelection | null;
  resolveRoleName: (roleId: string) => string;
  resolveCardDisplay: (cardId: string) => BoardCardDisplay;
  onCommitStroke: (points: BoardStrokePoint[]) => void;
  onEraseAt: (x: number, y: number) => void;
  onMoveElement: (elementId: string, toX: number, toY: number) => void;
  onResizeElement?: (elementId: string, frame: BoardRect, autoWidth: boolean) => void;
  onCreateTextBox?: (rect: BoardRect, autoWidth: boolean) => string | null | void;
  onUpdateElementText: (elementId: string, text: string) => void;
  onDeleteElement: (elementId: string) => void;
  onOpenCard?: (cardId: string) => void;
  onJumpToSource?: (element: BoardItem) => void;
  onSelectLasso: (selection: SharedBoardLassoSelection) => void;
  onMoveLasso: (dx: number, dy: number) => void;
  onCopyLasso: () => void;
  onClearLasso: () => void;
  /** 点到空白处 */
  onBlank: () => void;
  /** 长按一件东西或一笔字，at 是屏幕位置 */
  onMenu: (target: { item: BoardItem } | { stroke: SharedBoardStroke }, at: Vec2) => void;
  onBlankHold: (world: Vec2, at: Vec2) => void;
}

const PEN_WIDTH = 3.2;
/** 安卓分得清笔和手指：笔落下就写，手指只管挪。网页上没有笔，用鼠标写。 */
const STYLUS = Platform.OS === 'android';

function useSkiaStrokeLayer(): StrokeLayerComponent | null {
  const [layer, setLayer] = useState<StrokeLayerComponent | null>(() => {
    if (Platform.OS === 'web') return getCachedSkiaStrokeLayerForWeb();
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return (require('./SkiaStrokeLayer') as { SkiaStrokeLayer?: StrokeLayerComponent }).SkiaStrokeLayer ?? null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (Platform.OS !== 'web' || layer) return;
    let active = true;
    void loadSkiaStrokeLayerForWeb().then(loaded => { if (active && loaded) setLayer(() => loaded); });
    return () => { active = false; };
  }, [layer]);
  return layer;
}

/** 浏览器里鼠标按住恒报 0.5，不算压力，只信笔和带 force 的触点。 */
function pressureOf(nativeEvent: unknown): number | undefined {
  const ev = (nativeEvent ?? {}) as Record<string, unknown>;
  if (ev.pointerType === 'pen' || ev.pointerType === 1) return normalizePressure(ev.pressure ?? ev.force);
  if (typeof ev.force === 'number' && ev.force > 0 && ev.force <= 1 && ev.pointerType !== 'mouse') return normalizePressure(ev.force);
  return undefined;
}

const near = (strokes: readonly SharedBoardStroke[], p: Vec2, r: number) =>
  [...strokes].reverse().find(s => s.points.some(q => Math.hypot(q.x - p.x, q.y - p.y) <= r));

type Touch = { pageX: number; pageY: number };

/** 安卓和网页上的黑板。iPad 走原生画布，见 SharedBoardCanvas。 */
export function SkiaBoardCanvas(p: SkiaBoardCanvasProps) {
  const { items, ownStrokes, otherStrokes, toolMode, size, lassoSelection } = p;
  const { c } = useV3();
  const StrokeLayer = useSkiaStrokeLayer();
  const [view, setView] = useState<BoardView>({ x: 0, y: 0, k: 1 });
  const placed = useRef(false);
  const [ink, setInk] = useState<{ points: BoardStrokePoint[]; pressures: (number | undefined)[] }>({ points: [], pressures: [] });
  const [loop, setLoop] = useState<Vec2[]>([]);
  const [circled, setCircled] = useState<Vec2[] | null>(null);
  const [circleDrag, setCircleDrag] = useState({ dx: 0, dy: 0 });
  const [box, setBox] = useState<BoardRect | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const root = useRef<React.ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const live = useRef({ ...p, view, draft });
  live.current = { ...p, view, draft };

  const look = (next: BoardView) => { live.current.view = next; setView(next); };
  // 没写过东西时停在画布正中
  useEffect(() => {
    if (placed.current || !size.width) return;
    placed.current = true;
    look({ x: (size.width - BOARD_SIZE) / 2, y: (size.height - BOARD_SIZE) / 2, k: 1 });
  }, [size.width, size.height]);

  const toWorld = (sx: number, sy: number): Vec2 => {
    const v = live.current.view;
    return { x: Math.round((sx - v.x) / v.k), y: Math.round((sy - v.y) / v.k) };
  };
  useImperativeHandle(p.handle, () => ({
    show: rect => {
      const { width, height } = live.current.size;
      if (!width) return;
      placed.current = true;
      // 上面让开分段，下面让开工具条
      const pad = { x: 40, top: 84, bottom: 104 };
      const k = clampBoardZoom(Math.min(1, (width - pad.x * 2) / rect.width, (height - pad.top - pad.bottom) / rect.height));
      look({ k, x: width / 2 - (rect.x + rect.width / 2) * k, y: pad.top + (height - pad.top - pad.bottom) / 2 - (rect.y + rect.height / 2) * k });
    },
    center: () => toWorld(live.current.size.width / 2, live.current.size.height / 2),
  }), []);

  /** 写完一张便签：有字就存，新建了没写就收走。 */
  const finish = () => {
    const d = live.current.draft;
    if (!d) return;
    live.current.draft = null;
    setDraft(null);
    const item = live.current.items.find(x => x.id === d.id), text = d.text.trim();
    if (!item) return;
    if (text && text !== (item.text ?? '')) live.current.onUpdateElementText(d.id, text);
    else if (!text && !item.text && !item.quote && item.authorRoleId === live.current.currentRoleId) live.current.onDeleteElement(d.id);
  };
  const edit = (id: string, text: string) => {
    setSelected(id);
    live.current.draft = { id, text };
    setDraft({ id, text });
    // 键盘会盖住下半屏，便签先挪到上面来
    const item = live.current.items.find(x => x.id === id), v = live.current.view, h = live.current.size.height;
    if (Platform.OS !== 'web' && item && item.y * v.k + v.y > h * 0.4) look({ ...v, y: h * 0.2 - item.y * v.k });
  };

  useEffect(() => { if (toolMode !== 'lasso') { setLoop([]); setCircled(null); } if (toolMode !== 'text') setBox(null); }, [toolMode]);
  useEffect(() => { if (!lassoSelection) setCircled(null); }, [lassoSelection]);

  // ---------- 挪和缩放：手的工具下一根手指挪，任何工具下两根手指又挪又缩 ----------
  const pan = useMemo(() => {
    let from: { view: BoardView; touches: Touch[] } | null = null;
    const touchesOf = (e: { nativeEvent?: { touches?: unknown } }) => Array.from((e.nativeEvent?.touches as ArrayLike<Touch> | undefined) ?? [],t => ({ pageX: t.pageX, pageY: t.pageY }));
    const mid = (t: Touch[]) => ({ x: (t[0]!.pageX + t[1]!.pageX) / 2 - origin.current.x, y: (t[0]!.pageY + t[1]!.pageY) / 2 - origin.current.y });
    const gap = (t: Touch[]) => Math.max(1, Math.hypot(t[0]!.pageX - t[1]!.pageX, t[0]!.pageY - t[1]!.pageY));
    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponderCapture: e => touchesOf(e).length >= 2,
      onMoveShouldSetPanResponder: (_, g) => ['scroll', ...(STYLUS ? ['pen', 'eraser'] : [])].includes(live.current.toolMode) && Math.hypot(g.dx, g.dy) > 4,
      onPanResponderGrant: () => { from = null; root.current?.measureInWindow?.((x, y) => { origin.current = { x, y }; }); },
      onPanResponderMove: e => {
        const now = touchesOf(e);
        if (!now.length) now.push({ pageX: e.nativeEvent.pageX, pageY: e.nativeEvent.pageY });
        if (!from || from.touches.length !== now.length) { from = { view: live.current.view, touches: now }; return; }
        const { view: v, touches: was } = from;
        if (now.length < 2) return look({ ...v, x: v.x + now[0]!.pageX - was[0]!.pageX, y: v.y + now[0]!.pageY - was[0]!.pageY });
        const k = clampBoardZoom(v.k * gap(now) / gap(was)), a = mid(was), b = mid(now);
        look({ k, x: b.x - (a.x - v.x) / v.k * k, y: b.y - (a.y - v.y) / v.k * k });
      },
    });
  }, []);
  const wheel = Platform.OS === 'web' ? ({
    onWheel: (e: { ctrlKey?: boolean; metaKey?: boolean; deltaX: number; deltaY: number; clientX: number; clientY: number; currentTarget?: { getBoundingClientRect?: () => { left: number; top: number } } }) => {
      const v = live.current.view;
      if (!e.ctrlKey && !e.metaKey) return look({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
      const r = e.currentTarget?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      const k = clampBoardZoom(v.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)), sx = e.clientX - r.left, sy = e.clientY - r.top;
      look({ k, x: sx - (sx - v.x) / v.k * k, y: sy - (sy - v.y) / v.k * k });
    },
  } as object) : null;

  // ---------- 写、擦、圈、放便签 ----------
  const nib = useMemo(() => {
    let start = 0, points: BoardStrokePoint[] = [], pressures: (number | undefined)[] = [];
    const clear = () => { points = []; pressures = []; setInk({ points, pressures }); };
    return {
      clear,
      add: (x: number, y: number, pressure?: number) => {
        const q = toWorld(x, y);
        if (live.current.toolMode === 'eraser') return live.current.onEraseAt(q.x, q.y);
        if (!points.length) start = Date.now();
        points = [...points, { ...q, timeOffset: Math.max(0, (Date.now() - start) / 1000) }];
        pressures = [...pressures, pressure];
        setInk({ points, pressures });
      },
      lift: (straight = false) => {
        const line = straight && points.length > 1 ? [points[0]!, points.at(-1)!] : points, weight = straight ? [] : pressures;
        clear();
        if (line.length) live.current.onCommitStroke(attachComputedWidthsToPoints(line, PEN_WIDTH, { pressures: weight }));
      },
    };
  }, []);
  const draw = useMemo(() => {
    let ring: Vec2[] = [], at: Vec2 | null = null, area: BoardRect | null = null;
    const reset = () => { nib.clear(); ring = []; at = null; area = null; setLoop([]); setBox(null); };
    const touch = (e: { nativeEvent: { locationX: number; locationY: number } }) => {
      const { locationX, locationY } = e.nativeEvent, q = toWorld(locationX, locationY), tool = live.current.toolMode;
      if (tool === 'pen' || tool === 'eraser') nib.add(locationX, locationY, pressureOf(e.nativeEvent));
      else if (tool === 'lasso') { const last = ring.at(-1); if (!last || Math.hypot(q.x - last.x, q.y - last.y) >= 4) { ring = [...ring, q]; setLoop(ring); } }
      else if (tool === 'text') {
        at ??= q;
        area = { x: Math.min(at.x, q.x), y: Math.min(at.y, q.y), width: Math.abs(q.x - at.x), height: Math.abs(q.y - at.y) };
        setBox(area);
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: e => { reset(); live.current.onBlank(); touch(e); },
      onPanResponderMove: touch,
      onPanResponderRelease: () => {
        const tool = live.current.toolMode, done = { ring, at, area };
        nib.lift();
        reset();
        if (tool === 'lasso' && done.ring.length >= 3) {
          const ringed = simplifyPolygon(done.ring, 4), l = live.current;
          const sel = selectInPolygon(l.items, [...l.otherStrokes, ...l.ownStrokes], ringed);
          if (sel.rect.width < 16 || sel.rect.height < 16) return;
          setCircled(ringed);
          l.onSelectLasso(sel);
        } else if (tool === 'text' && done.at) {
          finish();
          const r = done.area, big = r && r.width >= 18 && r.height >= 18;
          const id = live.current.onCreateTextBox?.(big ? { ...r, width: Math.max(BOARD_MIN_TEXT_WIDTH, r.width), height: Math.max(BOARD_MIN_TEXT_HEIGHT, r.height) }
            : { ...done.at, width: 200, height: 52 }, !big);
          if (typeof id === 'string') edit(id, '');
        }
      },
      onPanResponderTerminate: reset,
    });
    // 都经 live 读最新的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nib]);

  const blank = () => { finish(); setSelected(null); if (live.current.lassoSelection) live.current.onClearLasso(); live.current.onBlank(); };
  // 传给每件东西的回调固定不变，挪画布时不用全部重画
  const on = useRef({
    draft: (text: string) => { const d = live.current.draft; if (d) { live.current.draft = { ...d, text }; setDraft({ ...d, text }); } },
    end: finish,
    tap: (item: BoardItem) => {
      if (live.current.draft?.id === item.id) return;
      finish();
      if (item.kind === 'text') return edit(item.id, item.text ?? '');
      setSelected(item.id);
      if (item.kind === 'card' && item.cardId && live.current.resolveCardDisplay(item.cardId).card) live.current.onOpenCard?.(item.cardId);
    },
    menu: (item: BoardItem) => { finish(); const v = live.current.view; live.current.onMenu({ item }, { x: item.x * v.k + v.x, y: item.y * v.k + v.y - 70 }); },
    move: (id: string, x: number, y: number) => live.current.onMoveElement(id, x, y),
    resize: (id: string, frame: BoardRect, auto: boolean) => live.current.onResizeElement?.(id, frame, auto),
    source: (item: BoardItem) => live.current.onJumpToSource?.(item),
  }).current;

  const screen = (r: BoardRect) => ({ left: r.x * view.k + view.x, top: r.y * view.k + view.y, width: r.width * view.k, height: r.height * view.k });
  const overlay = toolMode !== 'scroll' && !(STYLUS && (toolMode === 'pen' || toolMode === 'eraser')) && <View testID="shared-board-draw-overlay" style={StyleSheet.absoluteFill} {...draw.panHandlers} />;
  const strokeIds = lassoSelection ? lassoSelection.strokeIds ?? lassoSelection.ownStrokeIds : [];

  const board = (
    <View ref={root} testID="shared-board-skia" style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: c.bg }]} {...pan.panHandlers} {...wheel}>
      <BoardDotGrid {...view} />
      <Pressable testID="shared-board-surface" accessible={false} onPress={blank} delayLongPress={500} style={StyleSheet.absoluteFill} onLongPress={e => {
        const at = { x: e.nativeEvent.locationX, y: e.nativeEvent.locationY }, q = toWorld(at.x, at.y), r = 18 / view.k;
        const stroke = near(ownStrokes, q, r) ?? near(otherStrokes, q, r);
        if (stroke) p.onMenu({ stroke }, at); else p.onBlankHold(q, at);
      }} />
      {StrokeLayer ? <StrokeLayer testID="shared-board-others-strokes" {...size} view={view} strokes={otherStrokes} opacity={0.92} /> : null}
      {/* 放便签时垫在下面，点到已有的便签还是改那一张 */}
      {toolMode === 'text' && overlay}
      <View pointerEvents="box-none" style={[styles.world, { transform: [
        { translateX: view.x + (view.k - 1) * BOARD_SIZE / 2 }, { translateY: view.y + (view.k - 1) * BOARD_SIZE / 2 }, { scale: view.k },
      ] }]}>
        {items.map(item => {
          const mine = !!p.currentRoleId && item.authorRoleId === p.currentRoleId, editing = draft?.id === item.id;
          return (
            <BoardItemView key={item.id} item={item} mine={mine} author={mine ? null : p.resolveRoleName(item.authorRoleId)} display={item.kind === 'card' && item.cardId ? p.resolveCardDisplay(item.cardId) : null}
              k={view.k} ringed={!!lassoSelection?.elementIds.includes(item.id) || p.focusedId === item.id} selected={selected === item.id} editing={editing} draft={editing ? draft.text : ''}
              onDraft={on.draft} onEndEdit={on.end} onTap={on.tap} onMenu={on.menu} onMove={on.move} onResize={on.resize} onSource={on.source} />
          );
        })}
      </View>
      {StrokeLayer ? (
        <StrokeLayer testID="shared-board-own-strokes" {...size} view={view} strokes={ownStrokes} livePoints={ink.points} livePressures={ink.pressures} liveColor={p.penColor} liveWidth={PEN_WIDTH}
          lassoDraftPolygon={loop.length >= 2 ? loop : undefined} lassoCommittedPolygon={lassoSelection && circled ? circled : undefined}
          lassoDragOffset={{ dx: circleDrag.dx / view.k, dy: circleDrag.dy / view.k }} lassoStrokeColor={MARK} lassoFillColor="rgba(230,211,90,.12)" />
      ) : null}
      {toolMode !== 'text' && overlay}
      {box && (box.width > 4 || box.height > 4) && <View testID="shared-board-text-draft" pointerEvents="none" style={[styles.box, screen(box)]} />}
      {lassoSelection && (
        <LassoBox rect={screen(lassoSelection.rect)} drawn={!!circled} count={{ items: lassoSelection.elementIds.length, strokes: strokeIds.length }}
          onDrag={(dx, dy) => setCircleDrag({ dx, dy })} onCopy={p.onCopyLasso} onClear={() => { setCircled(null); p.onClearLasso(); }}
          onMove={(dx, dy) => { const x = Math.round(dx / view.k), y = Math.round(dy / view.k); setCircled(old => old && old.map(q => ({ x: q.x + x, y: q.y + y }))); p.onMoveLasso(x, y); }} />
      )}
      <Bars view={view} size={size} items={items} strokes={[ownStrokes, otherStrokes]} />
    </View>
  );
  const write = (x: number, y: number) => { if (toolMode !== 'lasso' && toolMode !== 'text') nib.add(x, y); };
  return STYLUS ? <StylusInkOverlay onStrokeStart={write} onStrokeMove={write} onStrokeEnd={nib.lift} onStrokeCancel={nib.clear}>{board}</StylusInkOverlay> : board;
}

/** 全部东西占的那一块。 */
export function contentRect(items: readonly BoardRect[], strokes: readonly { points: readonly Vec2[] }[]): BoardRect | null {
  let a = Infinity, b = Infinity, x = -Infinity, y = -Infinity;
  const add = (l: number, t: number, r: number, d: number) => { a = Math.min(a, l); b = Math.min(b, t); x = Math.max(x, r); y = Math.max(y, d); };
  for (const r of items) add(r.x, r.y, r.x + r.width, r.y + r.height);
  for (const s of strokes) for (const q of s.points) add(q.x, q.y, q.x, q.y);
  return a === Infinity ? null : { x: a, y: b, width: Math.max(1, x - a), height: Math.max(1, y - b) };
}

/** 右边和底下两根细条，告诉你看到了哪里。全在眼前时不画。 */
function Bars({ view, size, items, strokes }: { view: BoardView; size: { width: number; height: number }; items: readonly BoardItem[]; strokes: readonly (readonly SharedBoardStroke[])[] }) {
  const { c } = useV3();
  const [own, others] = strokes;
  const all = useMemo(() => contentRect(items, [...own!, ...others!]), [items, own, others]);
  if (!all || !size.width) return null;
  const bar = (from: number, length: number, start: number, span: number) => {
    const min = Math.min(from, start), whole = Math.max(from + length, start + span) - min;
    if (whole <= length + 1) return null;
    const track = (length === seen.width ? size.width : size.height) - 24, thumb = Math.max(36, track * length / whole);
    return { at: 12 + (track - thumb) * (from - min) / (whole - length), thumb };
  };
  const seen = { x: -view.x / view.k, y: -view.y / view.k, width: size.width / view.k, height: size.height / view.k };
  const h = bar(seen.x, seen.width, all.x, all.width), v = bar(seen.y, seen.height, all.y, all.height);
  return (
    <>
      {h && <View testID="board-bar-h" pointerEvents="none" style={[styles.bar, { left: h.at, width: h.thumb, bottom: 6, height: 4, backgroundColor: c.ln2 }]} />}
      {v && <View testID="board-bar-v" pointerEvents="none" style={[styles.bar, { top: v.at, height: v.thumb, right: 6, width: 4, backgroundColor: c.ln2 }]} />}
    </>
  );
}

const styles = StyleSheet.create({
  world: { position: 'absolute', left: 0, top: 0, width: BOARD_SIZE, height: BOARD_SIZE },
  box: { position: 'absolute', borderWidth: 1.5, borderStyle: 'dashed', borderColor: MARK, borderRadius: 4 },
  bar: { position: 'absolute', borderRadius: 2 },
});
