import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS, useAnimatedStyle, useSharedValue, withDecay, withDelay, withRepeat, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { PageErrorBoundary } from '../components/PageErrorBoundary';
import { toggleButtonA11y } from '../components/webAria';
import { extractClueFacets, matchesClueFacets, type ClueFilterCriteria } from '../utils/clueIndex';
import { ClueThumb, faceRatio, type CardNode, type ClueImage, type V2Clue } from './ClueCard';
import { ClueCompare, ClueZoom, type Box, type ClueZoomCardActions } from './ClueZoom';
import { FadeMask } from './FadeMask';
import { Frame, type FrameProps } from './Frame';
import { FAN_STATIC_MAX, slidingFan, slidingSlot, staticFan, type FanSlot } from './fanLayout';
import { Icon, IconButton, Rise, ScreenHeading, Tabs, TextButton, Toast, V2Pressable, V2TextInput } from './kit';
import { MOTION } from './motion';
import { SONG, mix, useV2 } from './theme';

export type ClueFilter = 'all' | 'new' | 'opened';
const FILTERS = [['all', '全部'], ['new', '没翻开过'], ['opened', '已翻开过']] as const;

export interface CluesViewProps {
  frame: Omit<FrameProps, 'section'>;
  /** 只放能看的卡（isAvailable），已按 orderCards 排好 */
  clues: readonly V2Clue[];
  /** 全部分组，次序即横条次序。paused 是整组都还不能看 */
  groups: readonly { key: string; paused: boolean }[];
  /** 组名的显示写法（groupLabel） */
  groupName: (group: string) => string;
  image: ClueImage;
  /** 搜索是否命中（matchesClue） */
  matches: (clue: V2Clue, query: string) => boolean;
  layout: 'fan' | 'grid';
  onLayout: (layout: 'fan' | 'grid') => void;
  onFlip: (id: string) => void;
  onToggleSeen: (id: string) => void;
  onToggleBookmark?: (id: string) => void;
  onShown: (id: string) => void;
  /** 放大或并排打开、关闭（setCardViewerOpen + toggleImmersive） */
  onViewer: (open: boolean) => void;
  /** 换局、换角色时变（comparisonScope），变了就关掉放大和并排 */
  scope: string;
  /** 从对话等处点过来要直接放大的卡（pendingFocusCardId） */
  openId: string | null;
  onOpened: () => void;
  /** 「主持人发来 N 张线索」 */
  toast: string | null;
  /** 卡片大图操作栏与相关记录绑定 */
  cardActions?: ClueZoomCardActions;
}

export function CluesView(p: CluesViewProps) {
  const { c, w, h, s, tall, dt, db, dl, dr } = useV2();
  const { clues: rawClues, groups, groupName, matches, layout, onViewer, openId, onOpened, scope } = p;
  const clues = useMemo<readonly V2Clue[]>(() => {
    const byGroup = new Map<string, V2Clue[]>();
    for (const clue of rawClues) {
      const list = byGroup.get(clue.group);
      if (list) list.push(clue);
      else byGroup.set(clue.group, [clue]);
    }
    const assigned = new Map<string, number>();
    for (const list of byGroup.values()) {
      const seenOrders = new Set<number>();
      let needsFallbackIndex = false;
      for (const item of list) {
        const num = item.coverNumber ?? item.order;
        if (!Number.isFinite(num) || num <= 0 || seenOrders.has(num)) {
          needsFallbackIndex = true;
          break;
        }
        seenOrders.add(num);
      }
      if (needsFallbackIndex) {
        list.forEach((item, idx) => assigned.set(item.id, idx + 1));
      }
    }
    if (assigned.size === 0) return rawClues;
    return rawClues.map(clue => {
      const fallback = assigned.get(clue.id);
      return fallback !== undefined ? { ...clue, coverNumber: fallback } : clue;
    });
  }, [rawClues]);
  const [filter, setFilter] = useState<ClueFilter>('all');
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [selectedRound, setSelectedRound] = useState<string | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [group, setGroup] = useState<string | null>(null);
  const [zoom, setZoom] = useState<{ ids: string[]; snapshots: ReadonlyMap<string, V2Clue>; index: number; from: Box | null } | null>(null);
  const [pair, setPair] = useState<{ first: string; second?: string } | null>(null);
  const [filterHeight, setFilterHeight] = useState(46);
  const byId = useMemo(() => new Map(clues.map((clue, i) => [clue.id, { clue, at: i + 1 }])), [clues]);
  const facets = useMemo(() => extractClueFacets(clues), [clues]);
  const hasFacets = facets.rounds.length > 0 || facets.persons.length > 0;
  const activeRound = selectedRound && facets.rounds.includes(selectedRound) ? selectedRound : null;
  const activePerson = selectedPerson && facets.persons.includes(selectedPerson) ? selectedPerson : null;
  const criteria = useMemo<ClueFilterCriteria>(() => ({
    read: filter, bookmarkedOnly, round: activeRound, person: activePerson, query,
  }), [filter, bookmarkedOnly, activeRound, activePerson, query]);
  const hits = useMemo(() => clues.filter(clue =>
    matchesClueFacets(clue, criteria, q => matches(clue, q))), [clues, criteria, matches]);
  const live = groups.filter(g => !g.paused);
  const active = live.some(g => g.key === group) ? group! : live[0]?.key ?? '';
  const inGroup = useMemo(() => hits.filter(clue => clue.group === active), [hits, active]);
  const first = pair ? byId.get(pair.first)?.clue : undefined;
  const second = pair?.second ? byId.get(pair.second)?.clue : undefined;
  const picking = !!first && !second;

  useEffect(() => {
    setZoom(null); setPair(null);
    setFilter('all'); setBookmarkedOnly(false); setSelectedRound(null); setSelectedPerson(null); setQuery('');
  }, [scope]);
  useEffect(() => { if (pair && (!first || (pair.second && !second))) setPair(null); }, [pair, first, second]);
  const zoomId = zoom?.ids[zoom.index];
  const zoomAlbum = useMemo<V2Clue[]>(() => {
    if (!zoom) return [];
    if (p.cardActions) {
      return zoom.ids
        .map(id => byId.get(id)?.clue ?? zoom.snapshots.get(id))
        .filter((item): item is V2Clue => Boolean(item));
    }
    return zoom.ids
      .filter(id => byId.has(id))
      .map(id => byId.get(id)!.clue);
  }, [zoom, byId, p.cardActions]);
  const zoomIds = useMemo(() => zoomAlbum.map(item => item.id), [zoomAlbum]);
  useEffect(() => {
    if (!p.cardActions && zoomId && !byId.has(zoomId)) setZoom(null);
  }, [zoomId, byId, p.cardActions]);
  const viewing = zoom !== null || !!(first && second);
  useEffect(() => { onViewer(viewing); }, [viewing, onViewer]);
  useEffect(() => {
    if (!openId) return;
    const target = byId.get(openId)?.clue;
    if (target) {
      setPair(null); setGroup(target.group);
      const snapshots = new Map(clues.map(clue => [clue.id, clue]));
      setZoom({ ids: clues.map(clue => clue.id), snapshots, index: clues.indexOf(target), from: null });
    }
    onOpened();
  }, [openId, byId, clues, onOpened]);
  useAndroidBack(45, picking, () => { setPair(null); return true; });
  useAndroidBack(50, !!query && !viewing, () => { setQuery(''); return true; });

  // 搜索或筛选后当前组没有命中，就跳到第一个有命中的组
  const narrow = (patch: Partial<{ read: ClueFilter; bookmarkedOnly: boolean; round: string | null; person: string | null; query: string }>) => {
    const nextRead = patch.read ?? filter;
    const nextBookmarked = patch.bookmarkedOnly ?? bookmarkedOnly;
    const nextRound = patch.round !== undefined ? patch.round : activeRound;
    const nextPerson = patch.person !== undefined ? patch.person : activePerson;
    const nextQuery = patch.query ?? query;
    if (patch.read !== undefined) setFilter(patch.read);
    if (patch.bookmarkedOnly !== undefined) setBookmarkedOnly(patch.bookmarkedOnly);
    if (patch.round !== undefined) setSelectedRound(patch.round);
    if (patch.person !== undefined) setSelectedPerson(patch.person);
    if (patch.query !== undefined) setQuery(patch.query);
    const nextCriteria: ClueFilterCriteria = {
      read: nextRead, bookmarkedOnly: nextBookmarked, round: nextRound, person: nextPerson, query: nextQuery,
    };
    const found = clues.filter(clue => matchesClueFacets(clue, nextCriteria, q => matches(clue, q)));
    const narrowing = nextBookmarked || !!nextRound || !!nextPerson || !!nextQuery.trim();
    if (narrowing && found.length && !found.some(clue => clue.group === active)) setGroup(found[0]!.group);
  };
  const clearFilters = () => narrow({ read: 'all', bookmarkedOnly: false, round: null, person: null, query: '' });
  const open = useCallback((clue: V2Clue, node: CardNode | null) => {
    Keyboard.dismiss();
    if (pair) {
      if (clue.id !== pair.first) setPair({ first: pair.first, second: clue.id });
      return;
    }
    const list = layout === 'fan' ? inGroup : hits;
    const ids = list.map(item => item.id);
    const snapshots = new Map(list.map(item => [item.id, item]));
    const show = (from: Box | null) => setZoom({ ids, snapshots, index: ids.indexOf(clue.id), from });
    if (!node) return show(null);
    node.measureInWindow((x, y, bw, bh) => show(bw > 0 ? { x, y, w: bw, h: bh } : null));
  }, [pair, layout, inGroup, hits]);
  const step = useCallback((delta: number) => {
    const at = live.findIndex(g => g.key === active);
    const next = live[(at + delta + live.length) % live.length];
    if (next) setGroup(next.key);
  }, [live, active]);
  const shared = { image: p.image, groupName, onFlip: p.onFlip, onToggleSeen: p.onToggleSeen, onToggleBookmark: p.onToggleBookmark, onShown: p.onShown };

  const hasActiveZoom = Boolean(zoom && zoomId && zoomIds.includes(zoomId));

  if (!clues.length) {
    if (!hasActiveZoom || !zoom || !zoomId) {
      return (
        <Frame {...p.frame} section="cards" overlay={p.toast ? <Toast text={p.toast} bottom={200 + db} /> : undefined}>
          <ScreenHeading level={1} visuallyHidden testID="clues-screen-heading">线索</ScreenHeading>
          <EmptyCards />
        </Frame>
      );
    }
    return (
      <View style={StyleSheet.absoluteFill}>
        <Frame {...p.frame} section="cards">
          <ScreenHeading level={1} visuallyHidden testID="clues-screen-heading">线索</ScreenHeading>
          <EmptyCards />
        </Frame>
        <PageErrorBoundary scope="clue-zoom" resetKey={zoomId}>
          <ClueZoom
            {...shared}
            cardActions={p.cardActions}
            album={zoomAlbum}
            index={zoomIds.indexOf(zoomId)}
            from={zoom.from}
            total={Math.max(clues.length, zoomAlbum.length)}
            positionOf={clue => byId.get(clue.id)?.at ?? (zoomIds.indexOf(clue.id) + 1)}
            onStep={index => setZoom({ ...zoom, ids: zoomIds, index, from: null })}
            onClose={() => setZoom(null)}
          />
        </PageErrorBoundary>
        {p.toast && <Toast text={p.toast} bottom={110 + db} />}
      </View>
    );
  }
  const extraFilterH = Math.max(0, filterHeight - 46);
  const facetOffset = hasFacets ? 42 : 0;
  const topOffset = extraFilterH + facetOffset;
  const top = 128 + dt + topOffset;
  const bottom = 126 + db;
  const unseenIn = (key: string) => clues.some(clue => clue.group === key && clue.fresh);
  const frameOverlay = (
    <>
      <View
        testID="cards-filters"
        pointerEvents="box-none"
        onLayout={e => {
          const next = Math.ceil(e.nativeEvent.layout.height);
          if (next > 0 && next !== filterHeight) setFilterHeight(next);
        }}
        style={[styles.filters, { top: 78 + dt, left: 48 + dl, right: 48 + dr }]}
      >
        <View style={styles.filterLeft}>
          <Tabs testID="cards-read" items={FILTERS} value={filter} onChange={value => narrow({ read: value })} />
          <V2Pressable testID="cards-filter-bookmarked" accessibilityLabel="已收藏，仅看已收藏"
            {...toggleButtonA11y(bookmarkedOnly)}
            onPress={() => narrow({ bookmarkedOnly: !bookmarkedOnly })}
            style={styles.bookmarkTab}>
            <Icon name={bookmarkedOnly ? 'starFill' : 'star'} size={15} color={bookmarkedOnly ? c.acc : c.ink2} />
            <Text style={{ fontFamily: SONG, fontSize: 18, fontWeight: bookmarkedOnly ? '600' : '500', color: bookmarkedOnly ? c.ink : c.ink2 }}>已收藏</Text>
            {bookmarkedOnly && <View style={[styles.line, { backgroundColor: c.acc }]} />}
          </V2Pressable>
        </View>
        <View testID="cards-search-box" style={[styles.search, { borderColor: searchFocused ? c.acc : c.ink3 }]}>
          <Icon name="find" size={23} color={c.ink2} />
          <V2TextInput testID="cards-search-input" accessibilityLabel="搜索线索" value={query} onChangeText={value => narrow({ query: value })}
            onFocusChange={setSearchFocused}
            placeholder="搜索线索" placeholderTextColor={c.ink3} returnKeyType="search" autoCorrect={false}
            style={[styles.input, { color: c.ink }]} />
          {!!query && <IconButton testID="cards-search-close" icon="x" size={16} label="收起搜索" style={{ width: 36 }}
            onPress={() => { Keyboard.dismiss(); narrow({ query: '' }); }} />}
        </View>
      </View>
      {hasFacets && (
        <View pointerEvents="box-none" testID="cards-facet-bar" style={[styles.facetBar, { top: 130 + dt + extraFilterH, left: 48 + dl, right: 48 + dr }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facetRow}>
            {facets.rounds.map(r => {
              const on = activeRound === r;
              return (
                <V2Pressable key={`r-${r}`} testID={`cards-facet-round-${r}`}
                  accessibilityLabel={`${r}，按回合筛选`} {...toggleButtonA11y(on)}
                  onPress={() => narrow({ round: on ? null : r })}
                  style={[styles.chip, { borderColor: on ? c.acc : c.controlBorder, backgroundColor: on ? mix(c.acc, 0.16) : 'transparent' }]}>
                  <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: on ? '700' : '500', color: on ? c.acc : c.ink2 }}>{r}</Text>
                </V2Pressable>
              );
            })}
            {facets.rounds.length > 0 && facets.persons.length > 0 && (
              <View style={[styles.facetDivider, { backgroundColor: c.hair }]} />
            )}
            {facets.persons.map(person => {
              const on = activePerson === person;
              return (
                <V2Pressable key={`p-${person}`} testID={`cards-facet-person-${person}`}
                  accessibilityLabel={`${person}，按人物筛选`} {...toggleButtonA11y(on)}
                  onPress={() => narrow({ person: on ? null : person })}
                  style={[styles.chip, { borderColor: on ? c.acc : c.controlBorder, backgroundColor: on ? mix(c.acc, 0.16) : 'transparent' }]}>
                  <Text style={{ fontFamily: SONG, fontSize: 15, fontWeight: on ? '700' : '500', color: on ? c.acc : c.ink2 }}>{person}</Text>
                </V2Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}
      {p.toast && !viewing && <Toast text={p.toast} bottom={200 + db} />}
    </>
  );
  const fanKey = `${active}|${filter}|${bookmarkedOnly ? 1 : 0}|${activeRound ?? ''}|${activePerson ?? ''}`;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Frame {...p.frame} section="cards" overlay={frameOverlay} tools={
        <IconButton testID="cards-layout-btn" icon={layout === 'fan' ? 'grid' : 'fan'}
          label={layout === 'fan' ? `全部铺开，共 ${clues.length} 张` : '分组看'} onPress={() => p.onLayout(layout === 'fan' ? 'grid' : 'fan')} />
      }>
        <ScreenHeading level={1} visuallyHidden testID="clues-screen-heading">线索</ScreenHeading>
        {layout === 'fan' ? <>
          <View testID="cards-fan-stage" style={{ position: 'absolute', left: 0, right: 0, top, bottom }}>
            {inGroup.length
              ? <Fan key={fanKey} clues={inGroup} image={p.image} groupName={groupName} onOpen={open} onStep={step}
                  box={{ w, h: Math.max(120, h - top - bottom), s, tall }} pinned={first?.id} />
              : <NoMatch text={hits.length ? (filter === 'new' && !query && !bookmarkedOnly && !activeRound && !activePerson ? '这一组都翻开过了' : '这一组里没有') : '没有匹配的线索卡'}
                  onClear={clearFilters} />}
          </View>
          <GroupRail groups={groups} active={active} groupName={groupName} fresh={unseenIn} onSelect={setGroup} bottom={66 + db}
            opened={key => { const all = clues.filter(clue => clue.group === key); return all.length ? all.filter(clue => clue.opened).length / all.length : 0; }}
            count={key => clues.filter(clue => clue.group === key).length} dim={key => !hits.some(clue => clue.group === key)} />
        </> : hits.length
          ? <Grid groups={live} clues={hits} active={active} image={p.image} groupName={groupName} onOpen={open} onGroup={setGroup} topOffset={topOffset} />
          : <NoMatch text="没有匹配的线索卡" onClear={clearFilters} />}



        {picking && first && (
          <Rise from={22} duration={300} style={[styles.pin, { bottom: 136 + db }]}>
            <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 19, color: c.ink2 }}>再点一张并排</Text>
            <View accessibilityLabel="取消并排">
              <ClueThumb clue={first} height={first.ratio > 1 ? 84 : 120} radius={7} ring image={p.image} groupName={groupName(first.group)} onOpen={() => setPair(null)} />
            </View>
          </Rise>
        )}
      </Frame>

      {zoom && zoomId && zoomIds.includes(zoomId) && (
        <PageErrorBoundary scope="clue-zoom" resetKey={zoomId}>
          <ClueZoom {...shared} cardActions={p.cardActions} album={zoomAlbum} index={zoomIds.indexOf(zoomId)} from={zoom.from}
            total={Math.max(clues.length, zoomAlbum.length)} positionOf={clue => byId.get(clue.id)?.at ?? (zoomIds.indexOf(clue.id) + 1)}
            onStep={index => setZoom({ ...zoom, ids: zoomIds, index, from: null })} onClose={() => setZoom(null)}
            onCompare={clues.length > 1 && byId.has(zoomId) ? () => { setZoom(null); setPair({ first: zoomId }); } : undefined} />
        </PageErrorBoundary>
      )}
      {first && second && (
        <PageErrorBoundary scope="clue-compare" resetKey={`${first.id}:${second.id}`}>
          <ClueCompare {...shared} first={first} second={second} onSwap={() => setPair({ first: first.id })} onClose={() => setPair(null)} />
        </PageErrorBoundary>
      )}
      {p.toast && viewing && <Toast text={p.toast} bottom={110 + db} />}
    </View>
  );
}

// ---------- 扇形 ----------
interface FanProps {
  clues: readonly V2Clue[]; image: ClueImage; groupName: (group: string) => string; pinned?: string;
  onOpen: (clue: V2Clue, node: CardNode | null) => void; onStep: (delta: number) => void;
  box: { w: number; h: number; s: number; tall: boolean };
}
function Fan(p: FanProps) {
  const sliding = p.clues.length > FAN_STATIC_MAX;
  return sliding ? <SlidingFan {...p} /> : <StaticFan {...p} />;
}

function StaticFan({ clues, image, groupName, onOpen, onStep, box }: FanProps) {
  const ratios = clues.map(faceRatio);
  const { cardHeight, slots } = staticFan(ratios, {
    width: box.w - (box.tall ? 64 : 144), height: box.h - (box.tall ? 40 : 20), maxCard: (box.tall ? 470 : 430) * box.s,
  });
  const swipe = Gesture.Pan().activeOffsetX([-14, 14]).failOffsetY([-30, 30]).onEnd(e => {
    if (Math.abs(e.translationX) > 46) runOnJS(onStep)(e.translationX < 0 ? 1 : -1);
  });
  return (
    <GestureDetector gesture={swipe}>
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        {clues.map((clue, k) => (
          <Dealt key={clue.id} k={k} slot={slots[k]!} w={cardHeight * ratios[k]!} h={cardHeight}>
            <ClueThumb clue={clue} height={cardHeight} radius={12} shadow image={image} groupName={groupName(clue.group)} onOpen={onOpen} />
          </Dealt>
        ))}
      </View>
    </GestureDetector>
  );
}

/** 手指左右拨，松手带惯性；拨过头松手就换到相邻的组。 */
function SlidingFan({ clues, image, groupName, onOpen, onStep, box }: FanProps) {
  const cardHeight = Math.min((box.tall ? 430 : 330) * box.s, box.h * 0.8);
  const width = box.w - (box.tall ? 64 : 124);
  const { centers, max } = slidingFan(clues.map(faceRatio), cardHeight, width);
  const offset = useSharedValue(0);
  const start = useSharedValue(0);
  useEffect(() => { offset.value = Math.min(offset.value, max); }, [max, offset]);
  const swipe = Gesture.Pan().activeOffsetX([-10, 10]).failOffsetY([-30, 30])
    .onStart(() => { start.value = offset.value; })
    .onUpdate(e => {
      const raw = start.value - e.translationX;
      offset.value = raw < 0 ? raw * 0.4 : raw > max ? max + (raw - max) * 0.4 : raw;
    })
    .onEnd(e => {
      const raw = start.value - e.translationX;
      if (raw < -90 || raw > max + 90) runOnJS(onStep)(raw < 0 ? -1 : 1);
      if (raw < 0 || raw > max) offset.value = withTiming(raw < 0 ? 0 : max, MOTION.deal);
      else offset.value = withDecay({ velocity: -e.velocityX, clamp: [0, max] });
    });
  return (
    <GestureDetector gesture={swipe}>
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        {clues.map((clue, k) => {
          const w = cardHeight * faceRatio(clue);
          return (
            <Slid key={clue.id} k={k} center={centers[k]!} offset={offset} width={width} w={w} h={cardHeight}>
              <ClueThumb clue={clue} height={cardHeight} radius={12} shadow image={image} groupName={groupName(clue.group)} onOpen={onOpen} />
            </Slid>
          );
        })}
      </View>
    </GestureDetector>
  );
}

/** 发牌：每张晚 35 毫秒，从下方 90 转正落位。 */
function useDeal(k: number) {
  const { reduced } = useV2();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => { p.value = reduced ? 1 : withDelay(Math.min(k, 8) * 35, withTiming(1, MOTION.deal)); }, [p, reduced, k]);
  return p;
}
function Dealt({ k, slot, w, h, children }: { k: number; slot: FanSlot; w: number; h: number; children: React.ReactNode }) {
  const p = useDeal(k);
  const { x, y, rotate } = slot;
  const style = useAnimatedStyle(() => ({
    opacity: p.value,
    transform: [{ translateX: x * p.value }, { translateY: 90 + (y - 90) * p.value }, { rotate: `${rotate * p.value}deg` }],
  }));
  return <Animated.View style={[styles.card, { marginLeft: -w / 2, marginTop: -h / 2 }, style]}>{children}</Animated.View>;
}
function Slid({ k, center, offset, width, w, h, children }: {
  k: number; center: number; offset: SharedValue<number>; width: number; w: number; h: number; children: React.ReactNode;
}) {
  const p = useDeal(k);
  const style = useAnimatedStyle(() => {
    const slot = slidingSlot(center, offset.value, width);
    return {
      opacity: p.value,
      transform: [{ translateX: slot.x }, { translateY: 90 + (slot.y - 90) * p.value }, { rotate: `${slot.rotate * p.value}deg` }],
    };
  });
  return <Animated.View style={[styles.card, { marginLeft: -w / 2, marginTop: -h / 2 }, style]}>{children}</Animated.View>;
}

// ---------- 组名横条 ----------
function GroupRail({ groups, active, groupName, fresh, opened, count, dim, onSelect, bottom }: {
  groups: CluesViewProps['groups']; active: string; groupName: (group: string) => string; fresh: (key: string) => boolean;
  opened: (key: string) => number; count: (key: string) => number; dim: (key: string) => boolean;
  onSelect: (key: string) => void; bottom: number;
}) {
  const { c, w, reduced } = useV2();
  const rail = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const spots = useRef(new Map<string, { x: number; width: number }>());
  const center = useCallback((animated: boolean) => {
    const spot = spots.current.get(active);
    if (spot) rail.current?.scrollTo({ x: Math.max(0, spot.x + spot.width / 2 - w / 2), animated });
  }, [active, w]);
  useEffect(() => { center(!reduced); }, [center, reduced]);
  const edge = 70 / w;
  return (
    <FadeMask style={[styles.rail, { bottom }]} fades={[{ axis: 'x', stops: [[0, 0], [edge, 1], [1 - edge, 1], [1, 0]] }]}>
      <ScrollView ref={rail} horizontal showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: 34, paddingHorizontal: 60 }}>
        {groups.map(({ key, paused }) => {
          const on = key === active;
          const part = Math.round(opened(key) * 100);
          return (
            <V2Pressable key={key} testID={`cards-toc-${key}`} disabled={paused}
              {...toggleButtonA11y(on, { disabled: paused })}
              accessibilityLabel={`${groupName(key)}，${paused ? '暂停' : `${count(key)} 张，已翻开 ${part}%`}${fresh(key) ? '，新线索' : ''}`}
              onLayout={e => { spots.current.set(key, e.nativeEvent.layout); if (on) center(false); }}
              onPress={() => onSelect(key)} style={[styles.railItem, !paused && dim(key) && { opacity: 0.42 }]}>
              <Text style={{ fontFamily: SONG, fontSize: 20, fontWeight: on ? '700' : '500', color: on ? c.ink : c.ink2 }}>{groupName(key)}</Text>
              {/* 选中组的下划线亮到已翻开的比例 */}
              {on && <View style={[styles.line, { backgroundColor: mix(c.acc, 0.3) }]}>
                <View style={{ width: `${part}%`, height: 2, backgroundColor: c.acc }} />
              </View>}
              {fresh(key) && <View testID={`fresh-group-${key}`} style={[styles.dot, { backgroundColor: c.acc }]} />}
            </V2Pressable>
          );
        })}
      </ScrollView>
    </FadeMask>
  );
}

// ---------- 全部铺开 ----------
function Grid({ groups, clues, active, image, groupName, onOpen, onGroup, topOffset = 0 }: Pick<CluesViewProps, 'groups' | 'clues' | 'image' | 'groupName'> & {
  active: string; onOpen: (clue: V2Clue, node: CardNode | null) => void; onGroup: (key: string) => void; topOffset?: number;
}) {
  const { c, w, h, tall, dt, db, dl, dr } = useV2();
  const [zoom, setZoom] = useState(1);
  const height = (tall ? 178 : 151) * zoom;
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const tops = useRef(new Map<string, number>());
  const target = useRef<string | null>(active);
  const pinch = Gesture.Pinch().onEnd(e => { runOnJS(setZoom)(Math.max(0.75, Math.min(1.8, zoom * e.scale))); });
  const maxSectionWidth = Math.max(200, w - 96 - dl - dr);
  return (
    <FadeMask style={StyleSheet.absoluteFill} fades={[{ axis: 'y', stops: [
      [0, 0], [(130 + dt + topOffset) / h, 0], [(150 + dt + topOffset) / h, 1], [1 - (104 + db) / h, 1], [1 - (68 + db) / h, 0], [1, 0],
    ] }]}>
      <GestureDetector gesture={pinch}>
        <ScrollView ref={list} testID="cards-grid" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" scrollEventThrottle={64}
          onScrollBeginDrag={() => { target.current = null; }}
          onMomentumScrollEnd={e => {
            const y = e.nativeEvent.contentOffset.y + 160 + topOffset;
            const at = [...tops.current].filter(([, top]) => top <= y).sort((a, b) => a[1] - b[1]).pop();
            if (at) onGroup(at[0]);
          }}
          contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 36, rowGap: 34, paddingTop: 150 + dt + topOffset, paddingLeft: 48 + dl, paddingRight: 48 + dr, paddingBottom: 96 + db }}>
          {groups.map(({ key }) => {
            const inside = clues.filter(clue => clue.group === key);
            if (!inside.length) return null;
            return (
              <View key={key} testID={`cards-grid-section-${key}`} style={{ maxWidth: maxSectionWidth }}
                onLayout={e => {
                  const y = e.nativeEvent.layout.y;
                  tops.current.set(key, y);
                  if (target.current === key) list.current?.scrollTo({ y: y - 150 - dt - topOffset, animated: false });
                }}>
                <ScreenHeading level={2} numberOfLines={2} ellipsizeMode="tail" style={{ maxWidth: maxSectionWidth, fontFamily: SONG, fontWeight: '600', fontSize: 22, lineHeight: 28, color: c.ink, marginBottom: 14 }}>{groupName(key)}</ScreenHeading>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' }}>
                  {inside.map(clue => <ClueThumb key={clue.id} grid clue={clue} height={height} radius={7} image={image} groupName={groupName(key)} onOpen={onOpen} />)}
                </View>
              </View>
            );
          })}
        </ScrollView>
      </GestureDetector>
    </FadeMask>
  );
}

// ---------- 空的时候 ----------
function NoMatch({ text, onClear }: { text: string; onClear: () => void }) {
  const { c } = useV2();
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, { gap: 8 }]}>
      <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 22, color: c.ink2 }}>{text}</Text>
      <TextButton testID="cards-filter-ALL" text="看全部" on onPress={onClear} />
    </View>
  );
}

function EmptyCards() {
  const { c, s } = useV2();
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, { gap: 64 * s }]}>
      <View style={{ width: 170 * s, height: 236 * s }}>
        {[-1, 0, 1].map(k => <Floating key={k} k={k} color={c.hair} s={s} />)}
      </View>
      <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 22, color: c.ink2 }}>还没有线索卡</Text>
    </View>
  );
}
function Floating({ k, color, s }: { k: number; color: string; s: number }) {
  const { reduced } = useV2();
  const p = useSharedValue(0);
  useEffect(() => { if (!reduced) p.value = withDelay((k + 1) * 500, withRepeat(withTiming(1, MOTION.float), -1, true)); }, [p, reduced, k]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: k * 104 * s }, { translateY: Math.abs(k) * 14 - p.value * 9 }, { rotate: `${k * 8}deg` }] }));
  return <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: color }, style]} />;
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  card: { position: 'absolute', left: '50%', top: '50%' },
  filters: { position: 'absolute', left: 48, right: 48, zIndex: 21, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16, rowGap: 10 },
  filterLeft: { flexDirection: 'row', alignItems: 'center', gap: 18, flexShrink: 1 },
  facetBar: { position: 'absolute', left: 48, right: 48, height: 36, zIndex: 20, justifyContent: 'center' },
  facetRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 16 },
  facetDivider: { width: 1, height: 16, marginHorizontal: 4 },
  chip: { height: 32, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
  bookmarkTab: { height: 46, flexDirection: 'row', alignItems: 'center', gap: 5 },
  search: { flexBasis: 230, flexShrink: 1, minWidth: 140, maxWidth: 230, height: 46, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1.5 },
  input: { flex: 1, minWidth: 0, height: 46, padding: 0, fontSize: 17 },
  pin: { position: 'absolute', right: 48, zIndex: 9, flexDirection: 'row', alignItems: 'flex-end', gap: 16 },
  rail: { position: 'absolute', left: 0, right: 0, height: 52, zIndex: 4 },
  railItem: { height: 52, justifyContent: 'center' },
  line: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  dot: { position: 'absolute', right: -9, top: 12, width: 7, height: 7, borderRadius: 4 },
});
