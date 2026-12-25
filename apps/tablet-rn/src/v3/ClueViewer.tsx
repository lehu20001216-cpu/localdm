import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Extrapolation, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { rubberPosition, swipeSpring, swipeTarget, usePagedPosition } from '../utils/pagedPosition';
import { MOTION } from '../v2/motion';
import { ClueFace, type Box } from './ClueFace';
import { ratioOf, sideOf, type Clue, type ClueImage } from './clueLayout';
import { Face, Icon, IconButton, Mark, Panel, T, Tap, TextTap, type IconName } from './kit';
import { Field } from './ReaderTools';
import { useV3 } from './theme';

export interface ClueRecord {
  key: string;
  who: { name: string; face: ImageSource | null };
  text: string;
  /** 在哪提的：对话、私聊、我的笔记 */
  from: string;
  onPress?: () => void;
}
/** 放大时能做的事，没给的就不出现 */
export interface ClueActions {
  /** 「更多」里的行：给大家看、问主持人、贴到黑板、放进时间线 */
  rows?: (clue: Clue) => readonly { key: string; label: string; icon: IconName; onPress: () => void }[];
  /** 私下给一个人。message 直接显示出来 */
  share?: { people: readonly { key: string; name: string; face: ImageSource | null }[]; send: (id: string, person: string) => Promise<{ ok: boolean; message: string }> };
  records?: (id: string) => readonly ClueRecord[];
  /** 存好了返回 true，才清掉写的字 */
  onNote?: (id: string, text: string) => boolean;
}
export interface CardShared {
  image: ClueImage;
  groupName: (group: string) => string;
  onFlip: (id: string) => void;
  /** 图面真的露出来以后调一次 */
  onShown: (id: string) => void;
}
const VEIL = 'rgba(14,20,17,.985)';
const MAX = 4;

/** 能翻面的大卡。没翻开之前不挂正面图，免得提前去取。 */
function FlipCard({ clue, width, height, active, image, groupName, onShown, attempt, onFail }: Pick<CardShared, 'image' | 'groupName' | 'onShown'> & {
  clue: Clue; width: number; height: number; active: boolean; attempt?: number; onFail?: () => void;
}) {
  const { reduced } = useV3();
  const p = useSharedValue(clue.showBack ? 1 : 0);
  useEffect(() => { p.value = reduced ? Number(clue.showBack) : withTiming(clue.showBack ? 1 : 0, MOTION.flip); }, [clue.showBack, p, reduced]);
  const covered = sideOf(clue, clue.showBack) === 'cover';
  useEffect(() => {
    if (!active || covered) return;
    const timer = setTimeout(() => onShown(clue.id), reduced ? 0 : MOTION.flip.duration);
    return () => clearTimeout(timer);
  }, [active, covered, clue.id, clue.showBack, onShown, reduced]);
  const front = useAnimatedStyle(() => ({ opacity: p.value < 0.5 ? 1 : 0, transform: [{ perspective: 1600 }, { rotateY: `${p.value * 180}deg` }] }));
  const back = useAnimatedStyle(() => ({ opacity: p.value < 0.5 ? 0 : 1, transform: [{ perspective: 1600 }, { rotateY: `${p.value * 180 - 180}deg` }] }));
  const face = { clue, size: 'full' as const, width, image, label: groupName(clue.group), radius: 16, attempt, onFail };
  return (
    <View style={{ width, height }}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.shadow, front]}><ClueFace {...face} side={sideOf(clue, false)} /></Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, styles.shadow, back]}>{clue.showBack && <ClueFace {...face} side={sideOf(clue, true)} />}</Animated.View>
    </View>
  );
}

/** 点一下会不会动：合着的能翻开，双面的能翻面，翻开的单面卡点了不动。 */
const flippable = (clue: Clue) => clue.hasBack || !clue.showBack;

// ---------- 看一张（t23 到 t25） ----------
export interface ViewerProps extends CardShared {
  /** 打开那一刻的次序，看的过程中不变 */
  album: readonly Clue[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** 从哪张小卡放大过来 */
  from: Box | null;
  /** 主持人收回了 */
  recalled?: boolean;
  onSeen: (id: string) => void;
  onBookmark?: (id: string) => void;
  onCompare?: () => void;
  actions?: ClueActions;
}
/** 左右滑换张，双指或双击放大，点卡翻面，点空白或上下拖走关闭。 */
export function ClueViewer({ album, index, onIndex, onClose, from, recalled, actions = {}, ...p }: ViewerProps) {
  const { c, w, h, tall, top, bottom, left, right, reduced } = useV3();
  const clue = album[index]!, last = album.length - 1;
  const [menu, setMenu] = useState<'more' | 'people' | null>(null);
  const [related, setRelated] = useState(false);
  const [turns, setTurns] = useState(0);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => { setMenu(null); setTurns(0); setSaid(null); }, [clue.id]);
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(null), 2600);
    return () => clearTimeout(timer);
  }, [said]);

  // ---------- 摆在哪 ----------
  const across = turns % 2 === 1;
  const room = tall ? { w: w - 48, h: h - top - bottom - 160 } : { w: w - left - right - 200, h: h - top - bottom - 30 };
  const sizeOf = (item: Clue, turned = false) => {
    const r = ratioOf(item), height = turned ? Math.min(room.w, room.h / r) : Math.min(room.h, room.w / r);
    return { width: height * r, height };
  };
  const card = sizeOf(clue, across), seen = across ? { w: card.height, h: card.width } : { w: card.width, h: card.height };
  // 旁边放得下就把卡挪到左边，放不下才从右边推出来盖住
  const docked = related && !tall && w - left - right - seen.w - 170 >= 340;
  const cx = docked ? left + 70 + seen.w / 2 : w / 2, cy = top + (tall ? 70 : 15) + room.h / 2;
  const slot = Math.max(w * 0.476, seen.w * 0.82 + 24);

  // ---------- 动 ----------
  const show = useSharedValue(0), shift = useSharedValue(0), turn = useSharedValue(0);
  const scale = useSharedValue(1), tx = useSharedValue(0), ty = useSharedValue(0);
  const held = useSharedValue({ s: 1, x: 0, y: 0, fx: 0, fy: 0 }), start = useSharedValue(index), axis = useSharedValue<0 | 1 | 2>(0), multi = useSharedValue(false);
  const { position, settle } = usePagedPosition(index, 'v3-clue', reduced);
  useEffect(() => { show.value = reduced ? 1 : withTiming(1, MOTION.zoomIn); }, [show, reduced]);
  useEffect(() => { shift.value = reduced ? cx - w / 2 : withTiming(cx - w / 2, MOTION.zoomIn); }, [cx, reduced, shift, w]);
  useEffect(() => { turn.value = reduced || turns === 0 ? turns * 90 : withTiming(turns * 90, { duration: 240 }); }, [turn, turns, reduced]);
  useEffect(() => { scale.value = 1; tx.value = 0; ty.value = 0; }, [clue.id, clue.showBack, turns, scale, tx, ty]);

  const closing = useRef(false);
  const close = () => {
    if (menu) return setMenu(null);
    if (related) return setRelated(false);
    if (closing.current) return;
    closing.current = true;
    if (reduced) return onClose();
    scale.value = withTiming(1); tx.value = withTiming(0);
    show.value = withTiming(0, MOTION.zoomOut, () => { runOnJS(onClose)(); });
  };
  const tap = (onCard: boolean) => {
    if (menu || !onCard) return close();
    if (flippable(clue) && !recalled) p.onFlip(clue.id);
  };
  const go = (to: number) => { if (to !== index && to >= 0 && to <= last) onIndex(to); };
  const latest = useRef({ close, tap, go, index });
  useEffect(() => { latest.current = { close, tap, go, index }; });
  const callClose = useCallback(() => latest.current.close(), []);
  const callTap = useCallback((onCard: boolean) => latest.current.tap(onCard), []);
  const callGo = useCallback((to: number) => { settle(to); latest.current.go(to); }, [settle]);
  useAndroidBack(85, true, () => { close(); return true; });
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const key = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as Element | null)?.tagName ?? '')) return;
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      const zoom = { '+': 1.5, '=': 1.5, '-': 1 / 1.5, '0': 0 }[e.key];
      if (step) latest.current.go(latest.current.index + step);
      if (zoom === undefined) return;
      const next = Math.max(1, Math.min(MAX, scale.value * zoom));
      scale.value = withTiming(next);
      if (next === 1) { tx.value = withTiming(0); ty.value = withTiming(0); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [scale, tx, ty]);

  const limit = (v: number, size: number, screen: number) => { 'worklet'; const e = Math.max(0, (size - screen) / 2 + 30); return Math.max(-e, Math.min(e, v)); };
  const home = () => { 'worklet'; scale.value = withTiming(1); tx.value = withTiming(0); ty.value = withTiming(0); };
  const inside = (x: number, y: number) => { 'worklet'; return Math.abs(x - cx) <= seen.w / 2 && Math.abs(y - cy) <= seen.h / 2; };
  const pinch = Gesture.Pinch()
    .onStart(e => { 'worklet'; multi.value = true; held.value = { s: scale.value, x: tx.value, y: ty.value, fx: e.focalX - cx, fy: e.focalY - cy }; })
    .onUpdate(e => {
      'worklet';
      const f = held.value, s = Math.max(0.8, Math.min(MAX, f.s * e.scale)), k = s / f.s;
      scale.value = s;
      tx.value = limit(e.focalX - cx - (f.fx - f.x) * k, seen.w * s, w);
      ty.value = limit(e.focalY - cy - (f.fy - f.y) * k, seen.h * s, h);
    })
    .onEnd(() => { 'worklet'; if (scale.value <= 1.02) home(); });
  const pick = (e: { translationX: number; translationY: number }) => { 'worklet'; axis.value = Math.abs(e.translationY) > Math.abs(e.translationX) ? 2 : 1; start.value = position.value; };
  const pan = Gesture.Pan().maxPointers(1).minDistance(7)
    .onTouchesDown(e => { 'worklet'; if (e.numberOfTouches > 1) multi.value = true; })
    .onStart(() => { 'worklet'; multi.value = false; axis.value = 0; held.value = { s: scale.value, x: tx.value, y: ty.value, fx: 0, fy: 0 }; })
    .onUpdate(e => {
      'worklet';
      if (multi.value) return;
      if (scale.value > 1.02) {
        tx.value = limit(held.value.x + e.translationX, seen.w * scale.value, w);
        ty.value = limit(held.value.y + e.translationY, seen.h * scale.value, h);
        return;
      }
      if (axis.value === 0) {
        // 头一下位移可能是 0，等真动了再定方向
        if (Math.abs(e.translationX) + Math.abs(e.translationY) < 3) return;
        pick(e);
      }
      if (axis.value === 2) ty.value = e.translationY;
      else position.value = rubberPosition(start.value - e.translationX / slot, 0, last);
    })
    .onEnd(e => {
      'worklet';
      if (multi.value || scale.value > 1.02) return;
      if (axis.value === 0) pick(e);
      if (axis.value === 2) {
        if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) runOnJS(callClose)();
        ty.value = withSpring(0, swipeSpring());
        return;
      }
      const to = swipeTarget(Math.round(start.value), e.translationX, e.velocityX, slot / 5, 0, last);
      position.value = withSpring(to, swipeSpring(-e.velocityX / slot));
      runOnJS(callGo)(to);
    })
    .onFinalize((_, ok) => {
      'worklet';
      if (!ok && axis.value === 1) position.value = withSpring(index, swipeSpring());
      if (!ok && axis.value === 2) ty.value = withSpring(0, swipeSpring());
      axis.value = 0;
    });
  const twice = Gesture.Tap().numberOfTaps(2).maxDuration(260).maxDelay(220).maxDistance(16).onEnd((e, ok) => {
    'worklet';
    if (!ok || !inside(e.x, e.y)) return;
    if (scale.value > 1.02) return home();
    // 点到哪就放大哪
    scale.value = withTiming(2);
    tx.value = withTiming(limit(cx - e.x, seen.w * 2, w));
    ty.value = withTiming(limit(cy - e.y, seen.h * 2, h));
  });
  const once = Gesture.Tap().maxDuration(260).maxDistance(7).onEnd((e, ok) => {
    'worklet';
    if (!ok) return;
    if (scale.value > 1.02) home();
    else runOnJS(callTap)(inside(e.x, e.y));
  });

  const veil = useAnimatedStyle(() => ({ opacity: show.value * interpolate(Math.abs(axis.value === 2 ? ty.value : 0), [0, 400], [1, 0.4], Extrapolation.CLAMP) }));
  const fx = from ? from.x + from.w / 2 - w / 2 : 0, fy = from ? from.y + from.h / 2 - cy : 24, fs = from ? from.w / card.width : 1;
  const fly = useAnimatedStyle(() => ({
    opacity: from ? interpolate(show.value, [0, 0.15], [0, 1], Extrapolation.CLAMP) : show.value,
    transform: [{ translateX: (1 - show.value) * fx }, { translateY: (1 - show.value) * fy }, { scale: interpolate(show.value, [0, 1], [fs, 1]) }],
  }));
  const chrome = useAnimatedStyle(() => ({ opacity: show.value * interpolate(scale.value, [1.05, 1.25], [1, 0], Extrapolation.CLAMP) }));

  // ---------- 边上的按钮 ----------
  const rows = recalled ? [] : [
    ...(actions.rows?.(clue) ?? []),
    ...(actions.share?.people.length ? [{ key: 'share', label: '私下给一个人', icon: 'send' as const, onPress: () => setMenu('people') }] : []),
    { key: 'seen', label: clue.seen ? '取消看过' : '标为看过', icon: 'eye' as const, onPress: () => p.onSeen(clue.id) },
    { key: 'rotate', label: '转一下', icon: 're' as const, onPress: () => setTurns(turns + 1) },
    ...(!clue.hasBack && clue.showBack ? [{ key: 'cover', label: '合上这张', icon: 'flip' as const, onPress: () => p.onFlip(clue.id) }] : []),
  ];
  const send = async (person: string) => {
    setSending(true);
    const result = await actions.share!.send(clue.id, person).catch(() => ({ message: '没发出去，再试一次' }));
    setSending(false); setMenu(null); setSaid(result.message);
  };
  const barLeft = Math.min(w / 2 + seen.w / 2 + 36, w - right - 76);
  const barPlace: ViewStyle = tall ? { bottom: 20 + bottom, alignSelf: 'center', flexDirection: 'row' } : { left: barLeft, bottom: 26 + bottom };
  const records = <Records list={actions.records?.(clue.id) ?? []} />;
  const note = actions.onNote && <NoteField key={clue.id} onNote={text => actions.onNote!(clue.id, text)} />;
  const title = p.groupName(clue.group);

  return (
    <WebDialogContainer visible onClose={close} accessibilityLabel={`${title}，第 ${clue.order} 张`} testID="clue-viewer" accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: VEIL }, veil]} />
      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(twice, once))}>
        <View collapsable={false} style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
          <Animated.View style={[StyleSheet.absoluteFill, fly]}>
            {[index - 2, index - 1, index + 1, index + 2, index].map(i => {
              const item = album[i];
              if (!item) return null;
              const size = i === index ? card : sizeOf(item);
              return (
                <Slot key={item.id} i={i} {...{ position, slot, scale, tx, ty, turn, shift }} hidden={docked && i !== index}
                  style={{ left: w / 2 - size.width / 2, top: cy - size.height / 2, ...size }}>
                  <FlipCard clue={item} {...size} active={i === index && !recalled} image={p.image} groupName={p.groupName} onShown={p.onShown}
                    attempt={i === index ? attempt : 0} onFail={() => setFailed(list => [...list, item.id])} />
                </Slot>
              );
            })}
          </Animated.View>
        </View>
      </GestureDetector>

      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, chrome]}>
        <View pointerEvents="box-none" accessibilityLiveRegion="polite" style={[styles.hint, { left: 28 + left, top: 18 + top }]}>
          {said ? <Mark testID="clue-said">{said}</Mark>
            : recalled ? <Mark testID="clue-recalled">主持人收回了这张</Mark>
              : failed.includes(clue.id) ? <TextTap testID="clue-retry" label="图没传过来，再试一次" bold onPress={() => { setFailed(failed.filter(id => id !== clue.id)); setAttempt(attempt + 1); }} />
                : flippable(clue) && !related && <T size={17} dim={2}>{clue.hasBack ? '点卡翻面' : '点一下翻开'}</T>}
        </View>
        {/* 看得见的按钮只有这几个，读屏另给翻面和前后张 */}
        {!docked && (
          <View testID="clue-bar" accessibilityRole="toolbar" accessibilityLabel="这张卡" style={[styles.bar, { backgroundColor: c.sf }, barPlace]}>
            {!recalled && p.onBookmark && <IconButton testID="clue-star" icon={clue.bookmarked ? 'starFill' : 'star'} label={clue.bookmarked ? '取消收藏' : '收藏'} on={!!clue.bookmarked} onPress={() => p.onBookmark?.(clue.id)} />}
            {!recalled && p.onCompare && <IconButton testID="clue-compare" icon="cols" label="并排看" onPress={p.onCompare} />}
            {(actions.records || actions.onNote) && <IconButton testID="clue-related" icon="talk" label="谁提过它" on={related} onPress={() => { setMenu(null); setRelated(!related); }} />}
            {!!rows.length && <IconButton testID="clue-more" icon="more" label="更多" on={!!menu} onPress={() => setMenu(menu ? null : 'more')} />}
          </View>
        )}
        <View style={styles.srOnly}>
          {flippable(clue) && !recalled && <Tap testID="clue-flip" accessibilityLabel={clue.hasBack ? '翻面' : '翻开'} onPress={() => p.onFlip(clue.id)} />}
          {index > 0 && <Tap testID="clue-prev" accessibilityLabel="上一张" onPress={() => go(index - 1)} />}
          {index < last && <Tap testID="clue-next" accessibilityLabel="下一张" onPress={() => go(index + 1)} />}
        </View>
        {menu && (
          <View testID="clue-menu" accessibilityRole="menu" style={[styles.menu, { backgroundColor: c.sf, maxHeight: h - top - bottom - 60 }, tall ? { bottom: 92 + bottom, alignSelf: 'center' } : { right: w - barLeft + 10, bottom: 26 + bottom }]}>
            <ScrollView showsVerticalScrollIndicator={false}>
              {menu === 'more' ? rows.map(row => (
                <Tap key={row.key} testID={`clue-more-${row.key}`} accessibilityRole="menuitem" accessibilityLabel={row.label} style={styles.menuRow}
                  onPress={() => { if (row.key !== 'share') setMenu(null); row.onPress(); }}>
                  <Icon name={row.icon} color={c.fg} /><T size={18}>{row.label}</T>
                </Tap>
              )) : actions.share!.people.map(person => (
                <Tap key={person.key} testID={`clue-share-${person.key}`} accessibilityRole="menuitem" accessibilityLabel={`私下给${person.name}`} disabled={sending} style={styles.menuRow} onPress={() => { void send(person.key); }}>
                  <Face source={person.face} name={person.name} size={38} /><T size={18} lines={1} style={{ flexShrink: 1 }}>{person.name}</T>
                </Tap>
              ))}
            </ScrollView>
          </View>
        )}
        {docked && (
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} pointerEvents="box-none"
            style={[styles.records, { left: left + seen.w + 138, right: 32 + right, top: 84 + top, bottom: 28 + bottom }]}>
            <T song bold size={28} style={{ lineHeight: 40, marginBottom: 8 }}>谁提过这张卡</T>
            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">{records}</ScrollView>
            {note}
          </KeyboardAvoidingView>
        )}
        <View style={[styles.close, { right: 18 + right, top: 18 + top }]}><IconButton testID="clue-close" icon="x" label={related ? '收起' : '关闭'} onPress={close} /></View>
      </Animated.View>
      {!docked && <Panel visible={related} title="谁提过这张卡" onClose={() => setRelated(false)} testID="clue-records" footer={note}>{records}</Panel>}
    </WebDialogContainer>
  );
}

function Slot({ i, position, slot, scale, tx, ty, turn, shift, hidden, style, children }: {
  i: number; position: SharedValue<number>; slot: number; scale: SharedValue<number>; tx: SharedValue<number>; ty: SharedValue<number>;
  turn: SharedValue<number>; shift: SharedValue<number>; hidden: boolean; style: ViewStyle; children: React.ReactNode;
}) {
  const move = useAnimatedStyle(() => {
    const d = i - position.value, far = Math.abs(d), here = Math.max(0, 1 - far);
    // 放大时旁边两张让开，不挡字
    const aside = hidden ? 0 : interpolate(scale.value, [1.05, 1.3], [1, here > 0.5 ? 1 : 0], Extrapolation.CLAMP);
    return {
      opacity: interpolate(far, [0, 1, 1.6], [1, 0.35, 0], Extrapolation.CLAMP) * aside,
      transform: [
        { translateX: d * slot + shift.value + tx.value * here }, { translateY: ty.value * here },
        { scale: interpolate(far, [0, 1], [1, 0.633], Extrapolation.CLAMP) * (1 + (scale.value - 1) * here) }, { rotate: `${turn.value * here}deg` },
      ],
    };
  }, [hidden, i, slot]);
  return <Animated.View style={[styles.abs, style, move]}>{children}</Animated.View>;
}

function Records({ list }: { list: readonly ClueRecord[] }) {
  const { c } = useV3();
  if (!list.length) return <T song size={20} dim={2} style={{ paddingVertical: 16 }}>还没人提过</T>;
  return list.map(r => {
    const body = (
      <>
        <Face source={r.who.face} name={r.who.name} size={44} />
        <View style={{ flex: 1 }}>
          <T song size={20} style={{ lineHeight: 32 }}>{r.text}</T>
          <T size={14} dim={2} style={{ marginTop: 2 }}>{r.from}</T>
        </View>
      </>
    );
    const style = [styles.record, { borderColor: c.ln }];
    // 去不了原处的只是一行字，不画成停用的按钮
    return r.onPress
      ? <Tap key={r.key} testID={`record-${r.key}`} accessibilityLabel={`${r.who.name}，${r.text}，${r.from}`} accessibilityHint="去原处看" onPress={r.onPress} style={style}>{body}</Tap>
      : <View key={r.key} testID={`record-${r.key}`} style={style}>{body}</View>;
  });
}

/** 某个人的笔记抽屉，时间线点人名打开。 */
export function PersonNotes({ name, notes, onNote, onClose }: { name: string; notes: readonly { id: string; text: string; phaseTitle?: string | null }[]; onNote: (text: string) => boolean; onClose: () => void }) {
  const { c } = useV3();
  return (
    <Panel visible title={`${name}的笔记`} onClose={onClose} testID="person-notes" footer={<NoteField label="记一条" onNote={onNote} />}>
      {notes.length ? notes.map(note => (
        <View key={note.id} style={[styles.record, { borderColor: c.ln, flexDirection: 'column', gap: 2 }]}>
          <T song size={20} style={{ lineHeight: 32 }}>{note.text}</T>
          {!!note.phaseTitle && <T size={14} dim={2}>{note.phaseTitle}</T>}
        </View>
      )) : <T song size={20} dim={2} style={{ paddingVertical: 16 }}>还没记过</T>}
    </Panel>
  );
}

function NoteField({ onNote, label = '给这张卡记一笔' }: { onNote: (text: string) => boolean; label?: string }) {
  const { c } = useV3();
  const [draft, setDraft] = useState('');
  const text = draft.trim();
  return (
    <View style={[styles.note, { backgroundColor: c.bg, borderColor: c.ln }]}>
      <Field testID="clue-note" multiline value={draft} onChangeText={setDraft} placeholder={label} accessibilityLabel={label} style={{ minHeight: 62, maxHeight: 140, paddingVertical: 19 }} />
      {!!text && <TextTap testID="clue-note-save" label="记下" bold onPress={() => { if (onNote(text)) setDraft(''); }} />}
    </View>
  );
}

// ---------- 并排（t26） ----------
/** 两张都放到最大，各自翻面、放大、拖着看。左右排还是上下排，哪种卡更大用哪种。 */
export function ClueCompare({ pair, onSwap, onClose, ...p }: CardShared & { pair: readonly [Clue, Clue]; onSwap: (side: 0 | 1) => void; onClose: () => void }) {
  const { w, h, top, bottom, left, right } = useV3();
  useAndroidBack(85, true, () => { onClose(); return true; });
  const fit = (box: { w: number; h: number }) => pair.map(clue => Math.min(box.h, box.w / ratioOf(clue)));
  const area = (heights: number[]) => heights.reduce((sum, height, i) => sum + height * height * ratioOf(pair[i]!), 0);
  const W = w - left - right - 64, H = h - top - bottom;
  const row = { w: (W - 28) / 2, h: H - 112 }, stack = { w: W - 60, h: (H - 40) / 2 - 62 };
  const column = area(fit(stack)) > area(fit(row)), box = column ? stack : row, heights = fit(box);
  return (
    <WebDialogContainer visible onClose={onClose} accessibilityLabel="并排看两张卡" testID="clue-pair" accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 50, backgroundColor: '#121916' }]}>
      <Pressable accessibilityLabel="关闭并排" onPress={onClose} style={StyleSheet.absoluteFill} />
      <View pointerEvents="box-none" style={[styles.pair, { paddingTop: 24 + top, paddingBottom: bottom, paddingLeft: 32 + left, paddingRight: 32 + right, flexDirection: column ? 'column' : 'row', gap: column ? 6 : 28 }]}>
        {pair.map((clue, i) => (
          <View key={clue.id} pointerEvents="box-none" style={{ alignItems: 'center', justifyContent: 'center', width: box.w }}>
            <Pane {...p} clue={clue} height={heights[i]!} box={{ w: box.w, h: Math.min(box.h, Math.max(...heights) * 1.25) }} />
            <TextTap testID={`clue-swap-${i}`} label="换一张" accessibilityLabel={`换掉${i ? '第二' : '第一'}张`} onPress={() => onSwap(i as 0 | 1)} />
          </View>
        ))}
      </View>
      <View style={[styles.close, { right: 4 + right, top: 8 + top }]}><IconButton testID="clue-pair-close" icon="x" label="关闭并排" onPress={onClose} /></View>
    </WebDialogContainer>
  );
}

function Pane({ clue, height, box, ...p }: CardShared & { clue: Clue; height: number; box: { w: number; h: number } }) {
  const width = height * ratioOf(clue);
  const scale = useSharedValue(1), x = useSharedValue(0), y = useSharedValue(0), held = useSharedValue({ s: 1, x: 0, y: 0 });
  useEffect(() => { scale.value = 1; x.value = 0; y.value = 0; }, [clue.showBack, scale, x, y]);
  const flip = () => { if (flippable(clue)) p.onFlip(clue.id); };
  const limit = (v: number, size: number, max: number) => { 'worklet'; const e = Math.max(0, (size - max) / 2); return Math.max(-e, Math.min(e, v)); };
  const place = (s: number, nx: number, ny: number) => { 'worklet'; scale.value = s; x.value = limit(nx, width * s, box.w); y.value = limit(ny, height * s, box.h); };
  const home = () => { 'worklet'; scale.value = withTiming(1); x.value = withTiming(0); y.value = withTiming(0); };
  const hold = () => { 'worklet'; held.value = { s: scale.value, x: x.value, y: y.value }; };
  const pinch = Gesture.Pinch().onStart(hold)
    .onUpdate(e => { 'worklet'; const s = Math.max(1, Math.min(MAX, held.value.s * e.scale)), k = s / held.value.s; place(s, held.value.x * k, held.value.y * k); });
  const pan = Gesture.Pan().maxPointers(1).minDistance(7).onStart(hold)
    .onUpdate(e => { 'worklet'; if (scale.value > 1.02) place(scale.value, held.value.x + e.translationX, held.value.y + e.translationY); });
  const twice = Gesture.Tap().numberOfTaps(2).maxDelay(220).onEnd((e, ok) => {
    'worklet';
    if (!ok) return;
    if (scale.value > 1.02) return home();
    scale.value = withTiming(2);
    x.value = withTiming(limit(width / 2 - (e.x - (box.w - width) / 2), width * 2, box.w));
    y.value = withTiming(limit(height / 2 - (e.y - (box.h - height) / 2), height * 2, box.h));
  });
  const once = Gesture.Tap().maxDuration(260).maxDistance(7).onEnd((_, ok) => { 'worklet'; if (!ok) return; if (scale.value > 1.02) home(); else runOnJS(flip)(); });
  const zoom = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));
  return (
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(twice, once))}>
      <View collapsable={false} accessible accessibilityRole="button" accessibilityLabel={`${p.groupName(clue.group)}，第 ${clue.order} 张${flippable(clue) ? '，点一下翻面' : ''}`}
        onAccessibilityTap={flip} style={[styles.pane, { width: box.w, height: box.h }]}>
        <Animated.View style={zoom}><FlipCard clue={clue} width={width} height={height} active image={p.image} groupName={p.groupName} onShown={p.onShown} /></Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  shadow: { borderRadius: 16, boxShadow: '0 24px 60px rgba(0,0,0,.45)' },
  hint: { position: 'absolute', minHeight: 46, justifyContent: 'center' },
  close: { position: 'absolute' },
  bar: { position: 'absolute', padding: 6, gap: 2, borderRadius: 18, boxShadow: '0 10px 30px rgba(0,0,0,.35)' },
  menu: { position: 'absolute', width: 270, paddingVertical: 8, borderRadius: 20, boxShadow: '0 20px 50px rgba(0,0,0,.45)' },
  menuRow: { minHeight: 58, paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', gap: 16 },
  records: { position: 'absolute' },
  record: { flexDirection: 'row', gap: 16, paddingVertical: 16, borderBottomWidth: 1 },
  note: { flexDirection: 'row', alignItems: 'center', borderRadius: 16, borderWidth: 1, paddingHorizontal: 6, marginTop: 14 },
  pair: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  pane: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderRadius: 14 },
  srOnly: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
});
