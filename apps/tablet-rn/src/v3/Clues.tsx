import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, ScrollView, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withDecay, withDelay, withTiming, type SharedValue } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { extractClueFacets } from '../utils/clueIndex';
import { Frame, type FrameProps } from '../v2/Frame';
import { MOTION } from '../v2/motion';
import { ClueFace, ClueThumb, COVER, type Box } from './ClueFace';
import { evenRatios, fan, found, NO_FILTER, ownerText, ratioOf, sections, sideOf, type Clue, type ClueFilter } from './clueLayout';
import { ClueCompare, ClueViewer, type CardShared, type ClueActions } from './ClueViewer';
import { Face, Icon, IconButton, Mark, T, Tap, TextTap } from './kit';
import { Field } from './ReaderTools';
import { MARK, useV3 } from './theme';

export interface CluesProps extends CardShared {
  frame: Omit<FrameProps, 'section'>;
  /** 只放现在能看的卡，已经排好次序 */
  clues: readonly Clue[];
  /** 全部分组，按次序。paused 是整组都还不能看 */
  groups: readonly { key: string; paused: boolean }[];
  /** 搜的字在不在这张卡上 */
  matches: (clue: Clue, query: string) => boolean;
  /** 同桌的人，给「某个人的」用 */
  people?: readonly { name: string; face: ImageSource | null }[];
  layout: 'fan' | 'grid';
  onLayout: (layout: 'fan' | 'grid') => void;
  onSeen: (id: string) => void;
  onBookmark?: (id: string) => void;
  /** 放大或并排打开、关上 */
  onViewer?: (open: boolean) => void;
  /** 从对话等处点过来要直接放大的那张，放大后调 onOpened */
  openId?: string | null;
  onOpened?: () => void;
  actions?: ClueActions;
  /** 一句提示，如「主持人发来 2 张线索」，过一会儿由外面收掉 */
  tip?: string | null;
  loading?: boolean;
  status?: React.ReactNode;
  /** 设置、座位这类整屏弹窗 */
  overlay?: React.ReactNode;
}

/** 查，线索（t20 到 t26、t55）。换局、换角色时外面换 key，这里的状态就全部重来。 */
export function Clues(p: CluesProps) {
  const { main, w, h, tall } = useV3();
  const { clues, groups, layout, onViewer, openId, onOpened, groupName } = p;
  const [group, setGroup] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const [zoom, setZoom] = useState<{ album: readonly Clue[]; index: number; from: Box | null } | null>(null);
  /** 并排的左右两张，空着的那边等人点 */
  const [pair, setPair] = useState<readonly [string | null, string | null] | null>(null);

  const byId = useMemo(() => new Map(clues.map(clue => [clue.id, clue])), [clues]);
  const live = groups.filter(g => !g.paused && clues.some(clue => clue.group === g.key));
  const active = live.find(g => g.key === group)?.key ?? live[0]?.key ?? '';
  const inGroup = useMemo(() => clues.filter(clue => clue.group === active), [clues, active]);
  const even = useMemo(() => evenRatios(clues), [clues]);
  const hits = useMemo(() => finding ? even.filter(clue => found(clue, filter, p.matches)) : [], [even, filter, finding, p.matches]);
  // 看着的卡被收回时还留着打开那一刻的样子，不突然跳走
  const album = useMemo(() => zoom?.album.map(clue => byId.get(clue.id) ?? clue) ?? [], [zoom, byId]);
  const [one, two] = [pair?.[0] ? byId.get(pair[0]) : undefined, pair?.[1] ? byId.get(pair[1]) : undefined];
  const pinned = pair && !(one && two) ? one ?? two : undefined;
  useEffect(() => { if (pair && !one && !two) setPair(null); }, [pair, one, two]);

  const viewing = !!zoom || !!(one && two);
  useEffect(() => { onViewer?.(viewing); }, [viewing, onViewer]);
  useEffect(() => {
    if (!openId) return;
    const target = byId.get(openId);
    if (target) { setPair(null); setGroup(target.group); setZoom({ album: clues, index: clues.indexOf(target), from: null }); }
    onOpened?.();
  }, [openId, byId, clues, onOpened]);

  const stopFinding = () => { Keyboard.dismiss(); setFinding(false); setFilter(NO_FILTER); };
  useAndroidBack(45, !!pinned, () => { setPair(null); return true; });
  useAndroidBack(40, finding && !viewing, () => { stopFinding(); return true; });

  const list = finding ? hits : layout === 'fan' ? inGroup : null;
  const parts = useMemo(() => sections(even, groups.filter(g => !g.paused).map(g => g.key)), [even, groups]);
  const open = useCallback((clue: Clue, from: Box | null) => {
    Keyboard.dismiss();
    if (pinned) {
      if (clue.id !== pinned.id) setPair(pair?.[0] === pinned.id ? [pinned.id, clue.id] : [clue.id, pinned.id]);
      return;
    }
    const shown = list ?? parts.flatMap(part => part.clues);
    setZoom({ album: shown, index: Math.max(0, shown.findIndex(x => x.id === clue.id)), from });
  }, [list, pair, parts, pinned]);
  const step = useCallback((by: number) => {
    const at = live.findIndex(g => g.key === active), next = live[(at + by + live.length) % live.length];
    if (next) setGroup(next.key);
  }, [active, live]);

  const shared = { image: p.image, groupName, onFlip: p.onFlip, onShown: p.onShown };
  const current = zoom ? album[zoom.index] : undefined;
  return (
    <Frame {...p.frame} fit section="cards"
      tools={clues.length > 0 && <>
        <IconButton testID="clues-find" icon="find" label="找线索" on={finding} onPress={() => { if (finding) stopFinding(); else setFinding(true); }} />
        <IconButton testID="clues-layout" icon="grid" label="全部铺开" on={!finding && layout === 'grid'}
          onPress={() => { if (finding) stopFinding(); if (!finding || layout === 'fan') p.onLayout(layout === 'fan' ? 'grid' : 'fan'); }} />
      </>}
      overlay={<>
        {pinned && (
          <View pointerEvents="box-none" style={[styles.pick, layout === 'fan' && !finding ? { top: main.top + 8 } : { bottom: h - main.top - main.height + 20 }]}>
            <Pinned clue={pinned} image={p.image} label={groupName(pinned.group)} onCancel={() => setPair(null)} />
          </View>
        )}
        {p.status}
        {current && zoom && (
          <ClueViewer {...shared} album={album} index={zoom.index} from={zoom.from} recalled={!byId.has(current.id)} actions={p.actions}
            onIndex={index => setZoom({ ...zoom, index, from: null })} onClose={() => { setZoom(null); if (!finding && byId.has(current.id)) setGroup(current.group); }}
            onSeen={p.onSeen} onBookmark={p.onBookmark} onCompare={clues.length > 1 ? () => { setZoom(null); setPair([current.id, null]); } : undefined} />
        )}
        {one && two && <ClueCompare {...shared} pair={[one, two]} onClose={() => setPair(null)} onSwap={side => setPair(side ? [one.id, null] : [null, two.id])} />}
        {!!p.tip && <View pointerEvents="none" accessibilityLiveRegion="polite" style={[styles.tip, { top: main.top + 20 }]}><Mark testID="clues-tip">{p.tip}</Mark></View>}
        {p.overlay}
      </>}>
      {!clues.length ? <View style={styles.none}><T song size={24}>{p.loading ? '正在拿线索' : '还没有线索'}</T></View>
        : finding ? <Find {...p} hits={hits} filter={filter} onFilter={setFilter} onOpen={open} onClose={stopFinding} pinned={pinned?.id} />
          : layout === 'grid' ? <Spread parts={parts} image={p.image} groupName={groupName} onOpen={open} pinned={pinned?.id} start={active} />
            : <>
              <Hand key={active} clues={inGroup} box={{ width: w - main.left - (tall ? 48 : 40), height: main.height - PILES - 8 }} image={p.image} groupName={groupName} onOpen={open} onStep={step} pinned={pinned?.id} />
              <Piles clues={clues} groups={groups} active={active} image={p.image} groupName={groupName} onPick={setGroup} />
            </>}
    </Frame>
  );
}

function Pinned({ clue, image, label, onCancel }: { clue: Clue; image: CardShared['image']; label: string; onCancel: () => void }) {
  const { c } = useV3();
  const height = 58, width = Math.min(90, height * ratioOf(clue));
  return (
    <View testID="clue-pinned" style={[styles.pinned, { backgroundColor: c.sf }]}>
      <View style={{ width, height }}><ClueFace clue={clue} side={sideOf(clue, clue.showBack)} size="thumb" width={width} image={image} label={label} radius={5} /></View>
      <T song bold size={19}>再点一张并排</T>
      <TextTap testID="clue-pinned-cancel" label="算了" onPress={onCancel} />
    </View>
  );
}

// ---------- 摊开的一叠（t20） ----------
type CardList = Pick<CardShared, 'image' | 'groupName'> & { onOpen: (clue: Clue, from: Box | null) => void; pinned?: string };

/** 摊成一把，左右拨。对话里一起翻卡也用它。 */
export function Hand({ clues, box, onStep, image, groupName, onOpen, pinned }: CardList & { clues: readonly Clue[]; box: { width: number; height: number }; onStep: (by: number) => void }) {
  const { height, spots, max, overlap } = fan(clues.map(ratioOf), box, useV3().tall);
  const offset = useSharedValue(0), start = useSharedValue(0);
  useEffect(() => { offset.value = Math.min(offset.value, max); }, [max, offset]);
  // 拨到头再拨就换到旁边那一叠；一屏放得下的，左右一划就换
  const swipe = Gesture.Pan().activeOffsetX([-12, 12]).failOffsetY([-30, 30])
    .onStart(() => { 'worklet'; cancelAnimation(offset); start.value = offset.value; })
    .onUpdate(e => { 'worklet'; const raw = start.value - e.translationX; offset.value = raw < 0 ? raw * 0.35 : raw > max ? max + (raw - max) * 0.35 : raw; })
    .onEnd(e => {
      'worklet';
      const raw = start.value - e.translationX;
      if (raw < -80 || raw > max + 80) runOnJS(onStep)(raw < 0 ? -1 : 1);
      offset.value = raw < 0 || raw > max ? withTiming(raw < 0 ? 0 : max, MOTION.deal) : withDecay({ velocity: -e.velocityX, clamp: [0, max] });
    });
  return (
    <GestureDetector gesture={swipe}>
      <View testID="clues-hand" collapsable={false} style={[styles.hand, { height: box.height }]}>
        {clues.map((clue, k) => (
          <Dealt key={clue.id} k={k} {...spots[k]!} h={height} half={box.width / 2} offset={offset} tilt={overlap ? null : TILT[k % 4]!}>
            <ClueThumb clue={clue} height={height} image={image} groupName={groupName(clue.group)} shown={spots[k]!.shown} ring={clue.id === pinned} onOpen={onOpen} />
          </Dealt>
        ))}
      </View>
    </GestureDetector>
  );
}
const TILT = [-2, 1.5, 1, -1.5];

/** 发牌：一张接一张从下面转正落位，之后跟着手指左右走。 */
function Dealt({ k, x, y, w, h, half, offset, tilt, children }: { k: number; x: number; y: number; w: number; h: number; half: number; offset: SharedValue<number>; tilt: number | null; children: React.ReactNode }) {
  const { reduced } = useV3();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { p.value = reduced ? 1 : withDelay(Math.min(k, 8) * 35, withTiming(1, MOTION.deal)); }, [p, reduced, k]);
  const style = useAnimatedStyle(() => {
    const at = x - offset.value, u = Math.max(-1.6, Math.min(1.6, at / half));
    return {
      opacity: p.value,
      transform: [{ translateX: at }, { translateY: y + (tilt === null ? u * u * 28 - 8 : 0) + (1 - p.value) * 90 }, { rotate: `${(tilt ?? u * 6.4) * p.value}deg` }],
    };
  }, [x, y, half, tilt]);
  return <Animated.View style={[styles.card, { marginLeft: -w / 2, marginTop: -h / 2 }, style]}>{children}</Animated.View>;
}

// ---------- 一叠叠 ----------
const PILES = 166;
function Piles({ clues, groups, active, image, groupName, onPick }: Pick<CluesProps, 'clues' | 'groups' | 'image' | 'groupName'> & { active: string; onPick: (key: string) => void }) {
  const { c, main, reduced } = useV3();
  const strip = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const spots = useRef(new Map<string, number>());
  const center = useCallback((animated: boolean) => {
    const x = spots.current.get(active);
    if (x !== undefined) strip.current?.scrollTo({ x: Math.max(0, x + 48 - main.width / 2), animated });
  }, [active, main.width]);
  useEffect(() => { center(!reduced); }, [center, reduced]);
  return (
    <ScrollView ref={strip} testID="clues-piles" accessibilityRole="tablist" horizontal showsHorizontalScrollIndicator={false} style={[styles.piles, { borderColor: c.ln }]} contentContainerStyle={{ gap: 26, paddingHorizontal: 32, paddingTop: 18 }}>
      {groups.map(({ key, paused }) => {
        const inside = clues.filter(clue => clue.group === key), topCard = inside[0], on = key === active, fresh = inside.some(clue => clue.fresh);
        const off = paused || !topCard;
        return (
          <Tap key={key} testID={`pile-${key}`} accessibilityRole="tab" disabled={off} accessibilityState={{ selected: on, disabled: off }} style={styles.pile}
            accessibilityLabel={`${groupName(key)}，${off ? '还不能看' : `${inside.length} 张`}${fresh ? '，有新来的' : ''}`}
            onLayout={e => { spots.current.set(key, e.nativeEvent.layout.x); if (on) center(false); }} onPress={() => onPick(key)}>
            <View style={styles.stack}>
              {inside.length > 2 && <View style={[styles.under, { transform: [{ rotate: '-6deg' }] }]} />}
              {inside.length > 1 && <View style={[styles.under, { transform: [{ rotate: '5deg' }] }]} />}
              <View style={[styles.under, on && { boxShadow: `0 0 0 4px ${c.bg}, 0 0 0 6px ${MARK}` }]}>
                {topCard && <ClueFace clue={topCard} side={sideOf(topCard, topCard.showBack)} size="thumb" width={62} image={image} label="" radius={5} />}
              </View>
            </View>
            <View style={styles.pileName}>
              {fresh && <View testID={`pile-fresh-${key}`} style={styles.dot} />}
              <T size={14} lines={1} bold={on} dim={on ? undefined : 2} style={{ flexShrink: 1 }}>{groupName(key)}</T>
            </View>
          </Tap>
        );
      })}
    </ScrollView>
  );
}

// ---------- 全部铺开（t21、t55） ----------
function Spread({ parts, image, groupName, onOpen, pinned, start }: CardList & { parts: ReturnType<typeof sections>; start: string }) {
  const { main } = useV3();
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const target = useRef<string | null>(start);
  const [size, setSize] = useState(1);
  const pinch = Gesture.Pinch().onEnd(e => { 'worklet'; runOnJS(setSize)(Math.max(0.7, Math.min(1.8, size * e.scale))); });
  return (
    <GestureDetector gesture={pinch}>
      <ScrollView ref={list} testID="clues-spread" showsVerticalScrollIndicator={false} onScrollBeginDrag={() => { target.current = null; }} contentContainerStyle={{ paddingHorizontal: 32, paddingTop: 6, paddingBottom: 32 }}>
        {parts.map(({ key, group, owner, clues }) => {
          const wide = clues.some(clue => clue.ratio > 1);
          const height = (wide ? 156 : 222) * (owner?.mine ? 1.6 : 1) * size;
          return (
            <View key={key} testID={`spread-${key}`} style={{ marginBottom: 26 }} onLayout={e => {
              // 从哪一叠过来的，就从哪一组开始看
              if (target.current === group) { target.current = null; list.current?.scrollTo({ y: e.nativeEvent.layout.y, animated: false }); }
            }}>
              <View style={styles.title}>
                {owner && !owner.mine && <Face source={owner.face} name={owner.name} size={36} />}
                <T song bold size={21} lines={2} style={{ flexShrink: 1, lineHeight: 34 }}>{owner ? `${ownerText(owner)}${groupName(group)}` : groupName(group)}</T>
              </View>
              <View style={styles.wrap}>
                {clues.map(clue => <ClueThumb key={clue.id} clue={clue} height={Math.min(height, (main.width - 64) / ratioOf(clue))} image={image} groupName={groupName(group)} label="没翻过"
                  plain={!!owner} faded={!!owner && !owner.mine} ring={clue.id === pinned} onOpen={onOpen} />)}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </GestureDetector>
  );
}

// ---------- 找线索（t22） ----------
function Find({ clues, people = [], hits, filter, onFilter, onOpen, onClose, image, groupName, pinned }: CluesProps & CardList & { hits: readonly Clue[]; filter: ClueFilter; onFilter: (filter: ClueFilter) => void; onClose: () => void }) {
  const { c, main } = useV3();
  const [typing, setTyping] = useState(false);
  const facets = useMemo(() => extractClueFacets(clues), [clues]);
  const set = (patch: Partial<ClueFilter>) => onFilter({ ...filter, ...patch });
  const has = (test: Partial<ClueFilter>) => clues.some(clue => found(clue, { ...NO_FILTER, ...test }, () => true));
  const chip = (key: string, label: string, on: boolean, patch: Partial<ClueFilter>) => (
    <Tap key={key} testID={`find-${key}`} accessibilityLabel={`只看${label}`} accessibilityState={{ selected: on }} onPress={() => set(patch)} hitSlop={{ top: 4, bottom: 4 }}
      style={[styles.chip, { borderColor: on ? c.btn : c.ln2 }, on && { backgroundColor: c.btn }]}><T bold={on} style={on && { color: c.btnf }}>{label}</T></Tap>
  );
  // 有头像的用头像，组名里写着、但不在桌上的人用字
  const faces = people.filter(person => has({ person: person.name }));
  const names = facets.persons.filter(name => !people.some(person => person.name === name));
  const inner = main.width - 64, gap = 22, cols = Math.max(2, Math.floor((inner + gap) / (236 + gap))), width = Math.min(236, Math.floor((inner - gap * (cols - 1)) / cols));
  return (
    <View testID="clues-finding" style={{ flex: 1, paddingTop: 6 }}>
      <View style={{ paddingHorizontal: 32 }}>
        <View style={[styles.field, { backgroundColor: c.sf, borderColor: typing ? MARK : c.ln }]}>
          <Icon name="find" color={c.fg2} />
          <Field testID="find-input" autoFocus value={filter.query} onChangeText={query => set({ query })} onFocusChange={setTyping} placeholder="搜卡上的字" accessibilityLabel="搜卡上的字" returnKeyType="search" autoCorrect={false} focusRingColor="transparent" style={{ height: 62, fontSize: 20 }} />
          <IconButton testID="find-close" icon="x" label="收起搜索" onPress={onClose} />
        </View>
        <View style={[styles.wrap, { gap: 12, alignItems: 'center', marginTop: 18, marginBottom: 18 }]}>
          {chip('new', '没翻过', filter.read === 'new', { read: filter.read === 'new' ? null : 'new' })}
          {chip('opened', '翻过的', filter.read === 'opened', { read: filter.read === 'opened' ? null : 'opened' })}
          {(filter.marked || has({ marked: true })) && chip('marked', '收藏的', filter.marked, { marked: !filter.marked })}
          {has({ mine: true }) && chip('mine', '我的', filter.mine, { mine: !filter.mine })}
          {facets.rounds.map(round => chip(round, round, filter.round === round, { round: filter.round === round ? null : round }))}
          {names.map(name => chip(name, name, filter.person === name, { person: filter.person === name ? null : name }))}
          {faces.map(({ name, face }) => {
            const on = filter.person === name;
            return (
              <Tap key={name} testID={`find-${name}`} accessibilityLabel={`只看${name}的`} accessibilityState={{ selected: on }} onPress={() => set({ person: on ? null : name })}
                style={[{ borderRadius: 23 }, on && { boxShadow: `0 0 0 3px ${c.bg}, 0 0 0 5px ${MARK}` }]}><Face source={face} name={name} size={46} /></Tap>
            );
          })}
        </View>
      </View>
      <FlatList key={cols} data={hits as Clue[]} numColumns={cols} keyExtractor={clue => clue.id} extraData={pinned} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        columnWrapperStyle={{ gap }} contentContainerStyle={{ gap: 24, paddingHorizontal: 32, paddingTop: 10, paddingBottom: 32 }}
        ListEmptyComponent={<View style={{ paddingTop: 40, gap: 6, alignItems: 'flex-start' }}><T song size={24}>没有这样的卡</T><View style={{ marginLeft: -10 }}><TextTap testID="find-clear" label="看全部" bold onPress={() => onFilter(NO_FILTER)} /></View></View>}
        renderItem={({ item }) => (
          <View style={{ width }}>
            <ClueThumb clue={item} height={width / ratioOf(item)} image={image} groupName={groupName(item.group)} label="没翻过" ring={item.id === pinned} onOpen={onOpen} />
            <T dim={2} lines={1} style={{ marginTop: 12 }}>{groupName(item.group)}</T>
          </View>
        )} />
    </View>
  );
}

const styles = StyleSheet.create({
  none: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  tip: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 70 },
  pick: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 20 },
  pinned: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 8, paddingRight: 12, borderRadius: 18, boxShadow: '0 10px 30px rgba(0,0,0,.4)' },
  hand: { overflow: 'hidden' },
  card: { position: 'absolute', left: '50%', top: '50%' },
  piles: { position: 'absolute', left: 0, right: 0, bottom: 0, height: PILES, borderTopWidth: 1 },
  pile: { width: 96, height: 140, alignItems: 'center', gap: 13 },
  stack: { width: 62, height: 86 },
  under: { ...StyleSheet.absoluteFill, borderRadius: 5, backgroundColor: COVER, boxShadow: '0 3px 9px rgba(0,0,0,.4)' },
  pileName: { maxWidth: 112, flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: MARK },
  title: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  field: { height: 64, flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 20, paddingRight: 8, borderRadius: 16, borderWidth: 1 },
  chip: { height: 46, paddingHorizontal: 18, borderRadius: 14, borderWidth: 1.5, justifyContent: 'center' },
});
