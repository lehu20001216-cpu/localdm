import { Image, type ImageSource } from 'expo-image';
import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { BoardTextResizeHandles, type TextBoxFrame } from '../components/BoardTextResizeHandles';
import { BOARD_MIN_TEXT_WIDTH } from '../components/boardConstants';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { cardFaceAspectRatio, cardFrontAspectRatio, type CardViewState, type ClueCard } from '../data/models';
import { isCardFaceVisible } from '../data/pageImages';
import type { BoardRect } from '../data/personalBoardStore';
import type { SharedBoardElement } from '../data/sharedBoardStore';
import { COVER } from './ClueFace';
import { Dialog, T, Tap, TextTap } from './kit';
import { HEI, INK, MARK, PAPER, useV3 } from './theme';

/** 自己写的是黄纸，别人写的是淡绿纸 */
export const NOTE_MINE = '#e9e2b4', NOTE_THEIRS = '#cfdccf';

/** 板上的一件东西：便签、线索卡，或者从本子里截下来的一块。 */
export interface BoardItem extends SharedBoardElement {
  /** 从对话里摘来的那句，排在自己写的字上面 */
  quote?: string | null;
}

export interface BoardCardDisplay {
  card: ClueCard | null;
  view: CardViewState | null;
  frontUri: string | null;
  frontHeaders?: Record<string, string>;
  backUri: string | null;
  backHeaders?: Record<string, string>;
}

/** 这张卡现在给看哪一面。收回了、没翻开的都不给图。 */
export function cardFace(display: BoardCardDisplay | null) {
  const card = display?.card ?? null, turned = Boolean(display?.view?.showBack);
  const visible = Boolean(card && isCardFaceVisible(card, turned));
  const back = Boolean(visible && card?.hasBack && turned);
  const uri = visible ? (back ? display?.backUri : display?.frontUri) ?? null : null;
  const headers = visible ? (back ? display?.backHeaders : display?.frontHeaders) : undefined;
  return { recalled: !card, visible, back, uri, headers, ratio: card && cardFrontAspectRatio(card) ? cardFaceAspectRatio(card, back) : null };
}

/** 各歪一点，每件东西歪多少是固定的。 */
export function tiltOf(item: Pick<BoardItem, 'id' | 'kind'>): number {
  let sum = 0;
  for (const ch of item.id) sum += ch.charCodeAt(0);
  return ((sum % 5) - 2) * (item.kind === 'card' ? 1.2 : 0.8);
}

export const canJump = (item: BoardItem) => (item.sourcePage ?? 0) > 0;

interface ItemProps {
  item: BoardItem;
  mine: boolean;
  /** 别人写的才有名字 */
  author: string | null;
  display: BoardCardDisplay | null;
  /** 画布现在的缩放，拖动时要换算 */
  k: number;
  ringed: boolean;
  selected: boolean;
  editing: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onEndEdit: () => void;
  onTap: (item: BoardItem) => void;
  onMenu: (item: BoardItem) => void;
  onMove: (id: string, x: number, y: number) => void;
  onResize: (id: string, frame: BoardRect, autoWidth: boolean) => void;
  onSource: (item: BoardItem) => void;
}

export const BoardItemView = React.memo(function BoardItemView(p: ItemProps) {
  const { item, mine, k, editing } = p;
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [sizing, setSizing] = useState<TextBoxFrame | null>(null);
  const live = useRef(p);
  live.current = p;
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, g) => !live.current.editing && Math.hypot(g.dx, g.dy) > 6,
    onPanResponderMove: (_, g) => setDrag({ x: g.dx / live.current.k, y: g.dy / live.current.k }),
    onPanResponderRelease: (_, g) => {
      const { item: at, k: zoom, onMove } = live.current;
      setDrag(null);
      onMove(at.id, Math.round(at.x + g.dx / zoom), Math.round(at.y + g.dy / zoom));
    },
    onPanResponderTerminate: () => setDrag(null),
  }), []);

  const text = item.kind === 'text', card = item.kind === 'card';
  const face = card ? cardFace(p.display) : null;
  const frame = sizing ?? { x: item.x + (drag?.x ?? 0), y: item.y + (drag?.y ?? 0), width: item.width, height: item.height };
  const auto = text && item.autoWidth && !sizing;
  const handles = text && p.selected && !!(item.text || p.draft);
  const name = p.display?.card?.displayName || item.sourceLabel || '线索卡';
  const source = text || item.kind === 'sticker' ? item.sourceLabel : null;
  const label = card ? (face!.recalled ? '一张收回的线索卡' : name) : text ? `便签，${item.text || '还没写'}` : `截下来的一块，${item.sourceLabel ?? ''}`;

  return (
    <View testID={`shared-board-element-${item.id}`} {...pan.panHandlers} style={[styles.item, {
      left: frame.x, top: frame.y, minHeight: frame.height,
      width: auto ? undefined : frame.width, minWidth: text ? BOARD_MIN_TEXT_WIDTH : undefined, maxWidth: auto ? 640 : undefined,
      transform: [{ rotate: `${p.selected ? 0 : tiltOf(item)}deg` }],
      backgroundColor: text ? (mine ? NOTE_MINE : NOTE_THEIRS) : card ? COVER : PAPER,
      boxShadow: p.ringed || drag || (p.selected && !text) ? `0 0 0 3px ${MARK}, 0 14px 30px rgba(0,0,0,.42)` : '0 6px 16px rgba(0,0,0,.35)',
      zIndex: drag || p.selected ? 2 : undefined,
    }]}>
      <Pressable testID={`shared-board-element-trigger-${item.id}`} accessibilityRole="button" accessibilityLabel={p.author ? `${label}，${p.author}放的` : label}
        accessibilityHint="按住看更多" delayLongPress={500} onPress={() => p.onTap(item)} onLongPress={() => p.onMenu(item)}
        style={[{ flexGrow: 1 }, card && { minHeight: frame.height }, text && styles.note]}>
        {card ? (
          face!.uri ? <Image testID={`shared-card-live-${item.id}`} source={{ uri: face!.uri, headers: face!.headers } as ImageSource} contentFit="cover" transition={0} pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 4 }]} />
            : (
              <View testID={face!.recalled ? `shared-card-recalled-${item.id}` : face!.visible ? `shared-card-live-${item.id}` : `shared-card-unflipped-${item.id}`} style={styles.shut}>
                <T song size={17} lines={4} style={styles.shutText}>{face!.recalled ? '已收回' : name}</T>
                {!face!.recalled && !face!.visible && <T size={13} style={{ color: '#a9b8ab' }}>未翻开</T>}
              </View>
            )
        ) : text ? (
          <>
            {!!item.quote && <T song size={15} lines={3} style={{ color: '#5a6258', lineHeight: 23, marginBottom: 6 }}>{item.quote}</T>}
            {editing ? (
              <TextInput testID={`shared-board-element-input-${item.id}`} accessibilityLabel="便签上的字" value={p.draft} onChangeText={p.onDraft} onBlur={p.onEndEdit}
                multiline autoFocus placeholder="写点什么" placeholderTextColor="#7b7f68" style={[styles.words, styles.input]} />
            ) : <T size={16} style={styles.words}>{item.text || (item.quote ? '' : '还没写')}</T>}
          </>
        ) : item.imageDataUri ? <Image source={{ uri: item.imageDataUri }} contentFit="contain" transition={0} pointerEvents="none" style={styles.shot} /> : null}
        {!!item.text && item.kind === 'sticker' && <T size={15} style={[styles.words, { paddingHorizontal: 10 }]}>{item.text}</T>}
      </Pressable>
      {(!!source || (text && !!p.author)) && (
        <View style={[styles.foot, text && { paddingHorizontal: 16, marginTop: -8 }]}>
          {!!source && (canJump(item) ? (
            <Tap testID={`shared-board-source-${item.id}`} accessibilityLabel={`翻到${source}`} hitSlop={12} onPress={() => p.onSource(item)}>
              <T size={13} lines={1} style={[styles.source, { textDecorationLine: 'underline' }]}>{source}</T>
            </Tap>
          ) : <T testID={`shared-board-source-${item.id}`} size={13} lines={1} style={styles.source}>{source}</T>)}
          {!!p.author && <T testID={`shared-board-author-${item.id}`} size={13} lines={1} style={styles.source}>{p.author}</T>}
        </View>
      )}
      {handles && (
        <BoardTextResizeHandles frame={frame} scale={k} testIDPrefix={`shared-board-text-${item.id}`} onPreview={setSizing}
          onCommit={next => { setSizing(null); p.onResize(item.id, next, false); }} />
      )}
    </View>
  );
});

// ---------- 浮在板上的小东西，位置都按屏幕算 ----------

/** 长按一件东西：谁放的、能做什么。 */
export function ItemMenu({ x, y, size, title, actions, onClose }: {
  x: number; y: number; size: { width: number; height: number }; title: string | null;
  actions: readonly { key: string; label: string; onPress: () => void }[]; onClose: () => void;
}) {
  const { c } = useV3();
  return (
    <WebDialogContainer visible accessibilityLabel="这件东西" onClose={onClose} testID="shared-board-attribution-menu" style={[styles.pop, {
      backgroundColor: c.sf,
      left: Math.max(16, Math.min(size.width > 0 ? size.width - 220 : Infinity, x)), top: Math.max(16, Math.min(size.height > 0 ? size.height - 120 : Infinity, y)),
    }]}>
      {!!title && <T testID="shared-board-attribution-author" size={14} dim={3} style={{ paddingHorizontal: 10, paddingTop: 6 }}>{title}</T>}
      <View style={{ flexDirection: 'row' }}>
        {actions.map(a => <TextTap key={a.key} testID={`shared-board-menu-${a.key}`} label={a.label} bold={a.key !== 'delete'} onPress={() => { a.onPress(); onClose(); }} />)}
      </View>
    </WebDialogContainer>
  );
}

export function PasteBubble({ x, y, onPress }: { x: number; y: number; onPress: () => void }) {
  const { c } = useV3();
  return (
    <View testID="shared-board-paste-menu" style={[styles.pop, { left: x, top: y, backgroundColor: c.sf }]}>
      <TextTap testID="shared-board-paste-here" label="贴到这里" bold onPress={onPress} />
    </View>
  );
}

/** 圈住的一片：拖着一起挪，或者复制走。 */
export function LassoBox({ rect, count, drawn, onDrag, onMove, onCopy, onClear }: {
  rect: { left: number; top: number; width: number; height: number }; count: { items: number; strokes: number };
  /** 已经画了圈，就不再画方框 */ drawn?: boolean;
  onDrag?: (dx: number, dy: number) => void; onMove: (dx: number, dy: number) => void; onCopy: () => void; onClear: () => void;
}) {
  const { c } = useV3();
  const [at, setAt] = useState({ dx: 0, dy: 0 });
  const live = useRef({ onDrag, onMove });
  live.current = { onDrag, onMove };
  const pan = useMemo(() => {
    const to = (dx: number, dy: number) => { setAt({ dx, dy }); live.current.onDrag?.(dx, dy); };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderMove: (_, g) => to(g.dx, g.dy),
      onPanResponderRelease: (_, g) => { to(0, 0); if (Math.hypot(g.dx, g.dy) >= 4) live.current.onMove(g.dx, g.dy); },
      onPanResponderTerminate: () => to(0, 0),
    });
  }, []);
  return (
    <View testID="shared-board-lasso-box" {...pan.panHandlers} style={[styles.lasso, !drawn && { borderWidth: 1.5 }, { ...rect, left: rect.left + at.dx, top: rect.top + at.dy }]}>
      <View style={[styles.pop, styles.lassoBar, { backgroundColor: c.sf }, rect.top < 130 ? { top: '100%', marginTop: 8 } : { bottom: '100%', marginBottom: 8 }]}>
        <T size={15} dim={2} style={{ paddingHorizontal: 10 }}>{[count.items && `${count.items} 件`, count.strokes && `${count.strokes} 笔`].filter(Boolean).join('，') || '圈里没有东西'}</T>
        {count.items + count.strokes > 0 && <TextTap testID="shared-board-lasso-copy" label="复制" bold onPress={onCopy} />}
        <TextTap testID="shared-board-lasso-clear" label="算了" onPress={onClear} />
      </View>
    </View>
  );
}

/** iPad 上的便签是原生画的，改字要另开一张大的。 */
export function NoteEditor({ item, onSave, onCancel }: { item: BoardItem; onSave: (text: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(item.text ?? '');
  return (
    <Dialog visible title="改便签" width={520} testID="shared-board-native-text-editor" onClose={onCancel}>
      <View style={[styles.sheet, { backgroundColor: NOTE_MINE }]}>
        {!!item.quote && <T song size={16} lines={4} style={{ color: '#5a6258', lineHeight: 25, marginBottom: 10 }}>{item.quote}</T>}
        <TextInput testID="shared-board-native-text-input" accessibilityLabel="便签上的字" value={draft} onChangeText={setDraft} multiline autoFocus
          placeholder="写点什么" placeholderTextColor="#7b7f68" style={[styles.words, styles.input, { fontSize: 21, lineHeight: 32, minHeight: 130, maxHeight: 260 }]} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <TextTap testID="shared-board-native-text-cancel" label="算了" onPress={onCancel} />
        <TextTap testID="shared-board-native-text-save" label="写好了" bold onPress={() => onSave(draft.trim())} />
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  item: { position: 'absolute', borderRadius: 4 },
  note: { paddingHorizontal: 16, paddingVertical: 14 },
  words: { fontFamily: HEI, fontWeight: '500', fontSize: 16, lineHeight: 24, color: INK },
  input: { padding: 0, margin: 0, borderWidth: 0, minWidth: 120, textAlignVertical: 'top', outlineStyle: 'none' as never },
  shot: { flexGrow: 1, minHeight: 80, margin: 4 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingBottom: 9 },
  source: { color: '#56605a', flexShrink: 1 },
  shut: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: 14, gap: 8 },
  shutText: { color: '#dfe5dc', textAlign: 'center', lineHeight: 25 },
  pop: { position: 'absolute', zIndex: 30, padding: 6, borderRadius: 16, boxShadow: '0 20px 50px rgba(0,0,0,.45)' },
  lasso: { position: 'absolute', zIndex: 25, borderColor: MARK, borderStyle: 'dashed', borderRadius: 10 },
  lassoBar: { left: 0, flexDirection: 'row', alignItems: 'center' },
  sheet: { borderRadius: 4, padding: 22 },
});
