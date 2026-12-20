import { comparisonScope, orderCards } from './utils/clueBindings';
import { ActionPressable } from '../components/ActionPressable';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { WEB_NON_FOCUSABLE_PROPS, toggleButtonA11y } from '../components/webAria';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import { BlurView } from 'expo-blur';
import { useAndroidBack } from '../components/androidSystemUi';
import * as Haptics from 'expo-haptics';
import { usePresentedCard } from '../components/usePresentedCard';
import { groupPath, matchesClue, resolveClueGroupLabel, type ReadFilter } from '../utils/clueIndex';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AbstractClueFace } from '../components/AbstractClueFace';
import { AppIcon } from '../components/AppIcon';
import { ClueSeenMark } from '../components/ClueSeenMark';
import { GlassSurface } from '../components/GlassSurface';
import { NightFilterImage } from '../components/NightFilterImage';
import { SingleSideCardCover } from '../components/SingleSideCardCover';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardImageSource, cardThumbImageSource, isCardFaceVisible } from '../data/pageImages';
import { cardFaceAspectRatio, type ClueCard } from '../data/models';
import { getPref, registerFactoryResetHook, setPref } from '../data/storage';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT, SHAPE } from '../theme/tokens';
import { formatCardDisplayTitle } from '../utils/cardsLayout';
import { rubberPosition, swipeSpring, swipeTarget, usePagedPosition } from '../utils/pagedPosition';
import { playSfx } from '../utils/sfx';
import { SPACE, COLORS, TYPE_SCALE, LEADING, alpha as designAlpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation } from '../theme/designAnimation';
import { MotionText, MotionView, designPalette } from '../theme/cssMotion';

import { CardScene, DeviceTilt, type Orientation, type TileRender } from './CardScene';
import {
  buildScenes,
  clamp,
  density,
  flatRows,
  seenFraction,
  type Tilt,
} from '../utils/cardScene';
type ViewRef = React.ComponentRef<typeof View>;
type Rect = { x: number; y: number; w: number; h: number };

let cachedCardLayout: 'grid' | 'wall' | null = null;

export function resetCardLayoutCache(): void {
  cachedCardLayout = null;
}

if (typeof registerFactoryResetHook === 'function') {
  registerFactoryResetHook(() => {
    resetCardLayoutCache();
  });
}

function measureRect(node: ViewRef | null | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!node) return resolve(null);
    node.measureInWindow((x, y, w, h) => resolve(w > 0 ? { x, y, w, h } : null));
  });
}

/** 设计稿 `#t5s1 .outlines i:nth-child(n)` 三张轮廓自带的静态 rotate/translate。 */
const OUTLINE_TRANSFORMS = [
  [{ rotate: '-7deg' }, { translateX: -8 }, { translateY: 4 }],
  [{ rotate: '5deg' }, { translateX: 6 }, { translateY: -4 }],
  [{ rotate: '-1deg' }],
] as const;

type Timing = ReturnType<typeof timing>;
export const CardTiming = React.createContext<{ arrival: Timing; flip: Timing; reset: Timing } | null>(null);
function useCardTiming() {
  const values = React.useContext(CardTiming);
  if (!values) throw new Error('线索页缺少动效配置');
  return values;
}

type CardPair = { scope: string; first: string; second?: string };

export function CardStage() {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const isPortrait = window.width < window.height;
  const reducedMotion = useAppReducedMotion();
  const sidePad = isPortrait ? 32 : 36;
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 32 : 36;
  const [grid, setGrid] = useState(() => (app.showDemoMode ? false : cachedCardLayout === 'grid'));
  const [cardLayoutReady, setCardLayoutReady] = useState(() => app.showDemoMode);
  const [target, setTarget] = useState(156);
  const [highlight, setHighlight] = useState<string | null>(null);
  const resize = useCallback((scale: number) => {
    if (Number.isFinite(scale) && scale > 0) setTarget((old) => density(old * scale));
  }, []);
  const gridPinch = useMemo(() => Gesture.Pinch().onEnd((e, ok) => { if (ok !== false) runOnJS(resize)(e.scale); }), [resize]);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const search = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [readFilter, setReadFilter] = useState<ReadFilter>('all');
  const gridScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const rootRef = useRef<ViewRef>(null);
  const cellRefs = useRef(new Map<string, ViewRef>());
  const [rootSize, setRootSize] = useState({ w: 0, h: 0 });
  // Keep the visible album stable while an unread item becomes read. The list
  // beneath it stays anchored where it was, even when swiping across groups.
  const [focus, setFocus] = useState<{
    from: Rect | null; album: ClueCard[]; index: number; originY: number; scope: string;
  } | null>(null);
  useEffect(() => {
    if (app.showDemoMode) {
      setCardLayoutReady(true);
      return;
    }
    let mounted = true;
    void getPref('localdm.cardLayout').then((layout) => {
      if (mounted) {
        cachedCardLayout = layout === 'grid' ? 'grid' : 'wall';
        setGrid(cachedCardLayout === 'grid');
        setCardLayoutReady(true);
      }
    });
    return () => {
      mounted = false;
    };
  }, [app.showDemoMode]);
  const allOrdered = useMemo(() => orderCards(app.catalog.cards), [app.catalog.cards]);

  const groups = useMemo(() => {
    const map = new Map<string, ClueCard[]>();
    for (const c of allOrdered) {
      const arr = map.get(c.groupName) ?? [];
      arr.push(c);
      map.set(c.groupName, arr);
    }
    return Array.from(map.entries()).map(([name, list]) => ({
      name,
      list,
      paused: list.every((c) => !c.isAvailable),
    }));
  }, [allOrdered]);

  const [groupsOpen, setGroupsOpen] = useState(false);
  useAndroidBack(60, groupsOpen, () => {
    setGroupsOpen(false);
    return true;
  });
  const [activeGroup, setActiveGroup] = useState<string>('ALL');
  const cardInspectionRevision = app.cardInspectionRevision;
  const matchingCards = useMemo(() => {
    void cardInspectionRevision;
    return allOrdered.filter(card => {
      if (!card.isAvailable || (activeGroup !== 'ALL' && card.groupName !== activeGroup)) return false;
      const opened = app.hasInspectedCard?.(card.cardId) ?? !!card.inspected;
      return (readFilter === 'all' || opened === (readFilter === 'opened')) && matchesClue(card, query, opened);
    });
  }, [app, cardInspectionRevision, allOrdered, activeGroup, query, readFilter]);
  const visibleCards = focus?.from ? focus.album : matchingCards;

  const [selectedId, setSelectedId] = useState<string | null>(() => app.pendingFocusCardId);
  const setCardViewerOpenRef = useRef(app.setCardViewerOpen);
  setCardViewerOpenRef.current = app.setCardViewerOpen;
  const [pair, setPair] = useState<CardPair | null>(null);
  const scope = comparisonScope(app);
  const pin = pair?.scope === scope && !app.pendingFocusCardId
    ? app.catalog.cards.find(c => c.cardId === pair.first && c.isAvailable) : undefined;
  const peer = pin && pair?.second && pair.second !== pin.cardId
    ? app.catalog.cards.find(c => c.cardId === pair.second && c.isAvailable) : undefined;
  const comparable = !!pin && app.catalog.cards.some(c => c.cardId !== pin.cardId && c.isAvailable);
  useEffect(() => {
    if (pair && (!comparable || (pair.second && !peer))) setPair(null);
  }, [pair, comparable, peer]);
  const picking = comparable && !pair?.second;
  useAndroidBack(45, picking, () => { setPair(null); return true; });
  const isViewerOpen = focus !== null || !!peer;
  useEffect(() => {
    setCardViewerOpenRef.current?.(isViewerOpen);
  }, [isViewerOpen]);
  useEffect(
    () => () => {
      setCardViewerOpenRef.current?.(false);
    },
    [],
  );
  useAndroidBack(50, searchOpen, () => {
    setSearchOpen(false);
    setQuery('');
    return true;
  });
  const [toast, setToast] = useState<string | null>(null);
  const prevAvailableRef = useRef<Set<string>>(new Set());
  const mountedCardsRef = useRef(false);
  const [newlyArrivedIds, setNewlyArrivedIds] = useState<Set<string>>(new Set());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 设计稿 t5s1：空态停留 2500ms 后首张线索才落入（frags/t5.html:444 `at(2500, ...)`）
  const emptySinceRef = useRef<number | null>(null);
  const [wallGateOpen, setWallGateOpen] = useState(true);

  useEffect(() => {
    const currentIds = new Set(allOrdered.filter((c) => c.isAvailable).map((c) => c.cardId));
    if (mountedCardsRef.current) {
      const fresh = new Set<string>();
      for (const id of currentIds) {
        if (!prevAvailableRef.current.has(id)) fresh.add(id);
      }
      if (fresh.size > 0) {
        setNewlyArrivedIds((prev) => new Set([...prev, ...fresh]));
        playSfx('land');
        showToast(`主持人发来 ${fresh.size} 张线索`);
        if (Platform.OS !== 'web') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }
    }
    mountedCardsRef.current = true;
    prevAvailableRef.current = currentIds;
  }, [allOrdered]);

  useEffect(() => {
    const total = allOrdered.filter((c) => c.isAvailable).length;
    if (total === 0) {
      emptySinceRef.current = Date.now();
      setWallGateOpen(false);
      return undefined;
    }
    if (wallGateOpen) return undefined;
    const since = emptySinceRef.current ?? Date.now();
    const wait = Math.max(0, 2500 - (Date.now() - since));
    const timer = setTimeout(() => setWallGateOpen(true), reducedMotion ? 0 : wait);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allOrdered, reducedMotion, wallGateOpen]);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  };

  const effectiveFreshIds = newlyArrivedIds;
  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );
  const selectedIndex = useMemo(() => {
    if (visibleCards.length === 0) return -1;
    const idx = visibleCards.findIndex((c) => c.cardId === selectedId);
    return idx >= 0 ? idx : 0;
  }, [visibleCards, selectedId]);

  const selectedCard = selectedIndex >= 0 ? visibleCards[selectedIndex]! : null;
  const pendingFocusCardId = app.pendingFocusCardId;
  useEffect(() => {
    if (!pendingFocusCardId) return;
    const target = allOrdered.find((c) => c.cardId === pendingFocusCardId && c.isAvailable);
    if (target) {
      const album = allOrdered.filter(c => c.isAvailable);
      setFocus({ from: null, album, index: album.indexOf(target), originY: scrollY.current, scope: comparisonScope(app) });
      userScroll.current = true;
    }
    app.clearPendingFocusCard();
  }, [pendingFocusCardId, allOrdered, app]);
  const chooseLayout = (toGrid: boolean) => {
    if (toGrid === grid) return;
    if (!toGrid && selectedCard) setSelectedId(selectedCard.cardId);
    setGrid(toGrid);
    cachedCardLayout = toGrid ? 'grid' : 'wall';
    setCardLayoutReady(true);
    if (!app.showDemoMode) {
      void setPref('localdm.cardLayout', cachedCardLayout);
    }
  };
  const closeSearch = () => {
    search.current?.blur?.();
    setSearchOpen(false);
    setQuery('');
  };
  const stepCard = (delta: number) => {
    if (!focus) return;
    const index = clamp(focus.index + delta, 0, focus.album.length - 1);
    if (index === focus.index) return;
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    setFocus({ ...focus, index });
  };
  const handleFlip = (card: ClueCard) => {
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const cur = app.cardView(card.cardId).showBack;
    void app.recordCardView(card.cardId, { showBack: !cur });
  };

  /** 格子相对根 View 的位置 */
  const getCellRect = async (cardId: string): Promise<Rect | null> => {
    const [root, cell] = await Promise.all([
      measureRect(rootRef.current),
      measureRect(cellRefs.current.get(cardId)),
    ]);
    return root && cell ? { x: cell.x - root.x, y: cell.y - root.y, w: cell.w, h: cell.h } : null;
  };

  const openFocus = useCallback(async (card: ClueCard) => {
    if (!card.isAvailable) return;
    playSfx('tap');
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    if (pair) {
      if (picking && card.cardId !== pin?.cardId && pair.scope === comparisonScope(app) &&
          app.catalog.cards.some(c => c.cardId === card.cardId && c.isAvailable)) {
        userScroll.current = true;
        setPair(active => active === pair ? { ...pair, second: card.cardId } : active);
      }
      return;
    }
    const from = await getCellRect(card.cardId);
    userScroll.current = true;
    const index = visibleCards.findIndex(c => c.cardId === card.cardId);
    if (index < 0) return;
    setHighlight(null);
    setFocus({ from, album: visibleCards, index, originY: scrollY.current, scope });
  }, [visibleCards, pair, picking, pin, app, scope]);
  const registerGridCellRef = useCallback((cardId: string, node: ViewRef | null) => {
    if (node) cellRefs.current.set(cardId, node);
    else cellRefs.current.delete(cardId);
  }, []);
  const closeFocus = useCallback(() => {
    setFocus(null);
    if (grid && focus) gridScroll.current?.scrollTo({ y: focus.originY, animated: false });
  }, [focus, grid]);
  const viewedId = focus?.album[focus.index]?.cardId;
  useEffect(() => {
    if (focus && !allOrdered.some(c => c.isAvailable && c.cardId === viewedId)) setFocus(null);
  }, [focus, viewedId, allOrdered]);
  useEffect(() => {
    if (!isViewerOpen) return;
    const wasImmersive = app.immersive;
    app.toggleImmersive(true);
    return () => app.toggleImmersive(Boolean(wasImmersive));
  }, [isViewerOpen, app]);

  const { width: w, height: h } = window;
  const tilt = useSharedValue<Tilt>({ x: 0, y: 0 });
  const sections = useMemo(() => {
    const map = new Map<string, ClueCard[]>();
    for (const card of visibleCards) {
      const list = map.get(card.groupName) ?? [];
      list.push(card);
      map.set(card.groupName, list);
    }
    return [...map].map(([name, cards]) => ({ name, cards }));
  }, [visibleCards]);
  const pinHeight = comparable ? SHAPE.androidTouch + SPACE[4] : 0;
  const sceneHeight = h - pinHeight;
  const scenes = useMemo(() => buildScenes(sections, w, sceneHeight, target), [sections, w, sceneHeight, target]);
  const current = Math.max(
    0,
    scenes.findIndex((s) => s.items.some((o) => o.card.cardId === selectedCard?.cardId)),
  );
  const change = (n: number) => {
    const card = scenes[n]?.items[0]?.card;
    if (!card) return;
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    setHighlight(null);
    setSelectedId(card.cardId);
  };
  const top = Math.max(136, topPad + 112) + pinHeight;
  const left = Math.min(w * 0.28, h > w ? 196 : 296);
  const flatWidth = Math.max(1, w - left - (h > w ? 28 : 40) - insets.right);
  const sectionTitleHeight = 52;
  const sectionPad = SPACE[4];
  const flat = useMemo(() => {
    let y = 0;
    const offsets = new Map<string, number>();
    const layout = sections.map(({ name, cards }) => {
      const start = y;
      const rows = flatRows(cards, flatWidth - sectionPad * 2, target);
      y += sectionTitleHeight + sectionPad;
      for (const row of rows) {
        for (const { card } of row) offsets.set(card.cardId, y - sectionTitleHeight - sectionPad);
        y += row[0]!.height + 40;
      }
      y += 20;
      return { name, rows, start, count: cards.length };
    });
    return { layout, offsets };
  }, [sections, flatWidth, target, sectionPad]);
  const userScroll = useRef(false);
  const scrollY = useRef(0);
  const jumpGrid = useCallback(
    (id: string, animated: boolean) => {
      userScroll.current = false;
      const y = flat.offsets.get(id);
      if (y === undefined) return;
      gridScroll.current?.scrollTo({ y, animated: animated && !reducedMotion });
    },
    [flat, reducedMotion],
  );
  useEffect(() => {
    if (cardLayoutReady && grid && selectedCard && !userScroll.current && !focus)
      jumpGrid(selectedCard.cardId, false);
  }, [cardLayoutReady, grid, jumpGrid, selectedCard, focus, highlight]);
  const directory = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const positions = useRef(new Map<string, { x: number; y: number; width: number; height: number }>());
  const name = selectedCard?.groupName;
  const center = useCallback(() => {
    if (!name) return;
    const item = positions.current.get(name);
    if (!item) return;
    directory.current?.scrollTo(
      grid
        ? { y: Math.max(0, item.y + item.height / 2 - (h - top - 100) / 2), animated: !reducedMotion }
        : { x: Math.max(0, item.x + item.width / 2 - w / 2), animated: !reducedMotion },
    );
  }, [name, grid, w, h, top, reducedMotion]);
  useEffect(center, [center, sections]);
  const arrival = (id: string) => effectiveFreshIds.has(id) && !app.cardView(id).seen;
  const fraction = (group: string) =>
    seenFraction(groups.find((g) => g.name === group)?.list ?? [], id =>
      app.hasInspectedCard?.(id) ?? allOrdered.some(card => card.cardId === id && card.inspected === true));
  const tile: TileRender = (card, width, height, actions) => {
    const state = app.cardView(card.cardId);
    return (
      <GridCardCell
        key={card.cardId}
        card={card}
        width={width}
        height={height}
        selected={(viewedId ?? selectedId) === card.cardId}
        focused={viewedId === card.cardId}
        grid={grid}
        fresh={arrival(card.cardId)}
        seen={state.seen}
        showBack={state.showBack}
        query={query}
        register={registerGridCellRef}
        {...actions}
      />
    );
  };
  const availableTotal = allOrdered.filter((c) => c.isAvailable).length;

  // 空状态三张虚线轮廓的漂浮（设计稿 t5float，逐张负延迟错拍见 CSS 原文）。
  const outlineFloatMotions = [0, 1, 2].map((index) =>
    designAnimation(
      't5float',
      index === 1
        ? '#t5s1 .outlines i:nth-child(2)'
        : index === 2
          ? '#t5s1 .outlines i:nth-child(3)'
          : '#t5s1 .outlines i',
      { reducedMotion },
    ),
  );

  if (availableTotal === 0 || !wallGateOpen) {
    return (
      <View style={styles.emptyRoot}>
        <View style={styles.stackWrap}>
          {/*
            设计稿 `#t5s1 .outlines i { animation: t5float 5.2s ease-in-out infinite alternate }`：
            三张虚线轮廓交替漂浮，第 2/3 张用 -1.7s / -3.4s 负延迟错拍；
            关键帧原文 `0%{translate:0 0} 50%{translate:0 -9px} 100%{translate:0 4px}`。
            `translate` 是独立于 `transform` 的属性，所以放在外层包裹层上，
            内层保留设计稿各张自己的 rotate/translate（否则两者会互相覆盖）。
          */}
          {[0, 1, 2].map((index) => (
            <MotionView key={index} style={[StyleSheet.absoluteFill, outlineFloatMotions[index] ?? null]}>
              <View
                style={[
                  styles.stackCard,
                  {
                    borderColor: palette.line,
                    backgroundColor: palette.isDark
                      ? designAlpha(APP_COLORS.white, index === 2 ? 0.03 : 0.025)
                      : designAlpha(COLORS.night.text, index === 2 ? 0.04 : 0.03),
                    transform: OUTLINE_TRANSFORMS[index]!,
                  },
                ]}
              />
            </MotionView>
          ))}
        </View>
        <Text style={[styles.emptyTitle, { color: palette.ink2, fontFamily: FONT.serif }]}>还没有线索卡</Text>
      </View>
    );
  }
  const ready = cardLayoutReady && selectedCard;
  const toolsRight = Math.max(sidePad, insets.right) + 60;
  const menu = () => {
    playSfx('tap');
    setGroupsOpen(true);
  };
  const all = () => {
    setActiveGroup('ALL');
    setReadFilter('all');
    setQuery('');
    userScroll.current = false;
    playSfx('tap');
  };
  const directoryGroups = groups.filter(
    (g) => (g.paused && !query) || sections.some((s) => s.name === g.name),
  );
  return (
    <View
      style={styles.root}
      ref={rootRef}
      onLayout={(e) => setRootSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {!reducedMotion && Platform.OS !== 'web' && (!grid || isViewerOpen) && <DeviceTilt tilt={tilt} />}
      {ready &&
        (!grid ? (
          <View style={[StyleSheet.absoluteFill, { top: pinHeight }]}>
            <CardScene
              scenes={scenes}
              current={current}
              w={w}
              h={sceneHeight}
              change={change}
              open={(card) => void openFocus(card)}
              render={tile}
              highlight={highlight}
              resize={resize}
              progress={fraction}
              seen={(c) => app.cardView(c.cardId).seen}
              tilt={tilt}
            />
          </View>
        ) : (
          <GestureDetector gesture={gridPinch}>
            <ScrollView
              ref={gridScroll}
              style={{ position: 'absolute', top, left, right: 0, bottom: Math.max(92, insets.bottom + 72) }}
              keyboardShouldPersistTaps="handled"
              stickyHeaderIndices={flat.layout.map((_, i) => i * 2)}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: Math.max(96, h - top - 120) }}
              scrollEventThrottle={32}
              onScrollBeginDrag={() => {
                userScroll.current = true;
                setHighlight(null);
              }}
              onScroll={(e) => {
                scrollY.current = e.nativeEvent.contentOffset.y;
                if (isViewerOpen) return;
                userScroll.current = true;
                const y = scrollY.current + 12;
                const section = flat.layout.filter((s) => s.start <= y).pop();
                if (section && section.name !== name) setSelectedId(section.rows[0]![0]!.card.cardId);
              }}
            >
              {flat.layout.flatMap(({ name: section, rows, count }) => [
                <View key={'title-' + section} testID={'cards-grid-section-header-' + section}
                  style={{ height: sectionTitleHeight, width: flatWidth, paddingHorizontal: sectionPad,
                    backgroundColor: palette.bg, flexDirection: 'row', alignItems: 'center', gap: SPACE[3] }}>
                  <Text numberOfLines={2} adjustsFontSizeToFit
                    style={{ flex: 1, color: palette.ink, fontFamily: FONT.serif, fontSize: TYPE_SCALE.section, fontWeight: '600' }}>
                    {resolveClueGroupLabel(section, app.catalog.clueGroups, rows[0]?.[0]?.card.groupDisplayName)}
                  </Text>
                  <Text style={[{ color: palette.ink2, fontSize: TYPE_SCALE.tabular }, FONT.tabularNums]}>{count} 张</Text>
                </View>,
                <View key={'body-' + section} testID={'cards-grid-section-' + section}
                  style={{ padding: sectionPad, paddingBottom: 0, marginBottom: SPACE[5], width: flatWidth }}>
                  {rows.map((row) => (
                    <View
                      key={row[0]!.card.cardId}
                      style={{ flexDirection: 'row', gap: SPACE[6], marginBottom: 40 }}
                    >
                      {row.map(({ card, width, height }) =>
                        tile(card, width, height, {
                          active: true,
                          onPressIn: () => {},
                          onPressOut: () => {},
                          onPress: () => void openFocus(card),
                        }),
                      )}
                    </View>
                  ))}
                </View>,
              ])}
            </ScrollView>
          </GestureDetector>
        ))}
      {ready && (
        <ScrollView
          key={grid ? 'flat' : 'scenes'}
          ref={directory}
          horizontal={!grid}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          style={[
            styles.index,
            grid
              ? { left: sidePad, top: top - 16, width: left - sidePad - 16, bottom: 94 }
              : { left: 0, right: 0, bottom: Math.max(h > w ? 104 : 92, insets.bottom + 66), height: 48 },
          ]}
          contentContainerStyle={
            grid
              ? { paddingBottom: SPACE[8] }
              : { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACE[6], gap: SPACE[3] }
          }
        >
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <ActionPressable
              testID="cards-filter-ALL"
              {...toggleButtonA11y(activeGroup === 'ALL')}
              accessibilityLabel={'全部 ' + availableTotal + ' 张'}
              onPress={all}
              style={styles.option}
            >
              <Text style={{ color: palette.ink3 }}>全部</Text>
              <RollingCount
                active={activeGroup === 'ALL'}
                count={availableTotal}
                reducedMotion={reducedMotion}
              />
            </ActionPressable>
            <ActionPressable
              testID="cards-groups"
              accessibilityRole="button"
              accessibilityLabel="选择线索分类"
              onPress={menu}
              style={styles.option}
            >
              {activeGroup === 'ALL' ? (
                <AppIcon name="grid" size={16} color={palette.ink3} />
              ) : (
                <Text numberOfLines={1} style={{ color: palette.brass, maxWidth: 80 }}>
                  {activeGroup}
                </Text>
              )}
            </ActionPressable>
          </View>
          {directoryGroups.map((g) => {
            const ids = sections.find((s) => s.name === g.name)?.cards ?? [];
            const { round, category, person } = groupPath(g.name);
            const heading = [round, person && category].filter(Boolean).join(' · ');
            const selected = g.name === name;
            const fresh = ids.some((c) => arrival(c.cardId));
            const go = () => {
              const first = ids[0];
              if (!first) return;
              setHighlight(null);
              setSelectedId(first.cardId);
              playSfx('tap');
              if (grid) jumpGrid(first.cardId, true);
            };
            return (
              <View
                key={g.name}
                style={{ marginTop: grid ? 6 : 0 }}
                onLayout={(e) => {
                  positions.current.set(g.name, e.nativeEvent.layout);
                  if (selected) center();
                }}
              >
                <Pressable
                  testID={'cards-toc-' + g.name}
                  disabled={g.paused}
                  {...toggleButtonA11y(selected, { disabled: g.paused })}
                  accessibilityLabel={
                    g.name + '，' + (g.paused ? '暂停' : ids.length + ' 张') + (fresh ? '，新线索' : '')
                  }
                  onPress={go}
                  onLongPress={menu}
                  style={[styles.option, {
                    opacity: g.paused ? 0.42 : 1, maxWidth: grid ? '100%' : w * 0.58,
                    justifyContent: grid ? 'flex-start' : 'center', paddingVertical: grid ? SPACE[2] : 0,
                    borderLeftWidth: grid ? 2 : 0, borderBottomWidth: grid ? 0 : 2,
                    borderColor: selected ? palette.brass : 'transparent',
                    backgroundColor: grid && selected ? palette.inkFaint : 'transparent',
                  }]}
                >
                  <View style={{ flexShrink: 1 }}>
                    {!!heading && (
                      <Text numberOfLines={grid ? 2 : 1} style={{ fontSize: TYPE_SCALE.meta, lineHeight: LEADING.meta, color: palette.ink3 }}>{heading}</Text>
                    )}
                    <Text
                      numberOfLines={grid ? 3 : 1}
                      style={{
                        fontFamily: FONT.serif, fontWeight: selected ? '700' : '500',
                        fontSize: grid || isPortrait ? TYPE_SCALE.prose : TYPE_SCALE.section,
                        lineHeight: LEADING.body,
                        color: selected ? palette.ink : palette.ink2,
                      }}
                    >
                      {person || category}
                    </Text>
                    {grid && !g.paused && (
                      <Text style={{ fontSize: 12, color: palette.ink3 }}>{ids.length} 张</Text>
                    )}
                  </View>
                  {fresh && (
                    <View
                      testID={'fresh-group-' + g.name}
                      style={[styles.arrivalDot, { backgroundColor: palette.brass }]}
                    />
                  )}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      )}
      {cardLayoutReady && !visibleCards.length && (
        <View style={[styles.gridNoMatch, { marginTop: top, marginBottom: 96 }]}>
          <Text style={{ color: palette.ink3 }}>没有匹配的线索卡</Text>
          <ScrollView
            contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}
            style={{ maxHeight: 160 }}
          >
            {[
              { key: 'ALL', label: '全部' },
              ...groups.filter((g) => !g.paused).map((g) => ({ key: g.name, label: g.name })),
            ].map((chip) => (
              <ActionPressable
                key={chip.key}
                {...toggleButtonA11y(activeGroup === chip.key)}
                accessibilityLabel={'筛选 ' + chip.label}
                style={styles.option}
                onPress={() => {
                  all();
                  setActiveGroup(chip.key);
                }}
              >
                <Text style={{ color: palette.ink2 }}>{chip.label}</Text>
              </ActionPressable>
            ))}
          </ScrollView>
        </View>
      )}
      <GlassSurface borderRadius={999} style={[styles.tools, { top: topPad, right: toolsRight }]}>
        {!searchOpen && (
          <ActionPressable
            testID="cards-search-btn"
            accessibilityRole="button"
            accessibilityLabel="搜索"
            hitSlop={5}
            style={styles.tool}
            onPress={() => {
              playSfx('tap');
              setSearchOpen(true);
              search.current?.focus?.();
            }}
          >
            <AppIcon name="search" size={18} color={palette.ink2} />
          </ActionPressable>
        )}
        {[true, false].map((toGrid) => (
          <ActionPressable
            key={String(toGrid)}
            {...toggleButtonA11y(grid === toGrid)}
            testID={grid !== toGrid ? 'cards-layout-btn' : 'cards-layout-current'}
            accessibilityLabel={toGrid ? '全部平铺' : '一组一幕'}
            onPress={() => {
              playSfx('tap');
              userScroll.current = false;
              chooseLayout(toGrid);
            }}
            style={[styles.tool, { backgroundColor: toGrid === grid ? palette.inkFaint : 'transparent' }]}
          >
            <AppIcon
              name={toGrid ? 'grid' : 'carousel'}
              size={19}
              color={grid === toGrid ? palette.brass : palette.ink2}
            />
          </ActionPressable>
        ))}
      </GlassSurface>
      <View style={[styles.tools, { top: topPad + 52, left: sidePad, right: toolsRight, gap: SPACE[4],
        justifyContent: grid ? 'space-between' : 'flex-start' }]}>
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: w > 760 ? SPACE[4] : SPACE[1] }}>
          {([['all', '全部'], ['new', '没翻开过'], ['opened', '已翻开过']] as const).map(([key, label]) => (
            <ActionPressable key={key} testID={'cards-read-' + key} accessibilityRole="tab"
              accessibilityLabel={label} accessibilityState={{ selected: readFilter === key }}
              style={[styles.option, { paddingHorizontal: SPACE[1], borderBottomWidth: 2,
                borderColor: readFilter === key ? palette.brass : 'transparent' }]}
              onPress={() => { userScroll.current = false; setReadFilter(key); setSelectedId(null); }}>
              <Text style={{ color: readFilter === key ? palette.ink : palette.ink2, fontFamily: FONT.serif,
                fontSize: w > 760 ? TYPE_SCALE.section : TYPE_SCALE.body,
                fontWeight: readFilter === key ? '700' : '500' }}>{label}</Text>
            </ActionPressable>
          ))}
        </View>
        <GlassSurface borderRadius={SHAPE.field} style={[{ flex: 1, maxWidth: grid ? 312 : Math.max(140, Math.min(280, w - 524)),
          height: SHAPE.androidTouch, flexDirection: 'row', alignItems: 'center', paddingLeft: SPACE[4], gap: SPACE[2] },
          Platform.OS === 'web' && searchFocused
            ? ({ outlineStyle: 'solid', outlineOffset: -2, outlineWidth: 2, outlineColor: palette.ink } as unknown as ViewStyle)
            : null]}>
          <AppIcon name="search" size={TYPE_SCALE.prose} color={palette.ink3} />
          <TextInput ref={search} testID="cards-search-input" accessibilityLabel="搜索线索" value={query}
            onFocus={() => { setSearchOpen(true); setSearchFocused(true); }}
            onBlur={() => setSearchFocused(false)}
            onChangeText={value => { userScroll.current = false; setQuery(value); }}
            placeholder="搜索线索" placeholderTextColor={palette.ink3}
            style={[styles.searchInputInline, { color: palette.ink, fontFamily: FONT.sans },
              Platform.OS === 'web' && searchFocused ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>) : null]}
          />
          {(searchOpen || !!query) && (
            <ActionPressable testID="cards-search-close" onPress={() => { playSfx('tap'); closeSearch(); }}
              accessibilityRole="button" accessibilityLabel="收起搜索" style={styles.tool}>
              <AppIcon name="x" size={15} color={palette.ink2} />
            </ActionPressable>
          )}
        </GlassSurface>
      </View>
      {picking && pin && (
        <View style={[styles.tools, { top: top - pinHeight - SPACE[1], left: sidePad, right: sidePad,
          borderRadius: SHAPE.card, backgroundColor: palette.panel, paddingLeft: SPACE[3], gap: SPACE[2] }]}>
          <Text style={{ color: palette.ink, fontSize: TYPE_SCALE.body }}>再点一张并排</Text>
          <Text numberOfLines={1} style={{ flex: 1, color: palette.ink2, fontSize: TYPE_SCALE.meta }}>
            {resolveClueGroupLabel(pin.groupName, app.catalog.clueGroups, pin.groupDisplayName)}　编号 {pin.sourceOrder}
          </Text>
          <ActionPressable style={styles.tool} accessibilityRole="button" accessibilityLabel="取消并排"
            onPress={() => setPair(null)}>
            <AppIcon name="x" size={TYPE_SCALE.section} color={palette.ink} />
          </ActionPressable>
        </View>
      )}
      {groupsOpen ? (
        <View style={[StyleSheet.absoluteFill, { zIndex: 30, elevation: 24 }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="关闭分类"
            onPress={() => setGroupsOpen(false)}
          />
          <GlassSurface
            borderRadius={18}
            surfaceRole="modal"
            style={[
              styles.groupMenu,
              {
                left: sidePad,
                top: isPortrait ? 222 : 158,
                maxHeight: Math.max(130, window.height - (isPortrait ? 340 : 270)),
              },
            ]}
          >
            <ScrollView>
              {groups.map((group) => {
                const available = group.list.filter((card) => card.isAvailable);
                const selected = activeGroup === group.name;
                return (
                  <ActionPressable
                    key={group.name}
                    testID={`cards-filter-${group.name}`}
                    disabled={group.paused}
                    {...toggleButtonA11y(selected, { disabled: group.paused })}
                    accessibilityLabel={`${group.name} ${available.length} 张${group.paused ? '，暂停' : ''}`}
                    onPress={() => {
                      setGroupsOpen(false);
                      userScroll.current = false;
                      setActiveGroup(group.name);
                      if (available[0]) setSelectedId(available[0].cardId);
                      playSfx('tap');
                    }}
                    style={[styles.groupOption, selected && { backgroundColor: palette.inkFaint }]}
                  >
                    <Text style={{ flex: 1, color: group.paused ? palette.ink3 : palette.ink }}>
                      {group.name}
                    </Text>
                    <Text style={{ color: palette.ink2 }}>{group.paused ? '暂停' : available.length}</Text>
                  </ActionPressable>
                );
              })}
            </ScrollView>
          </GlassSurface>
        </View>
      ) : null}
      {pin && peer && pair && (
        <ComparisonLayer first={pin} second={peer} toast={toast}
          onFlip={handleFlip} scope={pair.scope}
          onSwap={() => setPair(active => active === pair ? { first: pair.first, scope: pair.scope } : active)}
          onClosed={() => setPair(null)} />
      )}
      {!isViewerOpen && <CardsArrivalToast message={toast} top={topPad + 54} reducedMotion={reducedMotion} />}
      {focus && viewedId && rootSize.w > 0 && (
        <FocusLayer
          cards={focus.album}
          index={focus.index}
          from={focus.from}
          size={rootSize}
          tilt={tilt}
          freshCardIds={new Set([...effectiveFreshIds].filter(arrival))}
          toast={toast}
          onStep={stepCard}
          onCompare={availableTotal > 1 && focus.scope === scope ? () => {
            if (scope !== comparisonScope(app)) return;
            closeFocus();
            setPair({ first: viewedId, scope });
          } : undefined}
          onFlip={handleFlip}
          getRect={getCellRect}
          onClosed={closeFocus}
        />
      )}
    </View>
  );
}

// 两种看法统一的缩略图入口。未揭开时连单面卡的实际图片地址也不取。
const GridCardCell = React.memo(function GridCardCell({
  card,
  width,
  height,
  selected,
  focused,
  grid,
  fresh,
  seen,
  showBack,
  query,
  register,
  onPress,
  onPressIn,
  onPressOut,
  active,
}: {
  card: ClueCard;
  width: number;
  height: number;
  selected: boolean;
  focused: boolean;
  grid: boolean;
  fresh: boolean;
  seen: boolean;
  showBack: boolean;
  query: string;
  active: boolean;
  register: (id: string, node: ViewRef | null) => void;
  onPress: () => void;
  onPressIn: () => void;
  onPressOut: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const side = card.hasBack && showBack ? 'back' : 'front';
  const visible = isCardFaceVisible(card, showBack);
  const src =
    visible && !app.showDemoMode ? resolveImageSource(cardThumbImageSource(app, card.cardId, side)) : null;
  const radius = Math.min(grid ? SHAPE.sm : SHAPE.card, Math.max(SPACE[1], height * 0.045));
  return (
    <Pressable
      ref={(node) => register(card.cardId, node as ViewRef | null)}
      testID={(grid ? 'grid-card-' : 'scene-card-') + card.cardId}
      {...toggleButtonA11y(grid ? selected : active)}
      accessibilityLabel={
        formatCardDisplayTitle(card, app.catalog.clueGroups) + (!seen || fresh ? '，未读' : '，已看过') + (showBack ? '，背面' : '')
      }
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      hitSlop={Math.max(0, (48 - width) / 2)}
      style={{
        width,
        height,
        borderRadius: radius,
        opacity: focused ? 0 : 1,
        transform: [{ translateY: grid && selected ? -4 : 0 }],
        borderColor: palette.brass,
        borderWidth: grid && selected ? 2 : 0,
      }}
    >
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
        {!visible ? (
          <SingleSideCardCover card={card} compact />
        ) : src ? (
          <NightFilterImage
            source={src}
            nightMode={app.night}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={0}
            recyclingKey={card.cardId + '-' + side}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <AbstractClueFace
            card={card}
            back={showBack}
            compact
            highlightQuery={query}
            gridVariant={query ? 'search' : 'grid'}
          />
        )}
      </View>
      {grid && (
        <View pointerEvents="none" style={{ position: 'absolute', top: height + 5,
          flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: SPACE[1] }}>
          <Text testID={'grid-number-' + card.cardId}
            style={[{ fontSize: TYPE_SCALE.tabular, fontWeight: '500', color: palette.ink2 }, FONT.tabularNums]}>
            {card.sourceOrder}
          </Text>
          {seen && !fresh && <Text testID={'grid-seen-mark-' + card.cardId}
            style={{ fontSize: 12, color: palette.ink2 }}>已看过</Text>}
        </View>
      )}
      {(!seen || fresh) && <CornerNewDot compact />}
    </Pressable>
  );
});

/** 正反面 3D 翻转（rotateY），两面叠放在父容器内 */
const FlipFace = React.memo(function FlipFace({
  card,
  showBack,
  peek = false,
  wireframeBack = false,
  artVariant = 'wall',
  active, p, position, index,
}: {
  active: boolean;
  p: SharedValue<number>;
  position: SharedValue<number>;
  index: number;
  card: ClueCard;
  showBack: boolean;
  peek?: boolean;
  wireframeBack?: boolean;
  artVariant?: 'arrival' | 'wall';
}) {
  const app = useAppState();
  const reduced = useAppReducedMotion();
  const { flip } = useCardTiming();
  const flipVal = useSharedValue(showBack ? 1 : 0);

  useEffect(() => {
    flipVal.value = reduced ? Number(showBack) : withTiming(showBack ? 1 : 0, flip);
  }, [showBack, flipVal, reduced, flip]);

  const faceEvents = usePresentedCard(card.cardId, active && showBack && !peek,
    id => void app.inspectCard(id, 'cards'), p, flipVal, 1, position, index);
  const frontFlipStyle = useAnimatedStyle(() => {
    const rot = interpolate(flipVal.value, [0, 1], [0, 180]);
    return {
      opacity: flipVal.value < 0.5 ? 1 : 0,
      zIndex: flipVal.value < 0.5 ? 2 : 1,
      transform: [{ perspective: 1100 }, { rotateY: `${rot}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const backFlipStyle = useAnimatedStyle(() => {
    const rot = interpolate(flipVal.value, [0, 1], [180, 360]);
    return {
      opacity: flipVal.value >= 0.5 ? 1 : 0,
      zIndex: flipVal.value >= 0.5 ? 2 : 1,
      transform: [{ perspective: 1100 }, { rotateY: `${rot}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const frontSrc = isCardFaceVisible(card, showBack)
    ? resolveImageSource(cardImageSource(app, card.cardId, 'front'))
    : null;
  const backSrc = card.hasBack ? resolveImageSource(cardImageSource(app, card.cardId, 'back')) : null;
  const frontEl = frontSrc ? (
    <NightFilterImage
      source={frontSrc}
      {...(!card.hasBack ? faceEvents : {})}
      nightMode={app.night}
      contentFit="contain"
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <AbstractClueFace card={card} back={false} artVariant={artVariant} />
  );
  const backEl = backSrc ? (
    <NightFilterImage
      source={backSrc}
      {...faceEvents}
      nightMode={app.night}
      contentFit="contain"
      style={StyleSheet.absoluteFill}
    />
  ) : (
    <AbstractClueFace card={card} back wireframeBack={wireframeBack} artVariant={artVariant} />
  );

  if (!card.hasBack) {
    return (
      <>
        <Animated.View style={[StyleSheet.absoluteFill, frontFlipStyle]}>
          <SingleSideCardCover card={card} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, backFlipStyle]}>
          {peek ? <AbstractClueFace card={card} back /> : frontEl}
        </Animated.View>
      </>
    );
  }

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, frontFlipStyle]}>{frontEl}</Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, backFlipStyle]}>{backEl}</Animated.View>
    </>
  );
});

/** 卡片右上角未读金色光点 */

function CornerNewDot({ compact = false, arrival = true }: { compact?: boolean; arrival?: boolean } = {}) {
  const palette = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        styles.cornerNewDot,
        compact ? { top: 12, right: 12, width: 8, height: 8, borderRadius: 4 } : null,
        // 设计稿 `.seen`：#sG right/top 30 + brass 20% 光晕；#t5s* right/top 28 + brass 22% 光晕。
        !compact && (arrival ? { top: 30, right: 30 } : { top: 28, right: 28 }),
        {
          backgroundColor: palette.brass,
          borderColor: palette.panel,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: `0 0 0 3px ${designAlpha(palette.brass, arrival ? 0.2 : 0.22)}`,
            } as unknown as Record<string, unknown>)
          : {},
      ]}
    />
  );
}

function FocusLayer({
  tilt,
  toast,
  cards,
  index,
  from,
  size,
  freshCardIds,
  onStep,
  onCompare,
  onFlip,
  getRect,
  onClosed,
}: {
  tilt: Orientation;
  toast: string | null;
  cards: ClueCard[];
  index: number;
  from: Rect | null;
  size: { w: number; h: number };
  freshCardIds?: ReadonlySet<string>;
  onStep: (delta: number) => void;
  onCompare?: () => void;
  onFlip: (card: ClueCard) => void;
  getRect: (cardId: string) => Promise<Rect | null>;
  onClosed: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const win = useWindowDimensions();
  const card = cards[index] ?? cards[0];
  const cardAspect = card ? cardFaceAspectRatio(card, app.cardView(card.cardId).showBack) : 1.5;
  const reduced = useAppReducedMotion();
  const insets = useSafeAreaInsets();
  const { reset } = useCardTiming();
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!peek) return;
    const id = setTimeout(() => setPeek(false), APP_MOTION.cluePeek.reveal);
    return () => clearTimeout(id);
  }, [peek]);
  const maxW = win.width * 0.7;
  const maxH = Math.max(80, win.height - 190);
  const slotW = win.width * 0.9;
  const fit = (c: ClueCard) => {
    const r = cardFaceAspectRatio(c, app.cardView(c.cardId).showBack);
    const w = Math.min(maxW, maxH * r);
    return { w, h: w / r };
  };
  const curW = Math.min(maxW, maxH * cardAspect);
  const cur = { w: curW, h: curW / cardAspect };
  const regionTop = Math.max(8, (size.h - maxH) / 2 - 6);
  const cx = size.w / 2;
  const cy = regionTop + maxH / 2;

  const p = useSharedValue(0);
  const fromDx = useSharedValue(from ? from.x + from.w / 2 - cx : 0);
  const fromDy = useSharedValue(from ? from.y + from.h / 2 - cy : 0);
  const fromS = useSharedValue(from ? from.w / cur.w : 0.9);
  const { position, settle } = usePagedPosition(index, 'focus', reduced);
  const swipeStart = useSharedValue(index);
  const swiping = useSharedValue(0);
  const lastIndex = useSharedValue(cards.length - 1);
  const zs = useSharedValue(1);
  const zsSaved = useSharedValue(1);
  const zx = useSharedValue(0);
  const zy = useSharedValue(0);
  const panX = useSharedValue(0);
  const multi = useSharedValue(false);
  const panY = useSharedValue(0);
  const hit = useSharedValue({ l: 0, t: 0, w: 0, h: 0 });
  const zoomedSV = useSharedValue(false);
  const closing = useRef(false);
  const [rowDisabled, setRowDisabled] = useState(false);

  useEffect(() => {
    p.value = reduced ? 1 : withTiming(1, APP_MOTION.clueFlight);
  }, [p, reduced]);

  const cardId = card?.cardId;
  useEffect(() => {
    if (!cardId) {
      onClosed();
      return;
    }
    setPeek(false);
    lastIndex.value = cards.length - 1;
    hit.value = { l: (size.w - cur.w) / 2, t: regionTop + (maxH - cur.h) / 2, w: cur.w, h: cur.h };
    zs.value = 1;
    zsSaved.value = 1;
    zx.value = 0;
    zy.value = 0;
    zoomedSV.value = false;
    setRowDisabled(false);
  }, [
    cardId,
    index,
    cards.length,
    size.w,
    cur.w,
    cur.h,
    regionTop,
    maxH,
    lastIndex,
    hit,
    zs,
    zsSaved,
    zx,
    zy,
    zoomedSV,
    onClosed,
  ]);

  const resetClosing = useCallback(() => {
    closing.current = false;
  }, []);

  const close = async () => {
    if (closing.current) return;
    if (!card) {
      onClosed();
      return;
    }
    closing.current = true;
    if (reduced) {
      onClosed();
      return;
    }
    zoomedSV.value = false;
    setRowDisabled(false);
    zs.value = withTiming(1, reset);
    zx.value = withTiming(0, reset);
    zy.value = withTiming(0, reset);
    const r = await getRect(card.cardId);
    fromDx.value = r ? r.x + r.w / 2 - cx : 0;
    fromDy.value = r ? r.y + r.h / 2 - cy : 0;
    fromS.value = r ? r.w / cur.w : 0.9;
    p.value = withTiming(0, APP_MOTION.clueFlight, (finished) => {
      if (finished) runOnJS(onClosed)();
      else runOnJS(resetClosing)();
    });
  };

  useAndroidBack(85, true, () => {
    void close();
    return true;
  });

  const onStepRef = useRef(onStep);
  onStepRef.current = onStep;
  const flipCurrentRef = useRef(() => {
    if (card) onFlip(card);
  });
  flipCurrentRef.current = () => {
    if (card && !card.hasBack && app.cardView(card.cardId).showBack) setPeek(true);
    else if (card) onFlip(card);
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  const indexRef = useRef(index);
  indexRef.current = index;
  const callStepTo = useRef((target: number) => {
    if (target === indexRef.current) return;
    settle(target);
    onStepRef.current(target - indexRef.current);
  }).current;
  const callFlipCurrent = useRef(() => {
    flipCurrentRef.current();
  }).current;
  const callClose = useRef(() => {
    void closeRef.current();
  }).current;

  const focusGesture = useMemo(() => {
    const pinch = Gesture.Pinch()
      .onStart(() => {
        multi.value = true;
        position.value = index;
      })
      .onUpdate((e) => {
        const nextScale = Math.min(4, Math.max(1, zsSaved.value * e.scale));
        zs.value = nextScale;
        const nextDisabled = nextScale > 1.02;
        if (nextDisabled !== zoomedSV.value) {
          zoomedSV.value = nextDisabled;
          runOnJS(setRowDisabled)(nextDisabled);
        }
      })
      .onEnd(() => {
        zsSaved.value = zs.value;
        if (zs.value <= 1.02) {
          zs.value = reduced ? 1 : withSpring(1);
          zsSaved.value = 1;
          zx.value = reduced ? 0 : withSpring(0);
          zy.value = reduced ? 0 : withSpring(0);
          if (zoomedSV.value) {
            zoomedSV.value = false;
            runOnJS(setRowDisabled)(false);
          }
        }
      });

    const pan = Gesture.Pan()
      .maxPointers(1)
      .minDistance(7)
      .onTouchesDown((e) => {
        if (e.numberOfTouches > 1) {
          multi.value = true;
          position.value = index;
        }
      })
      .onStart(() => {
        multi.value = false;
        panX.value = zx.value;
        panY.value = zy.value;
      })
      .onUpdate((e) => {
        if (multi.value) return;
        if (zs.value > 1.02) {
          zx.value = panX.value + e.translationX;
          zy.value = panY.value + e.translationY;
        } else {
          if (swiping.value === 0 && Math.abs(e.translationY) > Math.abs(e.translationX)) swiping.value = 2;
          if (swiping.value === 2) {
            zy.value = e.translationY;
            return;
          }
          if (swiping.value === 0) {
            swiping.value = 1;
            swipeStart.value = position.value;
          }
          if (!reduced)
            position.value = rubberPosition(swipeStart.value - e.translationX / slotW, 0, lastIndex.value);
        }
      })
      .onEnd((e, ok) => {
        if (ok === false || zs.value > 1.02 || multi.value) return;
        if (swiping.value === 2) {
          swiping.value = 0;
          if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) runOnJS(callClose)();
          else zy.value = reduced ? 0 : withSpring(0);
          return;
        }
        const from = Math.round(swiping.value === 1 ? swipeStart.value : position.value);
        swiping.value = 0;
        const target = swipeTarget(from, e.translationX, e.velocityX, slotW / 5, 0, lastIndex.value);
        position.value = reduced ? target : withSpring(target, swipeSpring(-e.velocityX / slotW));
        runOnJS(callStepTo)(target);
      })
      .onFinalize((_e, ok) => {
        if (ok && !multi.value) return;
        if (swiping.value === 2) zy.value = reduced ? 0 : withSpring(0);
        if (swiping.value === 1 || multi.value)
          position.value = reduced ? index : withSpring(index, swipeSpring());
        multi.value = false;
        swiping.value = 0;
      });

    const tap = Gesture.Tap()
      .maxDuration(APP_MOTION.cluePeek.tap)
      .maxDistance(7)
      .onEnd((e, success) => {
        if (!success) return;
        if (zs.value > 1.02) {
          zs.value = withTiming(1, APP_MOTION.revealSettle);
          zsSaved.value = 1;
          zx.value = withTiming(0, APP_MOTION.revealSettle);
          zy.value = withTiming(0, APP_MOTION.revealSettle);
          if (zoomedSV.value) {
            zoomedSV.value = false;
            runOnJS(setRowDisabled)(false);
          }
          return;
        }
        const h = hit.value;
        if (e.x >= h.l && e.x <= h.l + h.w && e.y >= h.t && e.y <= h.t + h.h) {
          runOnJS(callFlipCurrent)();
        } else {
          runOnJS(callClose)();
        }
      });

    const hold = Gesture.LongPress()
      .minDuration(APP_MOTION.cluePeek.hold)
      .onStart(() => {
        if (zs.value <= 1.02 && !multi.value) runOnJS(callFlipCurrent)();
      });
    return Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(hold, tap));
  }, [
    hit,
    multi,
    index,
    reduced,
    lastIndex,
    panX,
    panY,
    position,
    slotW,
    swipeStart,
    swiping,
    zoomedSV,
    zs,
    zsSaved,
    zx,
    zy,
    callClose,
    callFlipCurrent,
    callStepTo,
  ]);

  const backdropStyle = useAnimatedStyle(() => ({ opacity: p.value }));
  const flyStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: (1 - p.value) * fromDx.value },
      { translateY: (1 - p.value) * fromDy.value },
      { scale: interpolate(p.value, [0, 1], [fromS.value, 1]) },
    ],
  }));
  // 放大后按钮和页码淡出，缩回 1 倍淡入
  const rowStyle = useAnimatedStyle(() => ({
    opacity: p.value * interpolate(zs.value, [1.05, 1.2], [1, 0], Extrapolation.CLAMP),
    transform: [{ translateY: (1 - p.value) * 12 }],
  }));

  if (!card) return null;

  const view = app.cardView(card.cardId);

  const step = (delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= cards.length) return;
    position.value = reduced ? target : withSpring(target, swipeSpring());
    callStepTo(target);
  };
  const title = resolveClueGroupLabel(card.groupName, app.catalog.clueGroups, card.groupDisplayName) + '　编号 ' + card.sourceOrder;
  const label = view.showBack ? (card.hasBack ? '看正面' : '合上卡背') : '翻面';
  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS} transparent statusBarTranslucent visible onRequestClose={callClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <WebDialogContainer visible onClose={callClose} accessibilityLabel={title} style={styles.focusRoot}>
          <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]} pointerEvents="none">
            <BlurView
              intensity={40}
              tint={palette.isDark ? 'dark' : 'light'}
              style={StyleSheet.absoluteFill}
            />
            <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.scrim }]} />
          </Animated.View>

          <GestureDetector gesture={focusGesture}>
            <View style={StyleSheet.absoluteFill} collapsable={false}>
              <Animated.View style={StyleSheet.absoluteFill}>
                <Animated.View
                  style={[
                    { position: 'absolute', left: 0, top: regionTop, width: size.w, height: maxH },
                    flyStyle,
                  ]}
                >
                  {[-1, 0, 1].map((d) => {
                    const c = cards[index + d];
                    if (!c) return null;
                    const s = fit(c);
                    return (
                      <FocusSlot
                        key={c.cardId}
                        tilt={tilt}
                        peek={peek && d === 0}
                        card={c}
                        index={index + d}
                        isCenterSlot={d === 0}
                        slotW={slotW}
                        w={s.w}
                        h={s.h}
                        left={(size.w - s.w) / 2}
                        top={(maxH - s.h) / 2}
                        isFresh={Boolean(freshCardIds?.has(c.cardId))}
                        position={position}
                        p={p}
                        zs={zs}
                        zx={zx}
                        zy={zy}
                      />
                    );
                  })}
                </Animated.View>
              </Animated.View>
            </View>
          </GestureDetector>

          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', left: 0, right: 0, top: insets.top + 24 }, rowStyle]}
          >
            <View style={styles.focusTitle}>
              <Text style={{ flexShrink: 1, fontFamily: FONT.serif, fontSize: TYPE_SCALE.section,
                lineHeight: LEADING.prose, color: palette.ink }} numberOfLines={1}>{title}</Text>
              <Text style={[{ color: palette.ink2, fontSize: TYPE_SCALE.tabular }, FONT.tabularNums]}>
                {index + 1} / {cards.length}
              </Text>
            </View>
          </Animated.View>
          <Animated.View
            pointerEvents={rowDisabled ? 'none' : 'box-none'}
            style={[styles.focusRow, { bottom: Math.max(18, insets.bottom + 12) }, rowStyle]}
          >
            <GlassSurface borderRadius={SHAPE.capsule} style={styles.focusTools}>
            <ActionPressable
              style={styles.tool}
              accessibilityRole="button"
              accessibilityLabel="上一张"
              disabled={index === 0 || rowDisabled}
              accessibilityState={{ disabled: index === 0 || rowDisabled }}
              onPress={() => step(-1)}
            >
              <AppIcon name="chevLeft" size={22} color={index ? palette.ink : palette.ink3} />
            </ActionPressable>
            <ActionPressable
              style={[styles.action, onCompare && win.width < 420 &&
                { minWidth: SHAPE.androidTouch, paddingHorizontal: SPACE[2], alignItems: 'center' }]}
              accessibilityRole="button"
              disabled={rowDisabled}
              accessibilityLabel={label}
              onPress={() => {
                setPeek(false);
                onFlip(card);
              }}
            >
              <Text style={{ color: palette.ink }}>{label}</Text>
            </ActionPressable>
            <ActionPressable
              testID="cards-focus-seen-btn"
              style={[styles.action, { backgroundColor: view.seen ? palette.inkFaint : palette.brass },
                onCompare && win.width < 420 && { paddingHorizontal: SPACE[2] }]}
              disabled={rowDisabled}
              {...toggleButtonA11y(view.seen)}
              accessibilityLabel={view.seen ? '取消已看过' : '标为已看过'}
              onPress={() => {
                playSfx('tap');
                void app.toggleCardSeen(card.cardId);
              }}
            >
              <Text style={{ color: view.seen ? palette.ink : palette.on }}>{view.seen ? '取消已看过' : '标为已看过'}</Text>
            </ActionPressable>
            {onCompare && (
              <ActionPressable style={styles.option} accessibilityRole="button" accessibilityLabel="并排"
                disabled={rowDisabled} onPress={onCompare}>
                <Text style={{ color: palette.ink }}>并排</Text>
              </ActionPressable>
            )}
            <ActionPressable
              style={styles.tool}
              accessibilityRole="button"
              accessibilityLabel="下一张"
              disabled={index === cards.length - 1 || rowDisabled}
              accessibilityState={{ disabled: index === cards.length - 1 || rowDisabled }}
              onPress={() => step(1)}
            >
              <AppIcon
                name="chevRight"
                size={22}
                color={index < cards.length - 1 ? palette.ink : palette.ink3}
              />
            </ActionPressable>
            </GlassSurface>
          </Animated.View>
          <CardsArrivalToast message={toast} top={insets.top + 48} reducedMotion={reduced} />
        </WebDialogContainer>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ComparisonLayer({ first, second, toast, scope, onSwap, onClosed, onFlip }: {
  first: ClueCard;
  second: ClueCard;
  toast: string | null;
  scope: string;
  onSwap: () => void;
  onClosed: () => void;
  onFlip: (card: ClueCard) => void;
}) {
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const reduced = useAppReducedMotion();
  useAndroidBack(85, true, () => { onClosed(); return true; });
  const joined = useSharedValue(reduced ? 1 : 0);
  React.useLayoutEffect(() => {
    joined.value = reduced ? 1 : withSpring(1, swipeSpring());
  }, [joined, reduced]);
  const joinStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + 0.55 * joined.value,
    transform: [{ scale: 0.94 + 0.06 * joined.value }],
  }));
  const gap = win.width < 600 ? SPACE[2] : SPACE[4];
  const width = win.width - insets.left - insets.right - gap * 2;
  const height = win.height - insets.top - insets.bottom - gap * 3 - SHAPE.androidTouch - SPACE[2];
  // 取正面比例决定方向，翻面只改变各自的适配框，不交换位置。
  const stack = width < 500 || (width < height &&
    Math.max(cardFaceAspectRatio(first, false), cardFaceAspectRatio(second, false)) > 1);
  const cardWidth = stack ? width : (width - gap) / 2;
  const cardHeight = stack ? (height - gap) / 2 : height;
  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS} transparent statusBarTranslucent visible onRequestClose={onClosed}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <WebDialogContainer visible onClose={onClosed} accessibilityLabel="并排查看线索卡" style={[styles.focusRoot, { backgroundColor: palette.deep, alignItems: 'center',
          paddingLeft: insets.left + gap, paddingRight: insets.right + gap,
          paddingTop: insets.top + gap, paddingBottom: insets.bottom + gap, gap }]}>
          <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button"
            accessibilityLabel="关闭并排查看" {...WEB_NON_FOCUSABLE_PROPS} onPress={onClosed} />
          <Animated.View testID="comparison-panes" pointerEvents="box-none"
            style={[{ flexDirection: stack ? 'column' : 'row', gap }, joinStyle]}>
            {[first, second].map((card, index) => (
              <ComparisonPane key={card.cardId} card={card} name={index === 0 ? '第一张' : '第二张'}
                width={cardWidth} height={cardHeight} scope={scope} onFlip={onFlip} />
            ))}
          </Animated.View>
          <GlassSurface borderRadius={SHAPE.capsule} style={styles.focusTools}>
            <ActionPressable style={styles.action} accessibilityRole="button" accessibilityLabel="换一张" onPress={onSwap}>
              <Text style={{ color: palette.ink }}>换一张</Text>
            </ActionPressable>
            <ActionPressable style={styles.action} accessibilityRole="button" accessibilityLabel="不并排了" onPress={onClosed}>
              <Text style={{ color: palette.ink }}>不并排了</Text>
            </ActionPressable>
          </GlassSurface>
          <CardsArrivalToast message={toast} top={insets.top + SHAPE.androidTouch} reducedMotion={reduced} />
        </WebDialogContainer>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ComparisonPane({ card, width, height, scope, name, onFlip }: {
  card: ClueCard;
  width: number;
  height: number;
  scope: string;
  name: string;
  onFlip: (card: ClueCard) => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const view = app.cardView(card.cardId);
  const aspect = cardFaceAspectRatio(card, view.showBack);
  const boxHeight = Math.max(1, height - LEADING.body - SHAPE.androidTouch - 2 * SPACE[2]);
  const w = Math.min(width, boxHeight * aspect);
  const h = w / aspect;
  const flipLabel = view.showBack ? (card.hasBack ? '看正面' : '合上卡背') : '翻面';
  const seenLabel = view.seen ? '取消已看过' : '标为已看过';
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!peek) return;
    const id = setTimeout(() => setPeek(false), APP_MOTION.cluePeek.reveal);
    return () => clearTimeout(id);
  }, [peek]);
  // 手势在 UI 线程结束，runOnJS 送达前可能已换卡，不能把旧卡翻开。
  const mounted = useRef(false);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const current = useCallback(() => mounted.current && scope === comparisonScope(app) &&
    app.catalog.cards.some(c => c.cardId === card.cardId && c.isAvailable), [scope, app, card.cardId]);
  const tapFace = useCallback(() => {
    if (!current()) return;
    if (!card.hasBack && app.cardView(card.cardId).showBack) setPeek(true);
    else onFlip(card);
  }, [current, app, card, onFlip]);

  // 两张卡各有一个固定、裁切的手势区；捏合/拖动一张时不能移动或翻动另一张。
  const p = useSharedValue(1);
  const position = useSharedValue(0);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const start = useSharedValue({ scale: 1, x: 0, y: 0 });
  const multi = useSharedValue(false);
  const twoFingerTap = useSharedValue(false);
  useEffect(() => {
    scale.value = 1;
    x.value = y.value = 0;
    multi.value = false;
  }, [scale, x, y, multi, w, h, view.showBack]);
  const gesture = useMemo(() => {
    const bound = (value: number, length: number) => {
      'worklet';
      const edge = length * (scale.value - 1) / 2;
      return Math.max(-edge, Math.min(edge, value));
    };
    const pinch = Gesture.Pinch()
      .onStart(() => {
        multi.value = true;
        start.value = { scale: scale.value, x: x.value, y: y.value };
      })
      .onUpdate(e => {
        scale.value = Math.max(1, Math.min(4, start.value.scale * e.scale));
        x.value = bound(start.value.x, w);
        y.value = bound(start.value.y, h);
      })
      .onEnd(() => { multi.value = false; })
      .onFinalize(() => { multi.value = false; });
    const pan = Gesture.Pan().maxPointers(1).minDistance(7)
      .onStart(() => { start.value = { scale: scale.value, x: x.value, y: y.value }; })
      .onUpdate(e => {
        if (multi.value || scale.value <= 1) return;
        x.value = bound(start.value.x + e.translationX, w);
        y.value = bound(start.value.y + e.translationY, h);
      });
    const tap = Gesture.Tap().maxDuration(APP_MOTION.cluePeek.tap).maxDistance(7)
      .onTouchesDown(e => { twoFingerTap.value = e.numberOfTouches > 1; })
      .onEnd((_e, ok) => {
        if (!ok || multi.value || twoFingerTap.value) return;
        if (scale.value > 1) {
          scale.value = 1;
          x.value = y.value = 0;
        } else runOnJS(tapFace)();
      });
    const hold = Gesture.LongPress().minDuration(APP_MOTION.cluePeek.hold)
      .onStart(() => { if (!multi.value && !twoFingerTap.value && scale.value === 1) runOnJS(tapFace)(); });
    return Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(hold, tap));
  }, [scale, x, y, start, multi, twoFingerTap, w, h, tapFace]);
  const zoom = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));
  return (
    <View pointerEvents="box-none" style={{ width, height, alignItems: 'center', gap: SPACE[2] }}>
      <Text pointerEvents="none" numberOfLines={1} style={{ maxWidth: '100%', height: LEADING.body,
        color: palette.ink2, fontFamily: FONT.serif, fontSize: TYPE_SCALE.prose, lineHeight: LEADING.body }}>
        {resolveClueGroupLabel(card.groupName, app.catalog.clueGroups, card.groupDisplayName)}　编号 {card.sourceOrder}
      </Text>
      <View pointerEvents="box-none" style={{ height: boxHeight, justifyContent: 'center' }}>
        <GestureDetector gesture={gesture}>
          <View collapsable={false} style={{ width: w, height: h, overflow: 'hidden', borderRadius: SHAPE.card }}>
            <Animated.View style={[StyleSheet.absoluteFill, zoom]}>
              <FlipFace card={card} showBack={view.showBack} peek={peek} active p={p} position={position} index={0} />
            </Animated.View>
          </View>
        </GestureDetector>
      </View>
      <View pointerEvents="box-none" style={{ flexDirection: 'row', gap: SPACE[1] }}>
        <ActionPressable style={styles.option} accessibilityRole="button" accessibilityLabel={name + '，' + flipLabel}
          onPress={() => { if (current()) { setPeek(false); onFlip(card); } }}>
          <Text style={{ color: palette.ink }}>{flipLabel}</Text>
        </ActionPressable>
        <ActionPressable style={[styles.option, { borderRadius: SHAPE.capsule,
          backgroundColor: view.seen ? palette.inkFaint : palette.brass }]} {...toggleButtonA11y(view.seen)}
          accessibilityLabel={name + '，' + seenLabel}
          onPress={() => { if (current()) void app.toggleCardSeen(card.cardId); }}>
          <Text style={{ color: view.seen ? palette.ink : palette.on }}>{seenLabel}</Text>
        </ActionPressable>
      </View>
    </View>
  );
}

function FocusSlot({
  card,
  tilt,
  peek,
  index,
  isCenterSlot,
  slotW,
  w,
  h,
  left,
  top,
  isFresh = false,
  position,
  p,
  zs,
  zx,
  zy,
}: {
  card: ClueCard;
  tilt: Orientation;
  peek: boolean;
  index: number;
  isCenterSlot: boolean;
  slotW: number;
  w: number;
  h: number;
  left: number;
  top: number;
  isFresh?: boolean;
  position: SharedValue<number>;
  p: SharedValue<number>;
  zs: SharedValue<number>;
  zx: SharedValue<number>;
  zy: SharedValue<number>;
}) {
  const app = useAppState();
  const style = useAnimatedStyle(() => {
    const d = index - position.value;
    const center = Math.max(0, 1 - Math.abs(d));
    const yaw = zs.value > 1.02 ? 0 : clamp(-d * 70, -62, 62) + tilt.value.x * 1.5 * center;
    const pitch = zs.value > 1.02 ? 0 : tilt.value.y * 1.5 * center;
    const depth = 1250 / (1250 + Math.min(1, Math.abs(d)) * 260);
    return {
      zIndex: Math.round(100 * center),
      transform: [
        { translateX: d * slotW + zx.value * center },
        { translateY: zy.value * center },
        { perspective: 1250 },
        { rotateY: yaw + 'deg' },
        { rotateX: pitch + 'deg' },
        { scale: depth * (1 + (zs.value - 1) * center) },
      ],
    };
  });

  return (
    <View style={[styles.focusSlot, { left, top, width: w, height: h }]}>
      <Animated.View style={[StyleSheet.absoluteFill, style]}>
        <View style={styles.focusFrame}>
          <FlipFace peek={peek} card={card} showBack={app.cardView(card.cardId).showBack}
            active={isCenterSlot} p={p} position={position} index={index} />
        </View>
        <ClueSeenMark
          variant="wall"
          visible={app.cardView(card.cardId).seen && !isFresh}
          testID={`focus-seen-mark-${card.cardId}`}
        />
        {!app.cardView(card.cardId).seen || isFresh ? <CornerNewDot /> : null}
      </Animated.View>
    </View>
  );
}

/**
 * 筛选按钮里的数字：设计稿 `#sG .filters button em.roll` 的 `b1tab_roll`
 * （从 -10px 滚入 + 淡入 + 黄铜色，.6s cubic-bezier(.3,1.6,.5,1)，带过冲）。
 * 计数增加时重放一次；颜色由关键帧给（设计稿两端都是 `var(--brass)`），
 * 动画结束后回到基础色（设计稿基础色 `--ink3`，激活态由外层决定）。
 */
export function RollingCount({
  count,
  active,
  reducedMotion,
}: {
  count: number;
  active: boolean;
  reducedMotion: boolean;
}) {
  const palette = useTheme();
  const prevRef = useRef(count);
  const [rollCount, setRollCount] = useState(0);

  useEffect(() => {
    if (count > prevRef.current && !reducedMotion) setRollCount((n) => n + 1);
    prevRef.current = count;
  }, [count, reducedMotion]);

  // 每 +1 重新取一条关键帧规则（css.keyframes 生成新名字），CSS 动画才会从头播
  const roll = useMemo(
    () => (rollCount === 0 ? null : designAnimation('b1tab_roll', null, { palette: designPalette(palette) })),
    [rollCount, palette],
  );

  return (
    <MotionText
      testID="filter-count-roll"
      style={[
        styles.filterCount,
        {
          fontFamily: FONT.sans,
          color: active ? palette.ink2 : palette.ink3,
        },
        FONT.tabularNums,
        roll,
      ]}
    >
      {count}
    </MotionText>
  );
}
function CardsArrivalToast({
  message,
  top,
  reducedMotion,
}: {
  message: string | null;
  top: number;
  reducedMotion: boolean;
}) {
  const palette = useTheme();
  const { arrival } = useCardTiming();
  const shown = Boolean(message);
  const y = useSharedValue(shown ? 0 : -80);

  useEffect(() => {
    if (reducedMotion) {
      y.value = shown ? 0 : -80;
      return;
    }
    y.value = withTiming(shown ? 0 : -80, arrival);
  }, [reducedMotion, shown, y, arrival]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }],
    opacity: y.value < -60 ? 0 : 1,
  }));

  if (!shown) return null;

  return (
    <Animated.View pointerEvents="none" style={[styles.arrivalToastWrap, { top }, animStyle]}>
      <GlassSurface borderRadius={999} style={styles.arrivalToast}>
        <View style={[styles.arrivalDot, { backgroundColor: palette.brass }]} />
        <Text style={[styles.arrivalText, { color: palette.ink, fontFamily: FONT.sans }]}>{message}</Text>
      </GlassSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
  },
  index: { position: 'absolute', zIndex: 8 },
  option: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tool: { width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center' },
  tools: { position: 'absolute', zIndex: 10, flexDirection: 'row', alignItems: 'center' },
  action: { height: 48, borderRadius: 24, paddingHorizontal: SPACE[4], justifyContent: 'center' },
  filterCount: {
    fontSize: 12,
  },
  groupMenu: {
    position: 'absolute',
    maxWidth: '90%',
    width: 380,
    padding: 8,
  },
  groupOption: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  gridNoMatch: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  searchInputInline: {
    flex: 1,
    minWidth: 0,
    height: SHAPE.androidTouch,
    fontSize: TYPE_SCALE.body,
  },
  cornerNewDot: {
    position: 'absolute',
    top: 28,
    right: 28,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 0,
  },
  arrivalToastWrap: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
  },
  arrivalToast: {
    height: 40,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  arrivalDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  arrivalText: {
    fontSize: 14,
  },
  focusRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 999,
    elevation: 999,
  },
  focusSlot: {
    position: 'absolute',
  },
  focusFrame: {
    flex: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  focusTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE[8],
    gap: SPACE[5],
  },
  focusTools: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACE[1],
    maxWidth: '100%',
  },
  focusRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  focusPage: {
    fontSize: 14,
    letterSpacing: 3,
    minWidth: 64,
    textAlign: 'center',
  },
  emptyTitle: { fontSize: TYPE_SCALE.section, fontWeight: '500' },
  emptyRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 60,
    gap: SPACE[4],
  },
  waveLayer: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  stackWrap: {
    width: 216,
    height: 144,
    marginBottom: SPACE[4],
    position: 'relative',
  },
  stackCard: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 16,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
});
