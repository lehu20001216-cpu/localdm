import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { UnsealFx } from '../components/unseal/UnsealFx';
import { Frame, type FrameProps } from '../v2/Frame';
import { IconButton, Mark, T } from './kit';
import { bookBox, firstPageOf, pageBox, spreadOf, toOriginal, type ContentBox } from './pageFlip';
import { Blank, Book, Paper, Seal, SealOff, Zoom, type Tone } from './Reader';
import { Export, Jump, Notes, PenBar, type Chapter, type ExportProps, type NotesProps, type PenProps } from './ReaderTools';
import { INK, MARK, PAPER, useV3 } from './theme';

type Size = { width: number; height: number };

export interface ReaderLeaf {
  /** 正文从 1 数，封面是 0 */
  num: number;
  /** 没拆的页一律传 null，也不要去取图 */
  source: ImageSource | null;
  /** 原页宽高比，不传就按整本的 */
  ratio?: number;
  /** 正文框 */
  box?: ContentBox | null;
  /** 这一页的字，给搜索用 */
  text?: string;
  /** 离线、还没下载 */
  missing?: boolean;
  bookmarked?: boolean;
  annotated?: boolean;
  /** 官方勘误，当成一页放在手册后面 */
  errata?: { title: string; text: string };
}

export interface ReaderPageProps {
  kind: 'role' | 'manual' | 'truth';
  frame: Omit<FrameProps, 'section'>;
  leaves: readonly ReaderLeaf[];
  /** 整本的宽高比，取第一张正文图的 */
  ratio: number;
  /** 全本抽样的正文框，书的形状按它定。不传就用已有各页的，会随拆封慢慢变 */
  boxes?: readonly ContentBox[];
  /** leaves 里的第几张 */
  index: number;
  onIndex: (index: number) => void;
  /** 拆到第几页。手册和真相不用拆，不传 */
  opened?: number;
  /** 拆下一页；拆成了 opened 会变大，这里就开始揭 */
  onOpen?: (num: number) => void;
  /** 本阶段停读的那一页。读到这里先停，也能一口气拆到这里 */
  stop?: { num: number; onOpenAll: () => void } | null;
  opening?: boolean;
  /** 藏着流星的那一页 */
  meteorPage?: number | null;

  two: boolean;
  trim: boolean;
  tone: Tone;
  /** 直接换页，不要翻的动作 */
  swap?: boolean;
  tapToFlip?: boolean;

  /**
   * 笔迹。still 画已经写好的，跟着书页一起翻；canvas 是能写的那一层，只放在摊开的这一两页上，底要透明。
   * 两个都占满整张原页（没裁白边的坐标），裁不裁都对得上。
   */
  ink: { still: (num: number) => React.ReactNode; canvas?: (num: number, zoomed: boolean) => React.ReactNode };
  pen: Omit<PenProps, 'onNotes'>;

  jump: { open: boolean; onOpen: (open: boolean) => void };
  chapters?: readonly Chapter[];
  onBookmark?: (num: number) => void;
  notes?: NotesProps | null;
  /** 从别处跳过来时，这一页描一圈荧光，慢慢退掉。tick 变了就再来一次 */
  flash?: { num: number; tick: number } | null;
  /** 截取以后能做的事；rect 是原页坐标。不传就没有截取。做成了返回 true，框才收掉 */
  capture?: { busy?: boolean; actions: readonly { key: string; label: string }[]; onAction: (key: string, num: number, rect: ContentBox) => Promise<boolean> } | null;
  exporting?: (ExportProps & { visible: boolean; onOpen: () => void; onClose: () => void }) | null;
  /** 放大时整个屏幕都给书页，别处的浮层要让开 */
  onZoom?: (zoomed: boolean) => void;
  /** 一句提示，过一会儿由外面收掉 */
  tip?: string | null;
  /** 下载、重新登录、主持人正在说这类状态条 */
  status?: React.ReactNode;
  /** 设置、座位这类整屏弹窗 */
  overlay?: React.ReactNode;
}

/** 读本（t10 到 t19）：角色本、手册、真相共用。只管画面，数据和命令全部从外面给。 */
export function ReaderPage(p: ReaderPageProps) {
  const { main, w, h, top, bottom } = useV3();
  const { leaves, index, two, trim, tone } = p;
  const role = p.kind === 'role';
  const cover = leaves[0]?.num === 0 ? 1 : 0;
  const total = leaves.length - cover;
  const opened = role ? Math.min(p.opened ?? 0, total) : total;
  const readable = opened + cover;
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [cropping, setCropping] = useState(false);

  // ---------- 一页怎么画 ----------
  const shared = useMemo(() => bookBox(p.boxes?.length ? p.boxes : leaves.map(l => l.box)), [leaves, p.boxes]);
  const book = trim ? shared : null;
  // 裁掉白边后按正文的形状定纸的形状，字才能最大；太长太扁的收回来一点，别不像一页纸
  const ratio = book ? Math.max(0.58, Math.min(0.86, p.ratio * book.width / book.height)) : p.ratio;
  const boxOf = (leaf: ReaderLeaf) => pageBox(leaf.box, book);

  /** 刚拆开的几页。图画出来以后才开始揭，免得底下还是白纸 */
  const [peel, setPeel] = useState<{ from: number; to: number; ready: boolean } | null>(null);
  /** 自己按过才揭。刚连上时页数从 0 变成 8 不算拆 */
  const [asked, setAsked] = useState(false);
  const [seen, setSeen] = useState(opened);
  if (seen !== opened) {
    setSeen(opened);
    setAsked(false);
    // 放大着拆就直接换成内容，不留着等退出放大才补揭一遍
    setPeel(!zoom && asked && opened > seen ? { from: seen + 1, to: opened, ready: false } : null);
  }
  const waiting = !!peel && !peel.ready;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setPeel(x => x && { ...x, ready: true }), 1200);
    return () => clearTimeout(timer);
  }, [waiting]);
  const ready = (num: number) => (waiting && num === peel.from ? () => setPeel(x => x && { ...x, ready: true }) : undefined);
  const endPeel = useCallback(() => setPeel(null), []);

  const onLeft = (i: number) => i > 0 && firstPageOf(spreadOf(i, two), two) === i;
  const seal = (num: number, s: Size) => num === (peel?.from ?? opened + 1)
    ? <Seal pageNumber={num} {...s} left={two && onLeft(num - 1 + cover)} busy={p.opening} onOpen={() => { setAsked(true); p.onOpen?.(num); }}
        toStop={p.stop && p.stop.num > num ? { pageNumber: p.stop.num, onOpen: () => { setAsked(true); p.stop?.onOpenAll(); } } : null} />
    : <Blank pageNumber={num} {...s} />;

  const page = (i: number, s: Size, full = false) => {
    const leaf = leaves[i];
    if (!leaf) return null;
    if (leaf.num > opened) return seal(leaf.num, s);
    if (leaf.errata) return <Errata {...leaf.errata} {...s} tone={tone} />;
    return (
      <Paper source={leaf.missing ? null : leaf.source} ratio={leaf.ratio ?? p.ratio} box={boxOf(leaf)} full={full} tone={tone} {...s}
        label={leaf.num === 0 ? '封面' : `第 ${leaf.num} 页`} onReady={ready(leaf.num)}
        empty={leaf.num === 0 ? p.frame.seat.name : leaf.missing ? `第 ${leaf.num} 页还没下载` : undefined}>
        {leaf.missing || !leaf.source ? null : full && p.ink.canvas ? p.ink.canvas(leaf.num, true) : leaf.num > 0 && p.ink.still(leaf.num)}
      </Paper>
    );
  };

  // ---------- 摊开的这一两页 ----------
  const first = firstPageOf(spreadOf(index, two), two);
  const slots = (two ? (first === 0 ? [null, 0] : [first, first + 1]) : [index]).map(i => (i !== null && i < leaves.length ? i : null));
  const open = slots.flatMap(i => (i === null ? [] : [leaves[i]!.num]));
  /** 能写便签、能收藏的那一页：摊开的里面靠前的正文 */
  const here = open.find(n => n > 0 && n <= opened) ?? null;

  const live = (s: Size) => slots.map((i, side) => {
    if (i === null) return null;
    const leaf = leaves[i]!, num = leaf.num, peeling = !!peel && num >= peel.from && num <= peel.to;
    const write = num > 0 && num <= opened && !leaf.errata && !leaf.missing && !!leaf.source && !peeling && p.ink.canvas;
    return (
      <View key={num} pointerEvents="box-none" style={[styles.abs, s, { left: side * s.width }]}>
        {/* 夜读时整页反色，写的字也得跟着反，所以连图一起再垫一张；别的纸色只盖透明画布 */}
        {write && (
          <Paper bare source={tone === 'night' ? leaf.source : null} tone={tone === 'night' ? 'night' : 'orig'} ratio={leaf.ratio ?? p.ratio} box={boxOf(leaf)} {...s}>
            {write(num, false)}
          </Paper>
        )}
        {peeling && (!peel.ready ? <View pointerEvents="none">{seal(num, s)}</View>
          : num === p.meteorPage && Platform.OS !== 'web' ? <Meteor {...s} onEnd={endPeel} />
            : <SealOff {...s} onEnd={endPeel}>{seal(num, s)}</SealOff>)}
        {p.flash?.num === num && <Flash key={p.flash.tick} />}
      </View>
    );
  });

  // ---------- 放大、跳页 ----------
  const { onZoom, jump } = p;
  const setZoomed = (at: { x: number; y: number } | null) => { setZoom(at); setCropping(false); onZoom?.(!!at); };
  const goTo = (i: number) => {
    // 没拆的页都带到下一张封页，不越过去
    p.onIndex(Math.min(i, readable, leaves.length - 1));
    jump.onOpen(false);
    setNotesOpen(false);
  };
  useAndroidBack(90, !!zoom, () => { if (cropping) setCropping(false); else setZoomed(null); return true; });
  useAndroidBack(60, jump.open && !zoom, () => { jump.onOpen(false); return true; });
  useAndroidBack(50, p.pen.on && !zoom && !jump.open, () => { p.pen.onToggle(); return true; });

  const writing = p.pen.on && p.pen.finger;
  const current = leaves[index];
  const sealed = !!current && current.num > opened;
  const canCrop = !!p.capture && !!current && current.num > 0 && !sealed && !current.errata && !current.missing;
  const openNotes = p.notes ? () => setNotesOpen(true) : undefined;
  const narrow = w < 700;
  const penBar = p.pen.on && !cropping && !(jump.open && !zoom) && (
    <View pointerEvents="box-none" style={[styles.abs, styles.pen, zoom
      ? { left: 12, right: 12, bottom: (w < 1300 ? 92 : 18) + bottom }
      : { left: main.left + 12, right: w - main.left - main.width + 12, ...(p.pen.system ? { top: main.top + 12 } : { bottom: h - main.top - main.height + 16 }) }]}>
      <PenBar {...p.pen} onNotes={openNotes} />
    </View>
  );

  const stopping = role && !!p.stop && p.frame.phase;
  return (
    <Frame {...p.frame} fit section={role ? 'book' : 'manual'} hideChrome={!!zoom}
      phase={stopping ? { ...p.frame.phase!, name: `读到第 ${p.stop!.num} 页停下` } : p.frame.phase}
      tools={<>
        <IconButton testID="reader-jump" icon="grid" label="跳页" on={jump.open} onPress={() => jump.onOpen(!jump.open)} />
        <IconButton testID="reader-pen" icon="pen" label="笔" on={p.pen.on} onPress={() => { if (jump.open) jump.onOpen(false); p.pen.onToggle(); }} />
        {!narrow && p.exporting && <IconButton testID="reader-export" icon="share" label="导出" on={p.exporting.visible} onPress={p.exporting.onOpen} />}
      </>}
      overlay={<>
        {penBar}
        {p.status}
        {!!p.tip && <View pointerEvents="none" accessibilityLiveRegion="polite" style={[styles.abs, styles.tip, { top: zoom ? 24 + top : main.top + 20 }]}><Mark testID="reader-tip">{p.tip}</Mark></View>}
        {p.notes && <Notes {...p.notes} num={zoom ? (current && current.num > 0 && !sealed ? current.num : null) : here} visible={notesOpen} onClose={() => setNotesOpen(false)} onPick={num => goTo(num - 1 + cover)} />}
        {p.exporting && <Export {...p.exporting} />}
        {p.overlay}
      </>}>
      {!leaves.length ? <View style={styles.none}><T song size={24}>这里还没有页</T></View>
        : zoom ? (
          <Zoom index={index} count={Math.min(leaves.length, readable + (p.onOpen ? 1 : 0))} ratio={ratio} sealed={sealed} from={zoom} onTurn={p.onIndex} onExit={() => setZoomed(null)} drawing={writing} map={!p.pen.on && !sealed}
            renderPage={(i, s) => page(i, s, true)} renderThumb={(i, s) => page(i, s)}
            capture={cropping && canCrop ? {
              busy: p.capture!.busy, actions: p.capture!.actions, onClose: () => setCropping(false),
              onAction: (key, r) => {
                // 页面和放大层用的是同一个形状，框的比例可以直接换回原页
                const rect = toOriginal(r, boxOf(current), current.ratio ?? p.ratio, ratio, 1);
                void p.capture!.onAction(key, current.num, rect).then(done => { if (done) setCropping(false); });
              },
            } : null}
            tools={[
              ...(sealed ? [] : [{ icon: 'pen' as const, label: '笔', on: p.pen.on, onPress: p.pen.onToggle, testID: 'zoom-pen' }]),
              ...(canCrop ? [{ icon: 'crop' as const, label: '截取这一段', onPress: () => setCropping(true), testID: 'zoom-crop' }] : []),
              ...(p.onBookmark && current && current.num > 0 && !sealed ? [{ icon: current.bookmarked ? 'bookmarkFill' as const : 'bookmark' as const, label: current.bookmarked ? '取消收藏' : '收藏这一页', on: !!current.bookmarked, onPress: () => p.onBookmark!(current.num), testID: 'zoom-mark' }] : []),
            ]} />
        ) : jump.open ? (
          <Jump pages={leaves.map(l => ({ num: l.num, sealed: l.num > opened, text: l.errata?.text ?? l.text, title: l.errata?.title, bookmarked: l.bookmarked, annotated: l.annotated }))}
            chapters={p.chapters ?? []} current={open} ratio={ratio} renderThumb={(i, s) => page(i, s)} onPick={goTo}
            onBookmark={p.onBookmark} onNotes={openNotes} onExport={narrow && p.exporting ? p.exporting.onOpen : undefined} />
        ) : (
          <Book count={leaves.length} index={Math.min(index, leaves.length - 1)} last={Math.min(readable, leaves.length - 1)} onIndex={p.onIndex} two={two} ratio={ratio}
            mouseWrites={p.pen.on} swap={p.swap} night={tone === 'night'} enabled={!writing} tapToFlip={p.tapToFlip} renderPage={page} live={live}
            onZoom={(i, x, y) => { if (leaves[i] && leaves[i].num <= opened && !leaves[i].errata) { p.onIndex(i); setZoomed({ x, y }); } }} />
        )}
    </Frame>
  );
}

/** 官方勘误，排成一页字。 */
function Errata({ title, text, width, height, tone }: { title: string; text: string; tone: Tone } & Size) {
  const night = tone === 'night', color = night ? '#d9d4c4' : INK, pad = Math.round(width * 0.09);
  return (
    <ScrollView style={{ width, height, backgroundColor: night ? '#26302c' : tone === 'eye' ? '#efe4cd' : tone === 'soft' ? '#dfdfd2' : PAPER }} contentContainerStyle={{ padding: pad, gap: 14 }}>
      <View style={{ alignSelf: 'flex-start' }}><Mark size={16}>官方勘误，和手册不一样时照这里</Mark></View>
      <T song bold size={Math.max(20, width * 0.05)} style={{ color }}>{title}</T>
      <T song size={Math.max(15, width * 0.034)} style={{ color, lineHeight: Math.max(27, width * 0.062) }}>{text}</T>
    </ScrollView>
  );
}

function Flash() {
  const o = useSharedValue(1);
  useEffect(() => { o.value = withTiming(0, { duration: 2400 }); }, [o]);
  const fade = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View testID="reader-flash" pointerEvents="none" style={[StyleSheet.absoluteFill, styles.flash, fade]} />;
}

function Meteor({ onEnd, ...s }: Size & { onEnd: () => void }) {
  const clock = useSharedValue(-1);
  return <UnsealFx kind="meteor" {...s} paperColor="#e4e6df" clock={clock} onDone={onEnd} />;
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  pen: { alignItems: 'center' },
  tip: { left: 0, right: 0, alignItems: 'center' },
  none: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  flash: { borderWidth: 4, borderColor: MARK },
});
