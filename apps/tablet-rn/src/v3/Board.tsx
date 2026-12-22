import type { ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import type { Vec2 } from '../components/boardStrokeGeometry';
import { SharedBoardCanvas, type BoardHandle, type SharedBoardCanvasProps, type SharedBoardToolMode } from '../components/SharedBoardCanvas';
import { TIMELINE_INK_COLORS } from '../components/TimelineStrokeSurface';
import { WebDialogContainer } from '../components/WebDialogContainer';
import type { BoardStrokePoint } from '../data/personalBoardStore';
import type { SharedBoardLassoSelection } from '../data/sharedBoardStore';
import { Frame, type FrameProps } from '../v2/Frame';
import { canJump, type BoardItem } from './BoardItems';
import type { Clue, ClueImage } from './clueLayout';
import { Dialog, Face, Hold, Icon, IconButton, Mark, Panel, Seg, Switch, T, Tap, TextTap, type IconName } from './kit';
import { useV3 } from './theme';
import { CluePanel } from './Timeline';

export type BoardTab = 'shared' | 'mine';
export interface BoardPerson { id: string; name: string; face: ImageSource | null; writing: boolean }

type FromCanvas = Omit<SharedBoardCanvasProps, 'handle' | 'toolMode' | 'penColor' | 'lassoSelection' | 'focusedId' | 'onCommitStroke' | 'onSelectLasso' | 'onMoveLasso' | 'onCopyLasso' | 'onClearLasso' | 'onSystemUndoRedo' | 'onPencilTap'>;
export interface BoardProps extends FromCanvas {
  frame: Omit<FrameProps, 'section'>;
  tab: BoardTab;
  onTab: (tab: BoardTab) => void;
  /** 别人里正在看这块板的 */
  people: readonly BoardPerson[];
  /** 没传上去时说一句 */
  sync?: { text: string; onRetry?: () => void } | null;
  tip?: { text: string; onUndo?: () => void } | null;
  onCommitStroke: (points: BoardStrokePoint[], color: string) => void;
  onMoveLasso: (selection: SharedBoardLassoSelection, dx: number, dy: number) => void;
  onCopyLasso: (selection: SharedBoardLassoSelection) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  /** 拿着笔就算正在写 */
  onWriting: (writing: boolean) => void;
  onPasteText: (text: string, at: Vec2) => void;
  onSaveImage: (png: string | null) => void;
  clues: readonly Clue[];
  image: ClueImage;
  groupName: (key: string) => string;
  onClue: (clue: Clue, at: Vec2) => void;
  /** 角色本现在翻到第几页，「按页看」里只看这一页用 */
  page: number;
  overlay?: React.ReactNode;
}

const TOOLS: readonly (readonly [SharedBoardToolMode, IconName, string])[] = [['scroll', 'hand', '移动'], ['pen', 'pen', '笔'], ['eraser', 'rub', '橡皮'], ['text', 'type', '写便签']];
const COLORS = Object.entries(TIMELINE_INK_COLORS);
const COLOR_NAMES: Record<string, string> = { chalk: '白', yellow: '黄', red: '红', blue: '蓝', green: '绿' };

/** 黑板（t36、t37、t38）：大家的和我的换着看，用的是同一套工具。 */
export function Board(p: BoardProps) {
  const { tab, items, ownStrokes, otherStrokes, currentRoleId } = p;
  const { c, main } = useV3();
  const canvas = useRef<BoardHandle>(null);
  const [tool, setTool] = useState<SharedBoardToolMode>('scroll');
  const [color, setColor] = useState<string>(TIMELINE_INK_COLORS.chalk);
  const [lasso, setLasso] = useState<SharedBoardLassoSelection | null>(null);
  const [open, setOpen] = useState<'more' | 'clues' | 'pages' | 'clear' | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const shared = tab === 'shared', narrow = main.width < 660;
  const mine = items.filter(x => x.authorRoleId === currentRoleId).length;
  const empty = items.length + ownStrokes.length + otherStrokes.length === 0;
  const live = useRef(p);
  live.current = p;
  const at = () => canvas.current?.center() ?? { x: 0, y: 0 };

  const take = (next: SharedBoardToolMode) => { setLasso(null); setOpen(null); setTool(next); };
  useEffect(() => { live.current.onWriting(tool === 'pen'); }, [tool, tab]);
  useEffect(() => {
    if (!focused) return;
    const timer = setTimeout(() => setFocused(null), 1600);
    return () => clearTimeout(timer);
  }, [focused]);

  // 网页上的键盘：撤销、重做，直接粘贴文字
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const typing = (el: EventTarget | null) => { const x = el as HTMLElement | null; return !!x && (x.tagName === 'INPUT' || x.tagName === 'TEXTAREA' || x.isContentEditable); };
    const key = (e: KeyboardEvent) => {
      if (typing(e.target) || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      if (e.shiftKey) live.current.onRedo(); else live.current.onUndo();
    };
    const paste = (e: ClipboardEvent) => {
      const text = typing(e.target) ? '' : e.clipboardData?.getData('text/plain')?.trim();
      if (!text) return;
      e.preventDefault();
      live.current.onPasteText(text, at());
    };
    window.addEventListener('keydown', key);
    window.addEventListener('paste', paste);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('paste', paste); };
  }, []);

  const colors = tool === 'pen' && (
    <View testID="shared-pen-colors" accessibilityRole="radiogroup" accessibilityLabel="笔的颜色" style={styles.row}>
      {COLORS.map(([key, hex]) => (
        <Tap key={key} testID={`shared-pen-${key}`} accessibilityRole="radio" accessibilityState={{ checked: hex === color }} accessibilityLabel={COLOR_NAMES[key]} onPress={() => setColor(hex)} style={styles.dotTap}>
          <View style={[styles.dot, { backgroundColor: hex }, hex === color && { boxShadow: `0 0 0 3px ${c.sf}, 0 0 0 5px ${c.fg}` }]} />
        </Tap>
      ))}
    </View>
  );
  const more: readonly (readonly [string, IconName, string, () => void] | false)[] = [
    p.hasClipboardItem && ['shared-tool-paste', 'paste', '粘贴', () => { const q = at(); p.onPasteAt(q.x - 100, q.y - 60); setOpen(null); }],
    ['shared-tool-lasso', 'lasso', '圈起来挪', () => take('lasso')],
    !shared && items.length > 0 && ['board-pages-open', 'list', '按页看', () => setOpen('pages')],
    !empty && ['shared-tool-fit', 'fit', '整块看全', () => { canvas.current?.fit(); setOpen(null); }],
    // 网页上拍不了原生画面
    Platform.OS !== 'web' && !empty && ['shared-tool-image', 'pic', '存成图片', () => { setOpen(null); void canvas.current?.image().then(p.onSaveImage, () => p.onSaveImage(null)); }],
    mine + ownStrokes.length > 0 && ['shared-clear-mine-btn', 'trash', shared ? '清掉我写的' : '全部清掉', () => setOpen('clear')],
  ];

  return (
    <Frame {...p.frame} section="board" fit
      tools={<>
        <IconButton testID="shared-tool-undo" icon="undo" label="撤销" disabled={!p.canUndo} onPress={p.onUndo} />
        <IconButton testID="shared-tool-redo" icon="redo" label="重做" disabled={!p.canRedo} onPress={p.onRedo} />
      </>}
      overlay={<>
        <CluePanel visible={open === 'clues'} title="贴一张线索" prefix="shared-pick-card" clues={p.clues} image={p.image} groupName={p.groupName} onClose={() => setOpen(null)}
          onPick={clue => { p.onClue(clue, at()); take('scroll'); }} />
        <Pages visible={open === 'pages'} items={items} page={p.page} groupName={p.groupName} clues={p.clues} onSource={p.onJumpToSource} onClose={() => setOpen(null)}
          onPick={item => { setOpen(null); setFocused(item.id); canvas.current?.focus(item.id); }} />
        <Dialog visible={open === 'clear'} title={shared ? '清掉我写的' : '全部清掉'} width={520} testID="shared-clear-dialog" onClose={() => setOpen(null)}>
          <T song bold size={28}>{shared ? '清掉我写的？' : '全部清掉？'}</T>
          <T size={18} dim={2} style={{ lineHeight: 30, marginTop: 14, marginBottom: 26 }}>
            {`${[mine && `${mine} 件`, ownStrokes.length && `${ownStrokes.length} 笔`].filter(Boolean).join('、')}会拿掉，${shared ? '别人的不动' : '角色本里记的便签也算在内'}。`}
          </T>
          <Hold testID="shared-clear-confirm" label="按住清掉" onDone={() => { setOpen(null); setLasso(null); p.onClear(); }} />
        </Dialog>
        {p.overlay}
      </>}>
      <View testID={shared ? 'board-shared-container' : 'board-mine-container'} style={{ flex: 1 }}>
        <SharedBoardCanvas {...p} key={tab} handle={canvas} toolMode={tool} penColor={color} focusedId={focused} lassoSelection={lasso}
          onCommitStroke={points => p.onCommitStroke(points, color)}
          onCreateTextBox={(rect, auto) => { const id = p.onCreateTextBox?.(rect, auto); setTool('scroll'); return id; }}
          onSelectLasso={setLasso} onClearLasso={() => setLasso(null)} onCopyLasso={() => { if (lasso) p.onCopyLasso(lasso); }}
          onMoveLasso={(dx, dy) => {
            if (!lasso) return;
            p.onMoveLasso(lasso, dx, dy);
            setLasso({ ...lasso, rect: { ...lasso.rect, x: lasso.rect.x + dx, y: lasso.rect.y + dy } });
          }}
          onSystemUndoRedo={action => (action === 'undo' ? p.onUndo() : p.onRedo())} onPencilTap={() => take(tool === 'eraser' ? 'pen' : 'eraser')} />

        {empty && tool === 'scroll' && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}>
            <T testID="board-empty" song size={26} dim={3} style={{ lineHeight: 40, textAlign: 'center' }}>{shared ? '写在这里的，大家都看得到' : '写在这里的，只有你看得到'}</T>
          </View>
        )}

        <View pointerEvents="box-none" style={styles.top}>
          <View pointerEvents="box-none" style={{ gap: 6, alignItems: 'flex-start' }}>
            <View testID="board-subtab-bar" style={{ borderRadius: 14, backgroundColor: c.sf }}>
              <Seg testID="board-subtab" label="看哪块黑板" value={tab} items={[['shared', '大家的'], ['mine', '我的']]} onChange={next => { take('scroll'); p.onTab(next); }} />
            </View>
            {shared && p.sync && (
              <View testID="shared-board-sync" accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.row, styles.sync, { backgroundColor: c.sf }]}>
                <T size={15} dim={2} style={{ flexShrink: 1 }}>{p.sync.text}</T>
                {p.sync.onRetry && <TextTap testID="shared-board-retry-btn" label="再传一次" bold size={15} onPress={p.sync.onRetry} />}
              </View>
            )}
          </View>
          {shared && p.people.length > 0 && <People people={p.people} />}
        </View>

        {p.tip && (
          <View pointerEvents="box-none" style={[styles.wide, { bottom: narrow && tool === 'pen' ? 150 : 94 }]}>
            <View testID="shared-board-toast" accessibilityLiveRegion="polite" style={styles.row}>
              <Mark>{p.tip.text}</Mark>
              {p.tip.onUndo && <View style={[styles.sync, { backgroundColor: c.sf, marginLeft: 8, paddingRight: 4 }]}><TextTap testID="shared-board-toast-undo" label="撤销" bold onPress={p.tip.onUndo} /></View>}
            </View>
          </View>
        )}

        <View pointerEvents="box-none" style={[styles.wide, { bottom: 20, gap: 8 }]}>
          {narrow && colors && <View style={[styles.bar, { backgroundColor: c.sf }]}>{colors}</View>}
          <View testID="shared-board-tools" accessibilityRole="toolbar" style={[styles.bar, { backgroundColor: c.sf }]}>
            {TOOLS.map(([key, icon, label]) => (
              <React.Fragment key={key}>
                <IconButton testID={`shared-tool-${key}`} icon={icon} label={label} on={tool === key} onPress={() => take(tool === key ? 'scroll' : key)} />
                {key === 'pen' && !narrow && colors}
              </React.Fragment>
            ))}
            <IconButton testID="shared-tool-card" icon="stack" label="贴线索卡" on={open === 'clues'} onPress={() => { take('scroll'); setOpen('clues'); }} />
            <IconButton testID="shared-tool-more" icon="more" label="更多" on={open === 'more' || tool === 'lasso'} onPress={() => { setLasso(null); setOpen('more'); }} />
          </View>
        </View>

        {open === 'more' && (
          <More onClose={() => setOpen(null)}>
            {more.map(row => row && (
              <Tap key={row[0]} testID={row[0]} accessibilityLabel={row[2]} onPress={row[3]} style={styles.item}>
                <Icon name={row[1]} color={c.fg2} />
                <T size={18}>{row[2]}</T>
              </Tap>
            ))}
          </More>
        )}
      </View>
    </Frame>
  );
}

function People({ people }: { people: readonly BoardPerson[] }) {
  const writing = people.filter(x => x.writing);
  // 有人在写就只说谁在写
  const list = writing.length ? writing : people;
  const text = list.length > 2 ? `${list.length} 个人${writing.length ? '正在写' : '在看'}` : `${list.map(x => x.name).join('、')}${writing.length ? '正在写' : '在看'}`;
  return (
    <View testID="shared-board-viewers" accessible accessibilityLabel={text} style={[styles.row, { gap: 8, flexShrink: 1, minHeight: 46 }]}>
      <View style={styles.row}>
        {list.slice(0, 4).map((x, i) => <View key={x.id} testID={`shared-board-viewer-${x.id}`} style={i > 0 && { marginLeft: -9 }}><Face source={x.face} name={x.name} size={30} /></View>)}
      </View>
      <T size={15} dim={2} lines={1} style={{ flexShrink: 1 }}>{text}</T>
    </View>
  );
}

/** 从工具条上方弹出来的一列。 */
function More({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const { c, reduced } = useV3();
  const at = useSharedValue(0);
  useEffect(() => { at.value = withTiming(1, { duration: reduced ? 1 : 180, easing: Easing.out(Easing.cubic) }); }, [at, reduced]);
  const rise = useAnimatedStyle(() => ({ opacity: at.value, transform: [{ translateY: (1 - at.value) * 12 }] }));
  useAndroidBack(61, true, () => { onClose(); return true; });
  return (
    <WebDialogContainer visible onClose={onClose} accessibilityLabel="黑板更多" testID="shared-more-menu" style={[StyleSheet.absoluteFill, { zIndex: 40 }]}>
      <Pressable testID="shared-more-close" accessibilityLabel="关闭黑板更多" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View pointerEvents="box-none" style={[styles.wide, { bottom: 96 }]}>
        <Animated.View style={[styles.more, { backgroundColor: c.sf }, rise]}>{children}</Animated.View>
      </View>
    </WebDialogContainer>
  );
}

/** 按页看（只有我的黑板有）：从哪一页、哪张卡来的，排在一起。 */
function Pages({ visible, items, page, clues, groupName, onPick, onSource, onClose }: {
  visible: boolean; items: readonly BoardItem[]; page: number; clues: readonly Clue[]; groupName: (key: string) => string;
  onPick: (item: BoardItem) => void; onSource?: (item: BoardItem) => void; onClose: () => void;
}) {
  const { c } = useV3();
  const [only, setOnly] = useState(false);
  const groups = useMemo(() => {
    const map = new Map<string, { order: number; items: BoardItem[] }>();
    for (const item of items) {
      const from = item.sourcePage ?? 0;
      if (only && from !== page) continue;
      const [title, order] = from > 0 ? [`角色本第 ${from} 页`, from] : item.kind === 'card' ? ['线索', 1e6] : item.quote ? ['对话里摘的', 1e6 + 1] : ['随手写的', 1e6 + 2];
      const group = map.get(title) ?? { order, items: [] };
      group.items.push(item);
      map.set(title, group);
    }
    return [...map].sort((a, b) => a[1].order - b[1].order);
  }, [items, only, page]);
  const words = (item: BoardItem) => {
    const clue = item.kind === 'card' ? clues.find(x => x.id === item.cardId) : null;
    return clue ? `${groupName(clue.group)}，第 ${clue.order} 张` : item.text || item.quote || (item.kind === 'card' ? '收回的线索卡' : item.kind === 'sticker' ? '截下来的一块' : '还没写');
  };
  return (
    <Panel visible={visible} title="按页看" testID="board-pages" onClose={onClose}>
      {page > 0 && <Switch testID="board-pages-only" label={`只看第 ${page} 页`} on={only} onChange={setOnly} />}
      {groups.length === 0 && <T song size={20} dim={3} style={{ marginTop: 30 }}>这一页还没记东西</T>}
      {groups.map(([title, group]) => (
        <View key={title} style={{ marginTop: 18 }}>
          <T song bold size={19}>{title}</T>
          {group.items.map(item => (
            <View key={item.id} style={[styles.row, styles.entry, { borderColor: c.ln }]}>
              <Tap testID={`board-pages-item-${item.id}`} accessibilityLabel={`在板上看：${words(item)}`} onPress={() => onPick(item)} style={{ flex: 1, justifyContent: 'center', minHeight: 56, paddingVertical: 10 }}>
                <T size={17} lines={2} style={{ lineHeight: 26 }}>{words(item)}</T>
              </Tap>
              {onSource && canJump(item) && <TextTap testID={`board-pages-source-${item.id}`} label="翻到这页" onPress={() => onSource(item)} />}
            </View>
          ))}
        </View>
      ))}
    </Panel>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  top: { position: 'absolute', left: 24, right: 24, top: 10, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', columnGap: 16, rowGap: 4 },
  sync: { borderRadius: 14, paddingLeft: 14, paddingRight: 6, minHeight: 44, maxWidth: 420 },
  wide: { position: 'absolute', left: 12, right: 12, alignItems: 'center' },
  bar: { flexDirection: 'row', alignItems: 'center', padding: 8, gap: 4, borderRadius: 20, boxShadow: '0 20px 50px rgba(0,0,0,.45)' },
  dotTap: { width: 40, height: 46, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 22, height: 22, borderRadius: 11 },
  more: { width: 290, paddingVertical: 8, borderRadius: 20, boxShadow: '0 20px 50px rgba(0,0,0,.45)' },
  item: { minHeight: 56, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', gap: 16 },
  entry: { borderBottomWidth: 1, gap: 8 },
});
