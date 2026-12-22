import { Image, type ImageSource } from 'expo-image';
import React, { useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { V2TextInput, type V2TextInputProps } from '../v2/kit';
import { V2_PEN } from '../v2/theme';
import { Button, Dialog, Hold, Icon, IconButton, Panel, Seg, Switch, T, Tap, TextTap, type IconName } from './kit';
import { HEI, MARK, useV3 } from './theme';

export function Field({ style, ...rest }: V2TextInputProps) {
  const { c } = useV3();
  return <V2TextInput placeholderTextColor={c.fg3} focusRingColor={MARK} focusRingRadius={14} {...rest}
    style={[{ flex: 1, minWidth: 0, minHeight: 50, paddingHorizontal: 16, fontFamily: HEI, fontSize: 17, color: c.fg }, style]} />;
}

// ---------- 跳页 ----------
export interface JumpPage {
  /** 正文从 1 数，封面是 0 */
  num: number;
  /** 这一页上的字，给搜索用。没拆的页不要传 */
  text?: string;
  title?: string;
  sealed?: boolean;
  bookmarked?: boolean;
  annotated?: boolean;
}
export interface Chapter { title: string; startPage: number }
export interface JumpProps {
  pages: readonly JumpPage[];
  chapters: readonly Chapter[];
  /** 正在看的页 */
  current: readonly number[];
  renderThumb: (index: number, size: { width: number; height: number }) => React.ReactNode;
  ratio: number;
  onPick: (index: number) => void;
  /** 不传就没有「写过字的」「收藏的」 */
  onBookmark?: (num: number) => void;
  onNotes?: () => void;
  onExport?: () => void;
}
type Filter = 'all' | 'ink' | 'mark';
type Row = { key: string; title: string } | { key: string; items: { index: number; page: JumpPage; hit?: string }[] };

/** 搜到的那几个字，前后各带一点。 */
export function hitOf(page: JumpPage, query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!q || page.sealed) return null;
  for (const text of [page.title, page.text]) {
    const at = text?.toLowerCase().indexOf(q) ?? -1;
    if (at >= 0) return text!.slice(Math.max(0, at - 5), at + q.length + 9).replace(/\s+/g, ' ');
  }
  return null;
}

/** 跳页（t14）：按章分开的缩略图，占满导航以外的地方。 */
export function Jump({ pages, chapters, current, renderThumb, ratio, onPick, onBookmark, onNotes, onExport }: JumpProps) {
  const { c, main, tall } = useV3();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [typing, setTyping] = useState(false);
  const inner = main.width - 64, gap = 20;
  const cols = Math.max(3, Math.floor((inner + gap) / (152 + gap)));
  const width = Math.floor(Math.min(152, (inner - gap * (cols - 1)) / cols)), size = { width, height: Math.round(width / ratio) };

  const rows = useMemo<Row[]>(() => {
    const q = query.trim(), num = /^\d+$/.test(q) ? Number(q) : null;
    const items = pages.flatMap((page, index) => {
      if (filter === 'ink' ? !page.annotated : filter === 'mark' ? !page.bookmarked : false) return [];
      if (!q) return [{ index, page }];
      if (num !== null && page.num === num) return [{ index, page }];
      const hit = hitOf(page, q);
      return hit ? [{ index, page, hit }] : [];
    });
    const starts = q ? [] : [...chapters].sort((a, b) => a.startPage - b.startPage);
    const out: Row[] = [];
    let last = -1;
    for (const item of items) {
      // 封面和第一章之前的几页跟着第一章走
      let at = 0;
      while (at + 1 < starts.length && starts[at + 1]!.startPage <= item.page.num) at++;
      if (starts.length && at !== last) out.push({ key: `t${at}`, title: starts[at]!.title });
      const tail = out.at(-1);
      if (tail && 'items' in tail && tail.items.length < cols) tail.items.push(item);
      else out.push({ key: `p${item.index}`, items: [item] });
      last = at;
    }
    return out;
  }, [chapters, cols, filter, pages, query]);

  const start = useRef(-1);
  if (start.current < 0) start.current = Math.max(0, rows.findIndex(r => 'items' in r && r.items.some(x => current.includes(x.page.num))));
  const heightOf = (r: Row) => ('title' in r ? 44 : size.height + 26);
  const offset = (n: number) => rows.slice(0, n).reduce((sum, r) => sum + heightOf(r), 0);

  return (
    <View testID="jump" style={{ flex: 1, paddingHorizontal: 32, paddingTop: 8 }}>
      <View style={[styles.row, { gap: 18, marginBottom: 14, flexWrap: 'wrap' }]}>
        <View style={[styles.field, { width: tall ? 280 : 330, borderColor: typing ? MARK : c.ln2 }]}>
          <View style={{ paddingLeft: 16 }}><Icon name="find" size={20} color={c.fg2} /></View>
          <Field testID="jump-search" value={query} onChangeText={setQuery} placeholder="页码，或本子里的字" accessibilityLabel="搜页码，或本子里的字" returnKeyType="search" focusRingColor="transparent" onFocusChange={setTyping} style={{ paddingLeft: 10 }} />
          {!!query && <IconButton icon="x" label="清掉搜索" onPress={() => setQuery('')} />}
        </View>
        {onBookmark && <Seg<Filter> testID="jump-filter" label="只看" items={[['all', '全部'], ['ink', '写过字的'], ['mark', '收藏的']]} value={filter} onChange={setFilter} />}
        <View style={{ flex: 1 }} />
        {onNotes && <TextTap testID="jump-notes" label="便签" onPress={onNotes} />}
        {onExport && <TextTap testID="jump-export" label="导出" onPress={onExport} />}
      </View>
      {rows.length ? (
        <FlatList style={{ marginHorizontal: -12 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 }} data={rows} keyExtractor={r => r.key} extraData={current} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          initialScrollIndex={query || filter !== 'all' ? 0 : Math.max(0, start.current - 1)} initialNumToRender={4} windowSize={5}
          getItemLayout={(_, index) => ({ length: rows[index] ? heightOf(rows[index]) : 0, offset: offset(index), index })}
          renderItem={({ item: r }) => 'title' in r
            ? <T song bold size={22} lines={1} style={{ height: 44, lineHeight: 34 }}>{r.title}</T>
            : (
              <View style={{ flexDirection: 'row', gap, height: size.height + 26, paddingTop: 4 }}>
                {r.items.map(({ index, page, hit }) => {
                  const on = current.includes(page.num);
                  const name = page.num === 0 ? '封面' : `第 ${page.num} 页`;
                  return (
                    <View key={index} style={{ width: size.width }}>
                      <Tap testID={`jump-${page.num}`} onPress={() => onPick(index)} accessibilityState={{ selected: on }}
                        accessibilityLabel={[name, page.sealed && '还没拆', page.annotated && '写过字', hit].filter(Boolean).join('，')}
                        style={[size, styles.thumb, on && { boxShadow: `0 0 0 4px ${c.bg}, 0 0 0 7px ${MARK}` }]}>
                        {page.sealed
                          ? <View style={[styles.sealed, { borderColor: c.ln2 }]}><T song size={36} dim={3}>{page.num}</T></View>
                          : renderThumb(index, size)}
                        {page.annotated && <View style={styles.inked} />}
                      </Tap>
                      {onBookmark && !page.sealed && page.num > 0 && (
                        <Tap testID={`jump-mark-${page.num}`} accessibilityLabel={page.bookmarked ? `取消收藏第 ${page.num} 页` : `收藏第 ${page.num} 页`}
                          accessibilityState={{ selected: !!page.bookmarked }} onPress={() => onBookmark(page.num)} style={styles.mark}>
                          <Icon name={page.bookmarked ? 'bookmarkFill' : 'bookmark'} size={20} color={page.bookmarked ? '#a8352a' : 'rgba(23,32,28,.34)'} />
                        </Tap>
                      )}
                      {!!hit && <T size={13} dim={2} lines={1} style={{ marginTop: 3 }}>{hit}</T>}
                    </View>
                  );
                })}
              </View>
            )} />
      ) : (
        <View style={{ paddingTop: 60 }}>
          <T song size={24}>{query ? '拆开的页里没有这几个字' : filter === 'ink' ? '还没在哪一页写过字' : filter === 'mark' ? '还没收藏过哪一页' : '还没有页'}</T>
        </View>
      )}
    </View>
  );
}

// ---------- 笔 ----------
export type PenKind = 'pen' | 'hl' | 'rub';
export type PenColor = 'ink' | 'red' | 'brass';
const COLORS: readonly (readonly [PenColor, string])[] = [['ink', '黑'], ['red', '红'], ['brass', '黄']];
const WIDTHS: readonly (readonly [number, string])[] = [[0.2, '细'], [0.45, '中'], [0.85, '粗']];
export interface PenProps {
  on: boolean;
  onToggle: () => void;
  /** iPad 用系统的笔盒，这里就只剩系统没有的那几样 */
  system?: boolean;
  kind: PenKind;
  onKind: (kind: PenKind) => void;
  color: PenColor;
  onColor: (color: PenColor) => void;
  /** 0 到 1 */
  width: number;
  onWidth: (width: number) => void;
  undo?: () => void;
  redo?: () => void;
  /** 最近写过字的那一页，清空只清它。没写过就不传 */
  clear?: { num: number; onClear: () => void } | null;
  finger: boolean;
  onFinger: (on: boolean) => void;
  onNotes?: () => void;
}

/** 笔的工具条（t15），横在底边。 */
export function PenBar(p: PenProps) {
  const { c } = useV3();
  const [clearing, setClearing] = useState(false);
  const line = <View style={{ width: 1, height: 26, marginHorizontal: 6, backgroundColor: c.ln2 }} />;
  const kinds: readonly (readonly [PenKind, IconName, string])[] = [['pen', 'pen', '钢笔'], ['hl', 'hl', '荧光笔'], ['rub', 'rub', '橡皮']];
  const near = WIDTHS.reduce((a, b) => (Math.abs(b[0] - p.width) < Math.abs(a[0] - p.width) ? b : a))[0];
  return (
    <View testID="pen-bar" accessibilityRole="toolbar" accessibilityLabel="笔" style={[styles.pen, { backgroundColor: c.sf, height: clearing ? 88 : 64 }]}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, { paddingHorizontal: 12 }]}>
        {clearing && p.clear ? (
          <>
            <Hold testID="pen-clear-hold" label={`按住擦掉第 ${p.clear.num} 页写的字`} onDone={() => { p.clear?.onClear(); setClearing(false); }} />
            <TextTap testID="pen-clear-cancel" label="留着" onPress={() => setClearing(false)} />
          </>
        ) : (
          <>
            {!p.system && (
              <>
                {kinds.map(([kind, icon, label]) => <IconButton key={kind} testID={`pen-${kind}`} icon={icon} label={label} on={p.kind === kind} onPress={() => p.onKind(kind)} />)}
                {line}
                {COLORS.map(([color, label]) => {
                  const on = p.color === color && p.kind !== 'rub';
                  return (
                    <Tap key={color} testID={`pen-color-${color}`} accessibilityLabel={label} accessibilityState={{ selected: on }} disabled={p.kind === 'rub'} onPress={() => p.onColor(color)} style={styles.dotBox}>
                      <View style={[styles.dot, { backgroundColor: V2_PEN[color], boxShadow: on ? `0 0 0 3px ${c.sf}, 0 0 0 5px ${c.fg}` : `0 0 0 1px ${c.ln2}` }]} />
                    </Tap>
                  );
                })}
                {line}
                {WIDTHS.map(([width, label], n) => (
                  <Tap key={width} testID={`pen-width-${n}`} accessibilityLabel={`笔画${label}`} accessibilityState={{ selected: near === width }} disabled={p.kind === 'rub'} onPress={() => p.onWidth(width)}
                    style={[styles.dotBox, { width: 40 }, near === width && p.kind !== 'rub' && { backgroundColor: c.ln }]}>
                    <View style={{ width: 20, height: 2 + n * 3, borderRadius: 4, transform: [{ rotate: '-35deg' }], backgroundColor: near === width ? c.fg : c.fg2 }} />
                  </Tap>
                ))}
                {line}
              </>
            )}
            <IconButton testID="pen-undo" icon="undo" label="撤销" disabled={!p.undo} onPress={p.undo} />
            <IconButton testID="pen-redo" icon="redo" label="重做" disabled={!p.redo} onPress={p.redo} />
            <IconButton testID="pen-clear" icon="trash" label={p.clear ? `擦掉第 ${p.clear.num} 页写的字` : '这一页没写字'} disabled={!p.clear} onPress={() => setClearing(true)} />
            {p.onNotes && <IconButton testID="pen-notes" icon="textBox" label="便签" onPress={p.onNotes} />}
            {line}
            <Switch testID="pen-finger" compact label="手指也能写" on={p.finger} onChange={p.onFinger} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

// ---------- 便签 ----------
export interface Note { id: string; num: number; text: string; phase?: string | null; /** 截下来的那一块 */ image?: string | null }
export interface NotesProps {
  notes: readonly Note[];
  /** 新写的记在哪一页，还没翻到正文就是 null */
  num: number | null;
  draft: string;
  onDraft: (text: string) => void;
  onAdd: (text: string, num: number) => void;
  onRemove: (id: string) => void;
}
export function Notes({ visible, onClose, onPick, notes, num, draft, onDraft, onAdd, onRemove }: NotesProps & { visible: boolean; onClose: () => void; onPick: (num: number) => void }) {
  const { c } = useV3();
  const text = draft.trim(), can = !!text && num !== null;
  // 这一页的排最前
  const list = [...notes].sort((a, b) => Number(b.num === num) - Number(a.num === num) || a.num - b.num);
  return (
    <Panel visible={visible} title="便签" onClose={onClose} testID="notes" footer={(
      <View style={[styles.compose, { backgroundColor: c.bg }]}>
        <Field testID="notes-input" multiline value={draft} onChangeText={onDraft} editable={num !== null} accessibilityLabel="写一条便签"
          placeholder={num === null ? '翻到正文再写' : `写在第 ${num} 页`} style={{ minHeight: 56, maxHeight: 160, paddingVertical: 16 }} />
        <TextTap testID="notes-save" label="记下" bold disabled={!can} onPress={() => { if (can) onAdd(text, num); }} />
      </View>
    )}>
      {list.length ? list.map(n => (
        <View key={n.id} style={[styles.row, { borderTopWidth: 1, borderColor: c.ln }]}>
          <Tap testID={`note-${n.id}`} accessibilityLabel={`第 ${n.num} 页，${n.text || '截下来的图'}`} accessibilityHint="去这一页" onPress={() => onPick(n.num)} style={{ flex: 1, paddingVertical: 16 }}>
            <T size={14} dim={3}>{`第 ${n.num} 页${n.phase ? `，${n.phase}` : ''}`}</T>
            {!!n.image && <Image source={{ uri: n.image }} contentFit="contain" contentPosition="left" style={{ height: 120, marginTop: 10 }} />}
            {!!n.text && <T song size={20} style={{ marginTop: 4, lineHeight: 31 }}>{n.text}</T>}
          </Tap>
          <IconButton testID={`note-remove-${n.id}`} icon="trash" label="删掉这条便签" onPress={() => onRemove(n.id)} />
        </View>
      )) : <T song size={20} dim={2} style={{ paddingTop: 20 }}>还没记过</T>}
    </Panel>
  );
}

// ---------- 导出 ----------
export interface ExportProps {
  stage: 'pick' | 'generating' | 'done' | 'failed';
  cover: ImageSource | null;
  roleName: string;
  total: number;
  opened: number;
  /** 0 到 100 */
  progress: number;
  error?: string | null;
  /** 网页版做不了，只能在平板上存 */
  nativeOnly?: boolean;
  busy?: boolean;
  /** withInk：只含拆开的页，带上写的字；否则整本原样 */
  onExport: (withInk: boolean) => void;
  onShare: () => void;
  onRetry: () => void;
}
export function Export({ visible, onClose, ...p }: ExportProps & { visible: boolean; onClose: () => void }) {
  const { c, w } = useV3();
  // 没拆完时先给整本，免得导出来少页
  const [ink, setInk] = useState(p.opened >= p.total);
  const running = p.stage === 'generating', narrow = w < 600;
  const title = running ? '正在存' : p.stage === 'done' ? '存好了' : p.stage === 'failed' ? (p.nativeOnly ? '要在平板上存' : '没存成') : '把本子带走';
  const body = p.stage === 'failed' ? p.error || '再试一次，还不行就先清一清平板的空间。'
    : ink ? `拆开的 ${p.opened} 页连同写的字，存成一个 PDF。` : `整本 ${p.total} 页，按原样存成一个 PDF。`;
  const go = p.stage === 'done' ? ['发出去', p.onShare] as const : p.stage === 'failed' ? (p.nativeOnly ? ['知道了', onClose] as const : ['再试一次', p.onRetry] as const) : ['存成 PDF', () => p.onExport(ink)] as const;
  return (
    <Dialog visible={visible} title={title} onClose={onClose} locked={running} testID="export">
      <View style={{ flexDirection: 'row', gap: 34 }}>
        {!narrow && (
          <View style={[styles.cover, { backgroundColor: c.bg }]}>
            {p.cover ? <Image source={p.cover} contentFit="cover" alt={`${p.roleName}的封面`} style={StyleSheet.absoluteFill} /> : <T song bold size={24}>{p.roleName}</T>}
          </View>
        )}
        <View style={{ flex: 1, minHeight: 269 }}>
          <T song bold size={30}>{title}</T>
          <View accessibilityLiveRegion="polite"><T size={17} dim={2} style={{ marginTop: 10, lineHeight: 27 }}>{body}</T></View>
          {p.stage === 'pick' && <Switch testID="export-ink" label="带上我写的字" on={ink} onChange={setInk} disabled={p.opened === 0} />}
          {running && (
            <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(p.progress) }} style={[styles.bar, { backgroundColor: c.ln }]}>
              <View style={{ width: `${Math.max(2, Math.min(100, p.progress))}%`, height: 8, borderRadius: 4, backgroundColor: MARK }} />
            </View>
          )}
          <View style={{ flex: 1 }} />
          <View style={[styles.row, { gap: 10 }]}>
            {!running && <Button testID="export-go" label={go[0]} disabled={p.busy} onPress={go[1]} />}
            <TextTap testID="export-cancel" label={running ? '不存了' : p.stage === 'done' ? '关上' : '算了'} onPress={onClose} />
          </View>
        </View>
      </View>
    </Dialog>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  field: { flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 14, borderWidth: 1.5 },
  thumb: { borderRadius: 4 },
  sealed: { flex: 1, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  inked: { position: 'absolute', left: 8, bottom: 8, width: 26, height: 7, borderRadius: 3, backgroundColor: MARK, transform: [{ rotate: '-4deg' }] },
  mark: { position: 'absolute', right: 0, top: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pen: { borderRadius: 20, maxWidth: '100%', boxShadow: '0 14px 40px rgba(0,0,0,.4)' },
  dotBox: { width: 46, height: 46, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 26, height: 26, borderRadius: 13 },
  compose: { flexDirection: 'row', alignItems: 'flex-end', borderRadius: 18, paddingRight: 8, paddingBottom: 4, marginTop: 14 },
  cover: { width: 190, height: 269, borderRadius: 4, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  bar: { height: 8, borderRadius: 4, marginTop: 22 },
});
