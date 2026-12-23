import type { ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, interpolate, runOnJS, type SharedValue, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { LiveStatusRegion, MainRegion, Rise, ScreenHeading, Toast } from '../v2/kit';
import { Book } from './Book';
import { Button, Hold, Icon, IconButton, Mark, Panel, Seg, T, Tap, TextTap } from './kit';
import { SONG, useV3 } from './theme';

const COUNT = '零一两三四五六七八九十';
const people = (n: number) => `${COUNT[n] ?? n}个人`;
/** 「约五个小时」；不到一小时的写分钟 */
export const lasts = (minutes: number) => {
  if (minutes < 60) return `约 ${minutes} 分钟`;
  const hours = Math.round(minutes / 30) / 2, whole = Math.floor(hours);
  return `约${COUNT[whole] ?? whole}个${hours > whole ? '半' : ''}小时`;
};

export interface TopBarProps {
  onChangePc: () => void;
  devices: number;
  onDevices: () => void;
  /** 不是管理员时可以用电脑上的接管码接过来 */
  onAdmin?: () => void;
  onRefresh?: () => void;
  onSettings: () => void;
  disabled?: boolean;
}

export function TopBar(p: TopBarProps) {
  const { c, w, top, left, right } = useV3();
  return (
    <View testID="lobby-tbar" pointerEvents="box-none" accessibilityLabel="顶部栏" style={[styles.top, { top: top + 16, left: left + 20, right: right + 20 }]} {...({ role: 'banner' } as Record<string, unknown>)}>
      <Tap testID="lobby-change-pc-btn" accessibilityLabel="换电脑" disabled={p.disabled} onPress={p.onChangePc} style={styles.back}><Icon name="pc" color={c.fg2} />{w >= 500 && <T size={17} dim={2}>换电脑</T>}</Tap>
      <View style={{ flex: 1 }} />
      {p.onAdmin && <TextTap testID="lobby-takeover-btn" label="我来当管理员" disabled={p.disabled} onPress={p.onAdmin} />}
      <TextTap testID="lobby-devices-btn" label={`${p.devices} 台平板`} disabled={p.disabled} onPress={p.onDevices} />
      {p.onRefresh && <IconButton testID="lobby-refresh-btn" icon="re" label="再看一遍书架" disabled={p.disabled} onPress={p.onRefresh} />}
      <IconButton testID="lobby-settings-btn" icon="set" label="设置" disabled={p.disabled} onPress={p.onSettings} />
    </View>
  );
}

export interface ShelfBook {
  id: string;
  title: string;
  players: number;
  minutes?: number;
  cover: ImageSource | null;
  synopsis?: string;
  roles: readonly { name: string; intro?: string }[];
}

export interface ShelfProps {
  bar: TopBarProps;
  books: readonly ShelfBook[];
  index: number;
  onIndex: (index: number) => void;
  /** 书架上有的人数，按人数挑 */
  sizes: readonly number[];
  size: number | null;
  onSize: (size: number | null) => void;
  /** 连着的平板数 */
  here: number;
  state: 'ready' | 'loading' | 'failed';
  onReload: () => void;
  /** 能定本的人按住；别人只看，等谁来定 */
  canPick: boolean;
  waitFor: string;
  picked: boolean;
  busy: boolean;
  holdMs: number;
  onHoldStart: (book: ShelfBook) => void;
  onHoldCancel: () => void;
  onPick: (book: ShelfBook) => void;
  onGames?: () => void;
  tip?: string;
  onDismissTip: () => void;
}

/** 书离正中差几本：三本以上首尾相接，两本以内到头就停。pos 可以是小数，拖着的时候也对。 */
export function offsetOf(i: number, pos: number, total: number) {
  'worklet';
  if (total < 3) return i - pos;
  const d = (i - pos + total / 2) % total;
  return (d < 0 ? d + total : d) - total / 2;
}

const FAR = [-2, -1, 0, 1, 2];

function Slot({ book, i, pos, total, xs, scale, width, height, y, now, onPress }: {
  book: ShelfBook; i: number; pos: SharedValue<number>; total: number; /** 前两本、当前、后两本的中线 */ xs: readonly number[]; scale: number;
  width: number; height: number; y: number; now: boolean; onPress: () => void;
}) {
  const move = useAnimatedStyle(() => {
    const d = offsetOf(i, pos.value, total);
    return {
      opacity: interpolate(Math.abs(d), [0, 1, 1.5], [1, 0.5, 0], 'clamp'),
      transform: [{ translateX: interpolate(d, FAR, xs as number[], 'clamp') - width / 2 }, { scale: interpolate(Math.abs(d), [0, 1], [1, scale], 'clamp') }],
    };
  }, [i, total, xs, scale, width]);
  return (
    <Animated.View style={[{ position: 'absolute', left: 0, top: y, width, height, zIndex: now ? 2 : 1 }, move]}>
      <Tap testID={`lobby-cover-${book.id}`} accessibilityLabel={now ? book.title : `看${book.title}`} accessibilityState={{ selected: now }} onPress={onPress}>
        <Book title={book.title} source={book.cover} width={width} height={height} />
      </Tap>
    </Animated.View>
  );
}

/** 选本（t03）：中间一本，左右各露半本，左右滑换着看；看中了按住定下来。 */
export function Shelf(p: ShelfProps) {
  const { c, w, h, tall, top, bottom, left, right, reduced } = useV3();
  const s = Math.max(0.56, Math.min(1.25, tall ? Math.min(w / 820, h / 1180) : Math.min(w / 1194, h / 834)));
  const total = p.books.length, book = p.books[p.index];
  const [reading, setReading] = useState(false);
  const locked = p.busy || p.picked;

  const pos = useSharedValue(p.index);
  useEffect(() => {
    // 从最近的那边转过去，不倒着翻完一整圈
    const to = Math.round(pos.value + offsetOf(p.index, pos.value, total));
    pos.value = withTiming(to, { duration: reduced ? 1 : 320, easing: Easing.out(Easing.cubic) });
  }, [p.index, pos, reduced, total]);

  // 竖屏矮窗口里先让字和按钮排得下
  const width = tall ? Math.max(120, Math.min(390 * s, (h - top - bottom - 120 * s - 430) * 330 / 486)) : 330 * s, height = width * 486 / 330;
  const y = top + (tall ? 120 : 112) * s;
  const xs = useMemo(() => (tall
    ? [-w * 0.6, -w * 0.02, w / 2, w * 1.02, w * 1.6]
    : [-300 * s, left + 10 * s, left + 329 * s, Math.max(left + 1122 * s, w - 72 * s), w + 300 * s]), [left, s, tall, w]);
  const textLeft = tall ? 64 : left + 548 * s, textW = tall ? w - 128 : Math.max(420 * s, xs[3]! - 154 * s - textLeft);

  const { index, onIndex } = p;
  const start = useSharedValue(0);
  const swipe = useMemo(() => {
    const settle = (from: number, to: number) => {
      const next = total < 3 ? Math.max(0, Math.min(total - 1, to)) : ((to % total) + total) % total;
      if (next === index) pos.value = withTiming(from, { duration: reduced ? 1 : 260, easing: Easing.out(Easing.cubic) });
      else onIndex(next);
    };
    return Gesture.Pan().enabled(total > 1 && !locked).activeOffsetX([-10, 10]).failOffsetY([-26, 26])
      .onStart(() => { start.value = Math.round(pos.value); })
      .onUpdate(e => {
        const at = start.value - e.translationX / (width * 1.4);
        pos.value = total < 3 ? Math.max(-0.25, Math.min(total - 0.75, at)) : at;
      })
      .onEnd(e => {
        const step = Math.abs(e.translationX) > width * 0.22 || Math.abs(e.velocityX) > 420 ? -Math.sign(e.translationX) : 0;
        runOnJS(settle)(start.value, start.value + step);
      });
  }, [index, locked, onIndex, pos, reduced, start, total, width]);

  const words = useAnimatedStyle(() => ({ opacity: interpolate(Math.abs(offsetOf(index, pos.value, total)), [0, 0.5], [1, 0], 'clamp') }), [index, total]);

  const arrived = book && book.players > 0
    ? p.here >= book.players ? `${people(book.players)}都到了` : `要${people(book.players)}，还差${COUNT[book.players - p.here] ?? book.players - p.here}个`
    : '';
  return (
    <View testID="lobby-view" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, overflow: 'hidden' }]}>
      {book ? (
        <MainRegion style={StyleSheet.absoluteFill}>
          <GestureDetector gesture={swipe}>
            <View testID="lobby-shelf" style={StyleSheet.absoluteFill}>
              {p.books.map((x, i) => Math.abs(offsetOf(i, p.index, total)) <= 2 && (
                <Slot key={x.id} book={x} i={i} pos={pos} total={total} xs={xs} scale={200 / 330} width={width} height={height} y={y} now={i === p.index}
                  onPress={() => { if (!locked && i !== p.index) p.onIndex(i); }} />
              ))}
              <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', left: textLeft, width: textW }, tall ? { top: y + height + 40 * s } : { top: y, height, justifyContent: 'center' }, words]}>
                <LiveStatusRegion mode="status" style={{ gap: 6 }}>
                  <T size={18} dim={2}>{p.picked ? '就玩这本，正在打开' : [arrived, book.minutes ? lasts(book.minutes) : ''].filter(Boolean).join('，')}</T>
                  <ScreenHeading testID="lobby-story-title" level={1} numberOfLines={3} style={{ fontFamily: SONG, fontWeight: '700', fontSize: 46 * Math.max(0.75, s), lineHeight: 62 * Math.max(0.75, s), color: c.fg }}>{book.title}</ScreenHeading>
                </LiveStatusRegion>
                {!!book.synopsis && <T testID="lobby-synopsis" size={18} dim={2} lines={tall ? 4 : 6} style={{ lineHeight: 32, marginTop: 12 }}>{book.synopsis}</T>}
                {book.roles.length > 0 && <View style={{ flexDirection: 'row', marginLeft: -10, marginTop: 8 }}>
                  <TextTap testID="lobby-roles-btn" label={`看看${COUNT[book.roles.length] ?? book.roles.length}个角色`} onPress={() => setReading(true)} />
                </View>}
              </Animated.View>
            </View>
          </GestureDetector>
        </MainRegion>
      ) : (
        <MainRegion testID="lobby-empty" style={[styles.empty, { paddingHorizontal: tall ? 64 : 110 * s }]}>
          <LiveStatusRegion mode={p.state === 'failed' ? 'alert' : 'status'} style={{ gap: 14, alignItems: 'flex-start' }}>
            <ScreenHeading testID="lobby-empty-title" level={1} style={{ fontFamily: SONG, fontWeight: '700', fontSize: 46 * Math.max(0.75, s), lineHeight: 64 * Math.max(0.75, s), color: c.fg }}>
              {p.state === 'loading' ? '正在看书架' : p.state === 'failed' ? '书架没读出来' : '书架上还没有剧本'}</ScreenHeading>
            {p.state !== 'loading' && <T size={19} dim={2} style={{ lineHeight: 34 }}>{p.state === 'failed' ? '看看电脑上的主持程序是不是还开着。' : '在电脑上导入一本，这里就能看到。'}</T>}
          </LiveStatusRegion>
          {p.state !== 'loading' && <View style={{ flexDirection: 'row', marginTop: 34 }}><Button testID="lobby-reload" big label="再看一遍" onPress={p.onReload} /></View>}
        </MainRegion>
      )}

      <View pointerEvents="box-none" style={[styles.foot, { left: left + (tall ? 40 : 64), right: right + 40, bottom: 36 + bottom }, tall && { flexWrap: 'wrap', justifyContent: 'flex-end' }]}>
        {p.sizes.length > 1 && <Seg testID="lobby-size" label="几个人玩" items={[['0', '都行'], ...p.sizes.map(n => [String(n), `${n} 人`] as const)]} value={String(p.size ?? 0)} onChange={k => p.onSize(Number(k) || null)} />}
        <View style={{ flex: 1 }} />
        {p.onGames && <TextTap testID="lobby-minigame-entry-btn" label="玩会儿小游戏" onPress={p.onGames} />}
        {book && (p.canPick
          ? <Hold testID="lobby-pick" hint="按住" label={p.picked ? '定下来了' : p.busy ? '正在定' : '就玩这本'} holdMs={p.holdMs} busy={p.busy} disabled={p.picked}
            onStart={() => p.onHoldStart(book)} onCancel={p.onHoldCancel} onDone={() => p.onPick(book)} />
          : <T testID="lobby-wait-admin" song bold size={20}>{p.waitFor}</T>)}
      </View>
      <TopBar {...p.bar} />
      {!!p.tip && <Toast testID="lobby-tip" text={p.tip} label={`${p.tip}，关闭提示`} bottom={(tall ? 200 : 132) + bottom} onPress={p.onDismissTip} />}
      <Panel visible={reading && !!book} title={book?.title ?? ''} testID="lobby-roles" onClose={() => setReading(false)}>
        {book?.roles.map((r, i) => (
          <View key={`${r.name}-${i}`} style={{ paddingVertical: 16, gap: 6, borderTopWidth: i ? StyleSheet.hairlineWidth : 0, borderTopColor: c.ln }}>
            <T song bold size={23}>{r.name}</T>
            {!!r.intro && <T size={17} dim={2} style={{ lineHeight: 30 }}>{r.intro}</T>}
          </View>
        ))}
      </Panel>
    </View>
  );
}

export type WaitState = 'opened' | 'waiting' | 'preparing' | 'reconnecting';
export type Ready = Record<'role' | 'cards' | 'handbook' | 'truth', boolean>;

export interface WaitProps {
  bar: TopBarProps;
  state: WaitState;
  title: string;
  cover: ImageSource | null;
  players: number;
  ready: Ready;
  /** 断开的原因，说得清就写 */
  failure?: string | null;
  onPick: () => void;
  onRetry: () => void;
  onGames?: () => void;
  tip?: string;
  onDismissTip: () => void;
}

/** 重连超过这么久才给按钮，网络抖一下不打扰人 */
export const RECONNECT_STALL_MS = 8_000;
const PARTS = [['role', '角色本'], ['cards', '线索卡'], ['handbook', '手册'], ['truth', '真相']] as const;

/** 开本了（t04），和它前面的等着开本、整理材料、断开重连。 */
export function Wait(p: WaitProps) {
  const { c, w, h, tall, top, bottom, left } = useV3();
  const s = Math.max(0.56, Math.min(1.25, tall ? Math.min(w / 820, h / 1180) : Math.min(w / 1194, h / 834)));
  const [stalled, setStalled] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    setStalled(false);
    if (p.state !== 'reconnecting') return;
    const timer = setTimeout(() => setStalled(true), RECONNECT_STALL_MS);
    return () => clearTimeout(timer);
  }, [p.state, tries]);
  const width = (tall && p.state === 'preparing' ? 290 : 404) * s, height = width * 594 / 404, heading = (p.title.length > 12 ? 44 : 60) * Math.max(0.72, s);
  const big = { fontFamily: SONG, fontWeight: '700' as const, fontSize: heading, lineHeight: heading * 1.32, color: c.fg };
  const text = (value: string) => <T size={19} dim={2} style={{ lineHeight: 34, marginTop: 16 }}>{value}</T>;
  return (
    <View testID="waiting-view" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <MainRegion style={StyleSheet.absoluteFill}>
        <View style={{ position: 'absolute', left: tall ? (w - width) / 2 : left + 110 * s, top: top + (tall ? 130 : 120) * s }}>
          {p.title && p.state !== 'waiting'
            ? <Rise key={p.title} from={18} duration={420}><Book title={p.title} source={p.cover} width={width} height={height} /></Rise>
            : <View testID="waiting-blank" style={{ width, height, borderRadius: 10, backgroundColor: c.sf, borderWidth: 1, borderColor: c.ln }} />}
        </View>
        <View style={[{ position: 'absolute' }, tall ? { left: 80 * s, right: 80 * s, bottom: 70 + bottom } : { left: left + 590 * s, width: Math.min(560 * s, w - left - 630 * s), bottom: 120 * s + bottom }]}>
          <LiveStatusRegion mode={p.state === 'reconnecting' ? 'alert' : 'status'} testID="waiting-status" style={{ alignItems: 'flex-start' }}>
            {p.state === 'reconnecting' ? <>
              <ScreenHeading level={1} visuallyHidden>和电脑断开了</ScreenHeading>
              <View aria-hidden style={{ marginLeft: -8 }}><Mark size={42 * Math.max(0.72, s)}>和电脑断开了</Mark></View>
              {text(p.failure || (stalled ? '还没连上。看看电脑是不是睡着了，Wi-Fi 是不是同一个。' : '正在重连，连上就接着来。'))}
            </> : p.state === 'waiting' ? <>
              <ScreenHeading level={1} style={big}>等电脑上开一本</ScreenHeading>
              {text('选好以后，这里会自己翻开。')}
            </> : <>
              <T size={20} dim={2}>今晚玩</T>
              <ScreenHeading level={1} style={big}>{p.title}</ScreenHeading>
              {text(p.state === 'preparing' ? '电脑正在整理材料，齐了就能去选角色。' : `${p.players} 个人。先去挑个角色。`)}
            </>}
          </LiveStatusRegion>
          {p.state === 'preparing' && <View style={{ flexDirection: 'row', gap: 20 * s, marginTop: 30 * s }}>
            {PARTS.map(([key, name]) => (
              <View key={key} accessible accessibilityLabel={`${name}，${p.ready[key] ? '齐了' : '还没好'}`} style={{ gap: 10 }}>
                <Book title={name} source={null} width={92 * s} height={132 * s} percent={p.ready[key] ? 100 : 0} />
                <T size={15} dim={p.ready[key] ? undefined : 3}>{name}</T>
              </View>
            ))}
          </View>}
          <View style={[styles.actions, { marginTop: 36 * s }, !(p.state === 'opened' || (p.state === 'reconnecting' && stalled)) && { marginLeft: -10 }]}>
            {p.state === 'opened' && <Button testID="waiting-enter-pick" big label="去选角色" onPress={p.onPick} />}
            {p.state === 'reconnecting' && stalled && <Button testID="waiting-retry" big label="再连一次" onPress={() => { setTries(n => n + 1); p.onRetry(); }} />}
            {p.onGames && <TextTap testID="waiting-minigame-entry-btn" label="玩会儿小游戏" onPress={p.onGames} />}
          </View>
        </View>
      </MainRegion>
      <TopBar {...p.bar} />
      {!!p.tip && <Toast testID="waiting-tip" text={p.tip} label={`${p.tip}，关闭提示`} bottom={40 + bottom} onPress={p.onDismissTip} />}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', zIndex: 5, flexDirection: 'row', alignItems: 'center', gap: 4 },
  back: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10 },
  empty: { flex: 1, justifyContent: 'center' },
  foot: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 18 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 22 },
});
