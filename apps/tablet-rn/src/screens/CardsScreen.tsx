import { BlurView } from 'expo-blur';
import { useAndroidBack } from '../components/androidSystemUi';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AbstractClueFace } from '../components/AbstractClueFace';
import { AppIcon } from '../components/AppIcon';
import { FullscreenCardViewer } from '../components/FullscreenCardViewer';
import { GlassSurface } from '../components/GlassSurface';
import { NightFilterImage } from '../components/NightFilterImage';
import { SingleSideCardCover } from '../components/SingleSideCardCover';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import {
  cardImageSource,
  cardThumbImageSource,
  isCardFaceVisible,
  prefetchCardImages,
} from '../data/pageImages';
import { cardFrontAspectRatio, type ClueCard } from '../data/models';
import { getPref, setPref } from '../data/storage';
import { useTheme } from '../theme/ThemeContext';
import { safeWithDelay, safeWithSequence, useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION, SHAPE } from '../theme/tokens';
import {
  clueCardBorderRadius,
  computeWallCardX,
  computeWallLayout,
  formatCardDisplayTitle,
  layoutJustifiedGridRows,
  WALL_CARD_GAP,
  WALL_SIDE_SCALE,
  WALL_SIDE_SCALE_PORTRAIT,
  type JustifiedGridRow,
  type WallLayoutResult,
} from '../utils/cardsLayout';
import { playSfx } from '../utils/sfx';
import { COLORS, alpha as designAlpha, del } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation, designRuleFor } from '../theme/designAnimation';
import { designGlowFromRule, designSweepAnimation } from '../theme/designEquivalents';
import { DesignGlowLayer, DesignSweepLayer } from '../components/DesignOverlayLayers';
import { MotionText, MotionView, designPalette } from '../theme/cssMotion';

type ViewRef = React.ComponentRef<typeof View>;
type Rect = { x: number; y: number; w: number; h: number };

function orderCards(cards: readonly ClueCard[]): ClueCard[] {
  const groups = new Map<string, ClueCard[]>();
  for (const c of cards) {
    const list = groups.get(c.groupName) ?? [];
    list.push(c);
    groups.set(c.groupName, list);
  }
  const ordered: ClueCard[] = [];
  for (const list of groups.values()) {
    const normal = list.filter((c) => !c.displayName.includes('秘密'));
    const secret = list.filter((c) => c.displayName.includes('秘密'));
    ordered.push(...normal, ...secret);
  }
  return ordered;
}

/** 首尾橡皮筋：越界方向位移 × 0.3 */
function rubber(dx: number, canPrev: boolean, canNext: boolean) {
  'worklet';
  return (dx > 0 && !canPrev) || (dx < 0 && !canNext) ? dx * 0.3 : dx;
}

const THUMB_W = 76;
const THUMB_H = 52;
const WALL_SPRING = { damping: 20, stiffness: 180, mass: 1 };
let cachedCardLayout: 'grid' | 'wall' | null = null;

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

/**
 * 线索海报墙（对照 a-glass/09.png、10.png、11.png）：
 * 空状态叠放虚线卡片；分组过滤 + 暂停分发标记；中心大图选中 + 左右跟手滑切换 + 新到脉动光晕 + 3D 翻背面 + 放大看；
 * 网格总览点卡进入中央焦点层。
 */
export function CardsScreen() {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const isPortrait = window.width < 900;
  const reducedMotion = useAppReducedMotion();
  const sidePad = isPortrait ? 36 : 40;
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 36 : 42;
  const [grid, setGrid] = useState(() => (app.showDemoMode ? false : cachedCardLayout === 'grid'));
  const [cardLayoutReady, setCardLayoutReady] = useState(
    () => app.showDemoMode || cachedCardLayout !== null,
  );
  const [gridRowHeight, setGridRowHeight] = useState<number | null>(null);
  const [gridHostW, setGridHostW] = useState(0);
  const minRowHeight = 120;
  const maxRowHeight = 340;
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const gridScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const gridRowByCard = useRef(new Map<string, number>());
  const rootRef = useRef<ViewRef>(null);
  const cellRefs = useRef(new Map<string, ViewRef>());
  const [rootSize, setRootSize] = useState({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const stripRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [stripW, setStripW] = useState(0);
  const [focus, setFocus] = useState<{ from: Rect | null } | null>(null);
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
    return () => { mounted = false; };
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

  const [activeGroup, setActiveGroup] = useState<string>('ALL');
  const visibleCards = useMemo(() => {
    const base =
      activeGroup === 'ALL'
        ? allOrdered
        : allOrdered.filter((c) => c.groupName === activeGroup);
    const term = query.trim().toLowerCase();
    return base.filter(
      (card) =>
        card.isAvailable &&
        (!term ||
          card.displayName.toLowerCase().includes(term) ||
          String(card.sourceOrder).includes(term)),
    );
  }, [allOrdered, activeGroup, query]);

  const [selectedId, setSelectedId] = useState<string | null>(() => app.pendingFocusCardId);
  const isSearchGrid = searchOpen || selectedId === null;
  const defaultRowHeight = isPortrait ? 184 : isSearchGrid ? 226 : 204;
  const targetRowHeight = Math.max(minRowHeight, Math.min(maxRowHeight, gridRowHeight ?? defaultRowHeight));
  const [viewerCard, setViewerCard] = useState<ClueCard | null>(null);
  const setCardViewerOpenRef = useRef(app.setCardViewerOpen);
  setCardViewerOpenRef.current = app.setCardViewerOpen;
  const isViewerOpen = viewerCard !== null;
  useEffect(() => {
    setCardViewerOpenRef.current?.(isViewerOpen);
  }, [isViewerOpen]);
  useEffect(() => () => {
    setCardViewerOpenRef.current?.(false);
  }, []);
  useAndroidBack(50, searchOpen, () => { setSearchOpen(false); setQuery(''); return true; });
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
  // 设计稿里线索墙有两份原文（同一功能、同一交互）：
  //   `#sG`（frags/b1tab.html:64-101）= 刚收到新卡的「到达」时刻，
  //   `#t5s1..#t5s6`（LocalDM…html:3578-3592）= 静止的卡墙。
  // 真实状态就是「本屏挂载后有过新卡到达」（newlyArrivedIds 由目录新增卡的真实事件集合），
  // 到达过的卡才会带上 .th.new 亮点、顶部 toast 和计数滚动——所以用它区分取值，不按场景名。
  const arrivalDeck = newlyArrivedIds.size > 0;

  const selectedIndex = useMemo(() => {
    if (visibleCards.length === 0) return -1;
    const idx = visibleCards.findIndex((c) => c.cardId === selectedId);
    return idx >= 0 ? idx : 0;
  }, [visibleCards, selectedId]);

  const selectedCard = selectedIndex >= 0 ? visibleCards[selectedIndex]! : null;
  useEffect(() => {
    gridRowByCard.current.clear();
  }, [activeGroup, targetRowHeight, gridHostW, grid, query]);

  const position = useSharedValue(0);
  const [renderCenter, setRenderCenter] = useState(0);
  useAnimatedReaction(
    () => Math.round(position.value),
    (value, previous) => {
      if (value !== previous) runOnJS(setRenderCenter)(value);
    },
  );
  const baseCardH = isPortrait ? 386 : 330;
  const cardH = stageSize.h > 0 ? Math.min(baseCardH, Math.max(220, stageSize.h - 68)) : baseCardH;
  const maxStripW = Math.max(240, window.width - sidePad * 2);
  const sideScale = isPortrait ? WALL_SIDE_SCALE_PORTRAIT : WALL_SIDE_SCALE;
  const cardGap = WALL_CARD_GAP;
  const wallLayout = useMemo(
    () => computeWallLayout(visibleCards, cardH, stageSize.w, sideScale, cardGap),
    [visibleCards, cardH, stageSize.w, sideScale, cardGap],
  );
  const thumbX = useMemo(() => {
    const xs: number[] = [];
    let x = 12;
    for (const c of visibleCards) {
      const ratio = cardFrontAspectRatio(c) ?? 1.5;
      const w = Math.abs(ratio - 1.5) < 0.08 ? THUMB_W : Math.round(THUMB_H * ratio);
      xs.push(x);
      x += w + 10;
    }
    return xs;
  }, [visibleCards]);
  useEffect(() => {
    const gap = Math.abs(position.value - selectedIndex);
    if (selectedIndex >= 0 && gap > 0.001) {
      position.value = grid || gap > 3 ? selectedIndex : withSpring(selectedIndex, WALL_SPRING);
    }
  }, [selectedIndex, grid, position]);
  useEffect(() => {
    if (selectedIndex < 0 || typeof prefetchCardImages !== 'function') return;
    const targets = visibleCards
      .slice(Math.max(0, selectedIndex - 3), Math.min(visibleCards.length, selectedIndex + 5))
      .map((card) => ({ cardId: card.cardId, side: 'front' as const }));
    return prefetchCardImages(app, targets, { scope: 'cards:wall' });
  }, [selectedIndex, visibleCards, app, app.online, app.networkImageVersion]);
  useEffect(() => {
    const c = visibleCards[selectedIndex];
    if (!c || grid || stripW <= 0) return;
    const ratio = cardFrontAspectRatio(c) ?? 1.5;
    const w = Math.abs(ratio - 1.5) < 0.08 ? THUMB_W : Math.round(THUMB_H * ratio);
    stripRef.current?.scrollTo({ x: Math.max(0, thumbX[selectedIndex]! + w / 2 - stripW / 2), animated: true });
  }, [selectedIndex, grid, stripW, thumbX, visibleCards]);

  const gridGap = isPortrait ? 16 : isSearchGrid ? 22 : 20;
  const gridInnerW = Math.max(0, (gridHostW > 0 ? gridHostW : Math.max(320, window.width - (sidePad - 16) * 2)) - 32);
  const gridRows = useMemo(
    () => layoutJustifiedGridRows(visibleCards, gridInnerW, targetRowHeight, gridGap),
    [visibleCards, gridInnerW, targetRowHeight, gridGap],
  );

  const scrollToGridOffset = (offset: number) => {
    gridScroll.current?.scrollTo({ y: offset, animated: false });
  };

  const scrollSelectedRowIntoView = () => {
    const offset = selectedCard ? gridRowByCard.current.get(selectedCard.cardId) : undefined;
    if (offset !== undefined) {
      scrollToGridOffset(offset);
    }
  };

  const renderGridRow = (
    row: JustifiedGridRow,
    rowIndex: number,
    isSearchGridLayout: boolean,
  ) => (
    <View
      key={row.items[0]?.card.cardId ?? `row-${rowIndex}`}
      style={[styles.gridRow, { gap: gridGap }]}
      onLayout={(event) => {
        const offset = event.nativeEvent.layout.y;
        for (const item of row.items) {
          gridRowByCard.current.set(item.card.cardId, offset);
        }
        if (selectedCard && row.items.some((item) => item.card.cardId === selectedCard.cardId)) {
          scrollToGridOffset(offset);
        }
      }}
    >
      {row.items.map((item) => {
        const card = item.card;
        const view = app.cardView(card.cardId);
        const side = card.hasBack && view.showBack ? 'back' : 'front';
        const src = resolveImageSource(cardThumbImageSource(app, card.cardId, side));
        const isGridSel = selectedId !== null && !searchOpen && selectedCard?.cardId === card.cardId;
        return (
          <GridCardCell
            key={card.cardId}
            card={card}
            side={side}
            src={src}
            width={item.width}
            height={item.height}
            isGridSel={isGridSel}
            isFocused={focusedId === card.cardId}
            seen={view.seen}
            nightMode={app.night}
            showDemoMode={app.showDemoMode}
            isSearchGrid={isSearchGridLayout}
            query={query}
            brassColor={palette.brass}
            onPressCard={handleGridCardPress}
            registerCellRef={registerGridCellRef}
          />
        );
      })}
    </View>
  );

  const pendingFocusCardId = app.pendingFocusCardId;
  useEffect(() => {
    if (!pendingFocusCardId) return;
    const target = allOrdered.find((c) => c.cardId === pendingFocusCardId && c.isAvailable);
    if (target) {
      if (activeGroup !== 'ALL' && target.groupName !== activeGroup) {
        setActiveGroup('ALL');
      }
      if (query.length > 0) {
        setQuery('');
        setSearchOpen(false);
      }
      setSelectedId(target.cardId);
    }
    app.clearPendingFocusCard();
  }, [pendingFocusCardId, allOrdered, activeGroup, query, app]);

  useEffect(() => {
    if (!grid || !selectedCard) return;
    const offset = gridRowByCard.current.get(selectedCard.cardId);
    if (offset !== undefined) {
      gridScroll.current?.scrollTo({ y: offset, animated: true });
    }
  }, [grid, selectedCard]);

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
    setSearchOpen(false);
    setQuery('');
  };
  const changeDensity = (scale: number) => {
    if (!Number.isFinite(scale) || scale <= 0) return;
    const nextHeight = Math.round(targetRowHeight * scale);
    setGridRowHeight(Math.max(minRowHeight, Math.min(maxRowHeight, nextHeight)));
  };
  const gridPinch = Gesture.Pinch().onEnd((event) => {
    runOnJS(changeDensity)(event.scale);
  });

  const seenCount = allOrdered.filter((c) => c.isAvailable && app.cardView(c.cardId).seen).length;
  const newCount = allOrdered.filter((c) => c.isAvailable && !app.cardView(c.cardId).seen).length;

  const stepCard = (delta: number) => {
    if (visibleCards.length === 0) return;
    const nextIdx = Math.min(visibleCards.length - 1, Math.max(0, selectedIndex + delta));
    if (nextIdx === selectedIndex) return;
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    setSelectedId(visibleCards[nextIdx]!.cardId);
  };

  const commitIndex = (idx: number) => {
    const c = visibleCards[idx];
    if (!c || c.cardId === selectedCard?.cardId) return;
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    setSelectedId(c.cardId);
  };
  const lastIdx = visibleCards.length - 1;
  const wallWidths = wallLayout.w;
  const startPos = useSharedValue(0);
  const swipeWall = Gesture.Pan()
    .activeOffsetX([-16, 16])
    .failOffsetY([-24, 24])
    .onBegin(() => {
      startPos.value = position.value;
    })
    .onFinalize((_e, success) => {
      if (!success) position.value = withSpring(Math.round(startPos.value), WALL_SPRING);
    })
    .onUpdate((e) => {
      const from = Math.max(0, Math.min(lastIdx, Math.round(startPos.value)));
      const nextIdx = e.translationX < 0 ? Math.min(lastIdx, from + 1) : Math.max(0, from - 1);
      const wf = wallWidths[from] ?? 400;
      const wt = wallWidths[nextIdx] ?? wf;
      const step = Math.max(120, wf / 2 + cardGap + (sideScale * wt) / 2);
      const raw = startPos.value - e.translationX / step;
      position.value = raw < 0 ? raw * 0.3 : raw > lastIdx ? lastIdx + (raw - lastIdx) * 0.3 : raw;
    })
    .onEnd((e) => {
      const from = Math.max(0, Math.min(lastIdx, Math.round(startPos.value)));
      const nextIdx = e.translationX < 0 ? Math.min(lastIdx, from + 1) : Math.max(0, from - 1);
      const wf = wallWidths[from] ?? 400;
      const wt = wallWidths[nextIdx] ?? wf;
      const step = Math.max(120, wf / 2 + cardGap + (sideScale * wt) / 2);
      const moved = startPos.value - e.translationX / step - from;
      const dir = e.velocityX < -500 ? 1 : e.velocityX > 500 ? -1 : moved > 0.3 ? 1 : moved < -0.3 ? -1 : 0;
      const target = Math.max(0, Math.min(lastIdx, from + dir));
      runOnJS(commitIndex)(target);
      position.value = withSpring(target, WALL_SPRING);
    });

  const handleOpenZoom = (card: ClueCard) => {
    setViewerCard(card);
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
    const from = await getCellRect(card.cardId);
    setSelectedId(card.cardId);
    setFocus({ from });
  }, []);
  const openFocusRef = useRef(openFocus);
  openFocusRef.current = openFocus;
  const handleGridCardPress = useCallback((card: ClueCard) => {
    void openFocusRef.current(card);
  }, []);
  const registerGridCellRef = useCallback((cardId: string, node: ViewRef | null) => {
    if (node) cellRefs.current.set(cardId, node);
    else cellRefs.current.delete(cardId);
  }, []);
  // 焦点层在 Shell 的胶囊导航之下渲染，借沉浸模式收起顶/底 chrome
  const focusOpen = focus !== null;
  useEffect(() => {
    if (!focusOpen) return;
    app.toggleImmersive(true);
    return () => app.toggleImmersive(false);
  }, [focusOpen, app]);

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
            <MotionView
              key={index}
              style={[StyleSheet.absoluteFill, outlineFloatMotions[index] ?? null]}
            >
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
        <Text style={[styles.emptyTitle, { color: palette.ink3, fontFamily: FONT.disp }]}>
          还没有线索卡
        </Text>
      </View>
    );
  }

  const focusedId = focus && selectedCard ? selectedCard.cardId : null;

  return (
    <View
      ref={rootRef}
      style={styles.root}
      onLayout={(e) =>
        setRootSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
      }
    >
      {/* 居中大标题 */}
      <View style={[styles.header, { top: isPortrait ? 110 : topPad }]}>
        <Text
          style={[
            styles.title,
            {
              color: palette.ink,
              fontFamily: FONT.disp,
              fontSize: isPortrait ? 32 : 30,
              letterSpacing: 9,
              paddingLeft: 9,
            },
          ]}
        >
          线索
        </Text>
      </View>

      {/* 左：分组过滤弹簧胶囊（搜索展开时平滑退隐由整条搜索框取代） / 右：搜索 + 切换总览胶囊 */}
      <View
        style={[
          styles.toolbar,
          {
            top: isPortrait ? 172 : 108,
            paddingLeft: sidePad,
            paddingRight: isPortrait ? sidePad : sidePad + 98,
            opacity: searchOpen ? 0 : 1,
          },
        ]}
        pointerEvents={searchOpen ? 'none' : 'auto'}
      >
        <FilterBar
          activeGroup={activeGroup}
          availableTotal={availableTotal}
          groups={groups}
          reducedMotion={reducedMotion}
          onSelect={(groupName, firstCardId) => {
            playSfx('tap');
            setActiveGroup(groupName);
            if (firstCardId) setSelectedId(firstCardId);
          }}
        />
      </View>

      {searchOpen ? (
        <View
          style={[
            styles.searchExpandedWrap,
            {
              top: isPortrait ? 172 : 108,
              left: sidePad,
              right: sidePad + 98,
            },
          ]}
        >
          <GlassSurface borderRadius={999} style={styles.searchBarGlass}>
            <AppIcon name="search" size={16} color={palette.ink3} />
            <TextInput
              testID="cards-search-input"
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder="搜索线索…"
              placeholderTextColor={palette.ink3}
              style={[
                styles.searchInputInline,
                { color: palette.ink, fontFamily: FONT.sans },
                Platform.OS === 'web'
                  ? ({ outlineStyle: 'none' } as unknown as Record<string, unknown>)
                  : null,
              ]}
            />
            <Pressable
              testID="cards-search-close"
              onPress={() => {
                playSfx('tap');
                closeSearch();
              }}
              accessibilityRole="button"
              accessibilityLabel="收起搜索"
              hitSlop={6}
              style={styles.toolIconBtn}
            >
              <AppIcon name="x" size={15} color={palette.ink2} />
            </Pressable>
          </GlassSurface>
        </View>
      ) : null}

      <View
        style={[
          styles.toolsWrap,
          {
            top: searchOpen && isPortrait
              ? 172
              : isPortrait
                ? insets.top > 0
                  ? insets.top + 12
                  : 30
                : 108,
            right: isPortrait && !searchOpen ? 80 : sidePad,
          },
        ]}
      >
        <GlassSurface borderRadius={999} style={[styles.toolsGlass, arrivalDeck ? null : styles.toolsGlassWall]}>
          {!searchOpen ? (
            <Pressable
              testID="cards-search-btn"
              onPress={() => {
                playSfx('tap');
                setSearchOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="搜索"
              hitSlop={7}
              style={[styles.toolIconBtn, arrivalDeck ? null : styles.toolIconBtnWall]}
            >
              <AppIcon name="search" size={17} color={palette.ink2} />
            </Pressable>
          ) : null}
          <Pressable
            testID="cards-layout-btn"
            onPress={() => {
              playSfx('tap');
              chooseLayout(!grid);
            }}
            accessibilityRole="button"
            accessibilityLabel={grid ? '轮播浏览' : '网格总览'}
            accessibilityState={{ selected: grid }}
            hitSlop={7}
            style={[
              styles.toolIconBtn,
              arrivalDeck ? null : styles.toolIconBtnWall,
              grid
                ? {
                    backgroundColor: palette.isDark
                      ? designAlpha(COLORS.night.ink, 0.12)
                      : designAlpha(COLORS.night.text, 0.12),
                  }
                : null,
            ]}
          >
            <AppIcon name={grid ? 'carousel' : 'grid'} size={17} color={grid ? palette.ink : palette.ink2} />
          </Pressable>
        </GlassSurface>
      </View>

      <View
        style={[
          styles.stage,
          {
            marginTop: isPortrait ? 276 : grid && (searchOpen || selectedId === null) ? 186 : grid ? 182 : 186,
            marginBottom: grid && visibleCards.length > 0
              ? 0
              : isPortrait
                ? 196
                : grid && (searchOpen || selectedId === null)
                  ? 146
                  : 190,
          },
        ]}
        onLayout={(e) =>
          setStageSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
        }
      >
        {!cardLayoutReady ? null : grid ? (
          <View
            onLayout={(e) => setGridHostW(e.nativeEvent.layout.width)}
            style={[
              styles.gridHost,
              {
                top: -8,
                bottom: 0,
                left: sidePad - 16,
                right: sidePad - 16,
                borderColor: palette.line,
                backgroundColor:
                  visibleCards.length === 0
                    ? palette.isDark
                      ? designAlpha(APP_COLORS.white, 0.025)
                      : designAlpha(COLORS.night.text, 0.03)
                    : 'transparent',
                borderWidth: visibleCards.length === 0 ? 1 : 0,
                overflow: visibleCards.length === 0 ? 'hidden' : 'visible',
              },
            ]}
          >
            {visibleCards.length === 0 ? (
              <View style={styles.gridNoMatch}>
                <Text style={[styles.gridNoMatchTitle, { color: palette.ink3, fontFamily: FONT.sans }]}>
                  没有匹配的线索卡
                </Text>
                <View style={styles.gridNoMatchChips}>
                  {[
                    { key: 'ALL', label: '全部' },
                    ...groups.filter((g) => !g.paused).map((g) => ({ key: g.name, label: g.name })),
                  ].map((chip) => (
                    <Pressable
                      key={chip.key}
                      accessibilityRole="button"
                      accessibilityLabel={`筛选 ${chip.label}`}
                      accessibilityState={{ selected: activeGroup === chip.key }}
                      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
                      onPress={() => {
                        playSfx('tap');
                        setQuery('');
                        setActiveGroup(chip.key);
                      }}
                      style={[
                        styles.gridNoMatchChip,
                        { borderColor: palette.line, backgroundColor: palette.inkFaint },
                      ]}
                    >
                      <Text style={{ fontSize: 12.5, color: palette.ink2, fontFamily: FONT.sans }}>
                        {chip.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
            <GestureDetector gesture={gridPinch}>
              <ScrollView
                ref={gridScroll}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={[
                  styles.gridList,
                  {
                    gap: gridGap,
                    padding: 0,
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: Math.max(
                      120,
                      insets.bottom + (selectedId !== null && !searchOpen ? (isPortrait ? 196 : 176) : 110),
                    ),
                  },
                ]}
                onContentSizeChange={scrollSelectedRowIntoView}
              >
                {gridRows.map((row, rowIndex) => renderGridRow(row, rowIndex, isSearchGrid))}
              </ScrollView>
            </GestureDetector>
            )}
          </View>
        ) : stageSize.h > 0 ? (
          <GestureDetector gesture={swipeWall}>
            <Animated.View style={StyleSheet.absoluteFill}>
              {visibleCards.map((card, idx) => {
                if (Math.abs(idx - renderCenter) > 4 && Math.abs(idx - selectedIndex) > 4) return null;
                const viewState = app.cardView(card.cardId);
                const isCenter = idx === selectedIndex;
                return (
                  <WallCard
                    key={card.cardId}
                    card={card}
                    idx={idx}
                    position={position}
                    layout={wallLayout}
                    cardH={cardH}
                    stage={stageSize}
                    isPortrait={isPortrait}
                    sideScale={sideScale}
                    seen={viewState.seen}
                    showBack={viewState.showBack}
                    isFresh={effectiveFreshIds.has(card.cardId)}
                    deckArrival={arrivalDeck}
                    isWing={!isCenter}
                    onSelect={() => {
                      playSfx('tap');
                      if (Platform.OS !== 'web') void Haptics.selectionAsync();
                      if (isCenter) {
                        handleOpenZoom(card);
                      } else {
                        setSelectedId(card.cardId);
                      }
                    }}
                    actions={
                      isCenter ? (
                        <>
                          <Pressable
                            testID="cards-wall-seen-btn"
                            onPress={() => {
                              playSfx('tap');
                              void app.toggleCardSeen(card.cardId);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={viewState.seen ? '取消已看过' : '标为已看过'}
                            accessibilityState={{ selected: viewState.seen }}
                          >
                            <GlassSurface borderRadius={22} style={styles.wallActionPillBtn}>
                              <Text
                                style={[
                                  styles.barBtnText,
                                  {
                                    color: viewState.seen ? palette.brass : palette.ink,
                                    fontFamily: FONT.sans,
                                  },
                                ]}
                              >
                                {viewState.seen ? '取消已看过' : '标为已看过'}
                              </Text>
                            </GlassSurface>
                          </Pressable>
                          <Pressable
                            testID="cards-flip-btn"
                            onPress={() => {
                              playSfx('tap');
                              handleFlip(card);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="翻面"
                          >
                            {/* 设计稿 `.acts span` 直接带 .glass 类：panel 74% + 墨 9% 描边，
                                不是实色 tint2A1216 84% + line 描边（`all.src.html:53`）。 */}
                            <GlassSurface borderRadius={22} style={styles.roundBtn}>
                              <AppIcon name="flip" size={18} color={palette.ink} />
                            </GlassSurface>
                          </Pressable>
                        </>
                      ) : null
                    }
                  />
                );
              })}
            </Animated.View>
          </GestureDetector>
        ) : null}
      </View>

      {selectedCard && (!grid || (selectedId !== null && !searchOpen)) ? (
        <View style={[styles.barWrap, { bottom: isPortrait ? 124 : grid ? 104 : 110, maxWidth: grid ? '92%' : maxStripW }]}>
          <GlassSurface borderRadius={grid ? 999 : 22} style={grid ? styles.barGlass : [styles.stripGlass, { maxWidth: maxStripW }]}>
            {grid ? (
              <View style={styles.barRow}>
                <Text style={[styles.barTitle, styles.barDesc, { color: palette.ink2, fontFamily: FONT.sans }]} numberOfLines={1}>
                  {selectedCard.groupName} · 第 {selectedCard.sourceOrder} 张
                </Text>
                <Pressable
                  testID="cards-bar-seen-btn"
                  accessibilityRole="button"
                  accessibilityLabel={app.cardView(selectedCard.cardId).seen ? '取消已看过' : '标为已看过'}
                  accessibilityState={{ selected: app.cardView(selectedCard.cardId).seen }}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  onPress={() => { playSfx('tap'); void app.toggleCardSeen(selectedCard.cardId); }}
                  style={[styles.barGhostBtn, { borderColor: palette.line }]}
                >
                  <Text style={[styles.barBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                    {app.cardView(selectedCard.cardId).seen ? '取消已看过' : '标为已看过'}
                  </Text>
                </Pressable>
                <Pressable
                  testID="cards-bar-flip-btn"
                  accessibilityRole="button"
                  accessibilityLabel={
                    !selectedCard.hasBack
                      ? (app.cardView(selectedCard.cardId).showBack ? '合上卡背' : '翻面')
                      : app.cardView(selectedCard.cardId).showBack
                        ? '看正面'
                        : '翻到背面'
                  }
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  onPress={() => { playSfx('tap'); handleFlip(selectedCard); }}
                  style={[styles.barGhostBtn, { borderColor: palette.line }]}
                >
                  <Text style={[styles.barBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                    {!selectedCard.hasBack
                      ? (app.cardView(selectedCard.cardId).showBack ? '合上卡背' : '翻面')
                      : app.cardView(selectedCard.cardId).showBack
                        ? '看正面'
                        : '翻到背面'}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={[styles.stripOuter, { maxWidth: maxStripW }]}>
                <StripWaveSweep
                  active={newlyArrivedIds.size > 0}
                  triggerKey={[...newlyArrivedIds].join('|')}
                  reducedMotion={reducedMotion}
                />
                <ScrollView
                  ref={stripRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  onLayout={(e) => setStripW(e.nativeEvent.layout.width)}
                  style={{ maxWidth: maxStripW }}
                  contentContainerStyle={styles.strip}
                >
                  {visibleCards.map((c, i) => {
                    const cur = i === selectedIndex;
                    const v = app.cardView(c.cardId);
                    const isFresh = effectiveFreshIds.has(c.cardId);
                    const justDropped = newlyArrivedIds.has(c.cardId);
                    return (
                      <StripThumb
                        key={c.cardId}
                        card={c}
                        cur={cur}
                        showBack={v.showBack}
                        isFresh={isFresh}
                        animateDrop={justDropped}
                        reducedMotion={reducedMotion}
                        onPress={() => {
                          playSfx('tap');
                          setSelectedId(c.cardId);
                        }}
                      />
                    );
                  })}
                </ScrollView>
              </View>
            )}
          </GlassSurface>
        </View>
      ) : null}

      {focus && selectedCard && rootSize.w > 0 ? (
        <FocusLayer
          cards={visibleCards}
          index={selectedIndex}
          from={focus.from}
          size={rootSize}
          onStep={stepCard}
          onFlip={handleFlip}
          getRect={getCellRect}
          onClosed={() => setFocus(null)}
        />
      ) : null}

      <CardsArrivalToast message={toast} top={topPad} reducedMotion={reducedMotion} />

      {viewerCard ? (
        <FullscreenCardViewer
          card={viewerCard}
          onFlip={(card) => handleFlip(card)}
          onClose={() => setViewerCard(null)}
          onCardViewed={(cardId) => {
            void app.inspectCard(cardId, 'cards');
          }}
        />
      ) : null}
    </View>
  );
}

const GridCardCell = React.memo(function GridCardCell({
  card,
  side,
  src,
  width,
  height,
  isGridSel,
  isFocused,
  seen,
  nightMode,
  showDemoMode,
  isSearchGrid,
  query,
  brassColor,
  onPressCard,
  registerCellRef,
}: {
  card: ClueCard;
  side: 'front' | 'back';
  src: ReturnType<typeof resolveImageSource>;
  width: number;
  height: number;
  isGridSel: boolean;
  isFocused: boolean;
  seen: boolean;
  nightMode: ReturnType<typeof useAppState>['night'];
  showDemoMode: boolean;
  isSearchGrid: boolean;
  query: string;
  brassColor: string;
  onPressCard: (card: ClueCard) => void;
  registerCellRef: (cardId: string, node: ViewRef | null) => void;
}) {
  const showBack = side === 'back';
  const cardRadius = clueCardBorderRadius(width);
  return (
    <Pressable
      ref={(node) => registerCellRef(card.cardId, node as ViewRef | null)}
      accessibilityRole="button"
      accessibilityLabel={formatCardDisplayTitle(card)}
      onPress={() => onPressCard(card)}
      style={[
        styles.gridCard,
        {
          width,
          height,
          opacity: isFocused ? 0 : seen ? 0.72 : 1,
          borderRadius: cardRadius,
          borderWidth: Platform.OS !== 'web' && isGridSel ? 2 : 0,
          borderColor: Platform.OS !== 'web' && isGridSel ? brassColor : 'transparent',
          transform: isGridSel ? [{ translateY: -4 }] : undefined,
        },
        Platform.OS === 'web'
          ? ({
              // 设计稿：#t5s4 `.gface` 0.68；#t5s3 `.scard` 0.65；
              // 背面 `.scard.back`/`.gface.b` 0.78 + inset 1px ink 16%。
              boxShadow: isGridSel
                ? `0 28px 50px -22px ${designAlpha(APP_COLORS.black, 0.85)}, 0 0 0 2px ${brassColor}`
                : showBack
                  ? `0 20px 44px -22px ${designAlpha(APP_COLORS.black, 0.78)}, inset 0 0 0 1px ${designAlpha(COLORS.night.ink, 0.16)}`
                  : `0 20px 44px -22px ${designAlpha(APP_COLORS.black, isSearchGrid ? 0.65 : 0.68)}`,
            } as unknown as Record<string, unknown>)
          : null,
      ]}
    >
      <View style={[styles.gridCardClip, { borderRadius: Math.max(4, cardRadius - 1) }]}>
        {!isCardFaceVisible(card, showBack) ? (
          <SingleSideCardCover card={card} compact />
        ) : src && !showDemoMode ? (
          <NightFilterImage
            source={src}
            nightMode={nightMode}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={0}
            recyclingKey={`grid-fg-${card.cardId}-${side}`}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <AbstractClueFace
            card={card}
            back={showBack}
            compact
            wireframeBack={isSearchGrid}
            highlightQuery={query}
            gridVariant={isSearchGrid ? 'search' : 'grid'}
          />
        )}
      </View>
      {!seen ? <CornerNewDot compact /> : null}
    </Pressable>
  );
});

/** 正反面 3D 翻转（rotateY），两面叠放在父容器内 */
const FlipFace = React.memo(function FlipFace({
  card,
  showBack,
  wireframeBack = false,
  artVariant = 'wall',
}: {
  card: ClueCard;
  showBack: boolean;
  wireframeBack?: boolean;
  artVariant?: 'arrival' | 'wall';
}) {
  const app = useAppState();
  const flipVal = useSharedValue(showBack ? 1 : 0);

  useEffect(() => {
    flipVal.value = withTiming(showBack ? 1 : 0, timing('common.spring380'));
  }, [showBack, flipVal]);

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

  const frontSrc = resolveImageSource(cardImageSource(app, card.cardId, 'front'));
  const backSrc = card.hasBack ? resolveImageSource(cardImageSource(app, card.cardId, 'back')) : null;
  const frontEl = frontSrc ? (
    <NightFilterImage
      source={frontSrc}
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
          {frontEl}
        </Animated.View>
      </>
    );
  }

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, frontFlipStyle]}>
        {frontEl}
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, backFlipStyle]}>
        {backEl}
      </Animated.View>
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

function WallCard({
  card,
  idx,
  position,
  layout,
  cardH,
  stage,
  isPortrait,
  sideScale,
  seen,
  showBack,
  isFresh,
  deckArrival,
  isWing = false,
  onSelect,
  actions,
}: {
  card: ClueCard;
  idx: number;
  position: SharedValue<number>;
  layout: WallLayoutResult;
  cardH: number;
  stage: { w: number; h: number };
  isPortrait: boolean;
  sideScale: number;
  seen: boolean;
  showBack: boolean;
  isFresh: boolean;
  /** 卡墙处于「刚收到新卡」真实状态（newlyArrivedIds 非空）：取 `#sG` 原文，否则取 `#t5s*`。 */
  deckArrival: boolean;
  isWing?: boolean;
  onSelect: () => void;
  actions: React.ReactNode;
}) {
  const palette = useTheme();
  const { w, h, P, cardGap } = layout;
  const width = w[idx]!;
  const height = h[idx] ?? cardH;
  // 设计稿 `#t5s1 .th.new { animation: b1tab_land .9s cubic-bezier(.25,1.4,.4,1) both }`：
  //  0%{translateY(-300px) scale(2.4) opacity 0, filter:blur(10px)}
  //  60%{opacity 1, filter:blur(0)}  100%{transform:none; opacity 1}
  // 关键帧原文（transform/opacity）直接搬；`filter` 按裁决第 2 条用等效：
  // web 保留同一个 blur 滤镜、按 60% 刻度（keyframe 的 60% × 900ms = 540ms）递减，
  // 原生没有等价滤镜，观感由关键帧自带的「透明度 + 缩放」交叉淡入承担（账本里写了原因）。
  const reducedMotion = useAppReducedMotion();
  const landRule = designRuleFor('b1tab_land');
  const landMotion = useMemo(
    () => (isFresh ? designAnimation('b1tab_land', '#sG .th.new', { reducedMotion }) : null),
    [isFresh, reducedMotion],
  );
  // 设计稿 `#t5s1 .wave.go { animation: t5wave 1s ease-out }`：时长/曲线取那条声明原文。
  const waveRule = designRuleFor('t5wave');
  const waveMotion = useMemo(
    () =>
      isFresh && waveRule
        ? designSweepAnimation(-0.6, 1.6, {
            duration: waveRule.duration,
            easing: waveRule.easing,
            fadeOut: true,
            reducedMotion,
          })
        : null,
    [isFresh, reducedMotion, waveRule],
  );
  const [blurPx, setBlurPx] = useState(0);
  useEffect(() => {
    if (!isFresh || reducedMotion || Platform.OS !== 'web' || !landRule) return undefined;
    const settleAt = landRule.duration * 0.6;
    setBlurPx(10);
    const steps: Array<ReturnType<typeof setTimeout>> = [
      setTimeout(() => setBlurPx(7), Math.round(settleAt * 0.3)),
      setTimeout(() => setBlurPx(3), Math.round(settleAt * 0.6)),
      setTimeout(() => setBlurPx(0), Math.round(settleAt)),
    ];
    return () => steps.forEach(clearTimeout);
  }, [isFresh, landRule, reducedMotion]);

  const wrapStyle = useAnimatedStyle(() => {
    const d = Math.abs(idx - position.value);
    const tx = computeWallCardX(position.value, idx, w, P, sideScale, cardGap);
    return {
      opacity: interpolate(d, [0, 1], [1, deckArrival ? 0.8 : 0.82], Extrapolation.CLAMP),
      transform: [
        { translateX: tx },
        {
          scale: interpolate(d, [0, 1], [1, sideScale], Extrapolation.CLAMP),
        },
      ],
    };
  });
  const ringStyle = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(idx - position.value), [0, 1], [1, 0], Extrapolation.CLAMP),
  }));
  const actionStyle = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(idx - position.value), [0, 0.5], [1, 0], Extrapolation.CLAMP),
  }));

  const wallRadius = clueCardBorderRadius(width);

  return (
    <Animated.View
      style={[
        styles.tileOuter,
        {
          left: (stage.w - width) / 2,
          top: (cardH - height) / 2,
          width,
          height,
          borderRadius: wallRadius,
          shadowColor: isFresh ? palette.brass : APP_COLORS.black,
          shadowOpacity: isFresh ? 0.55 : 0.45,
          zIndex: isWing ? 1 : 10,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: `0 30px 60px -28px ${designAlpha(APP_COLORS.black, deckArrival ? 0.9 : 0.78)}`,
            } as unknown as Record<string, unknown>)
          : null,
        wrapStyle,
      ]}
    >
      <MotionView
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web' && blurPx > 0
            ? ({ filter: `blur(${blurPx}px)` } as unknown as Record<string, unknown>)
            : null,
          landMotion ?? null,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${formatCardDisplayTitle(card)}${!seen || isFresh ? '，未读' : ''}${showBack ? '，背面' : ''}`}
          accessibilityState={{ selected: !isWing }}
          onPress={onSelect}
          style={StyleSheet.absoluteFill}
        >
          <View style={[styles.tileFrame, { borderRadius: wallRadius }]}>
            <FlipFace card={card} showBack={showBack} wireframeBack={isWing} artVariant={deckArrival ? 'arrival' : 'wall'} />
          </View>
          {!seen || isFresh ? <CornerNewDot arrival={deckArrival} /> : null}
        </Pressable>
        {/*
          设计稿 `#t5s1 .wave` 是首张线索卡落入时的一道金字扫光：
          `background: linear-gradient(90deg, transparent, brass 34%, transparent); background-size: 45% 100%`
          + `animation: t5wave 1s ease-out`（`-60% → 160%` 的背景位移 + 透明度 1→0）。
          `background-position` 无法插值（裁决第 2 条）→ 换成一整层渐变自己平移的等效层。
        */}
        {isFresh ? (
          <DesignSweepLayer
            animation={waveMotion}
            colors={['transparent', designAlpha(palette.brass, 0.34), 'transparent']}
            width="45%"
            skew="0deg"
            style={styles.waveLayer}
          />
        ) : null}
      </MotionView>
      {actions ? (
        <Animated.View
          style={[styles.tileActions, deckArrival ? null : styles.tileActionsWall, actionStyle]}
          pointerEvents="box-none"
        >
          {actions}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

/**
 * 网格点卡后的中央焦点层：卡片从格子飞到屏幕中央，点卡翻面，左右跟手换卡，双指放大。
 */
function FocusLayer({
  cards,
  index,
  from,
  size,
  onStep,
  onFlip,
  getRect,
  onClosed,
}: {
  cards: ClueCard[];
  index: number;
  from: Rect | null;
  size: { w: number; h: number };
  onStep: (delta: number) => void;
  onFlip: (card: ClueCard) => void;
  getRect: (cardId: string) => Promise<Rect | null>;
  onClosed: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const win = useWindowDimensions();
  const card = cards[index]!;
  const maxW = win.width * 0.62;
  const maxH = win.height * 0.58;
  const slotW = maxW + 28;
  const fit = (c: ClueCard) => {
    const r = cardFrontAspectRatio(c) ?? 1.5;
    const w = Math.min(maxW, maxH * r);
    return { w, h: w / r };
  };
  const cur = fit(card);
  const regionTop = Math.max(8, (size.h - maxH - 64) / 2 - 6);
  const cx = size.w / 2;
  const cy = regionTop + maxH / 2;

  const p = useSharedValue(0);
  const fromDx = useSharedValue(from ? from.x + from.w / 2 - cx : 0);
  const fromDy = useSharedValue(from ? from.y + from.h / 2 - cy : 0);
  const fromS = useSharedValue(from ? from.w / cur.w : 0.9);
  const drag = useSharedValue(0);
  const zs = useSharedValue(1);
  const zsSaved = useSharedValue(1);
  const zx = useSharedValue(0);
  const zy = useSharedValue(0);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const canPrev = useSharedValue(index > 0);
  const canNext = useSharedValue(index < cards.length - 1);
  const hit = useSharedValue({ l: 0, t: 0, w: 0, h: 0 });
  const closing = useRef(false);

  useEffect(() => {
    p.value = withTiming(1, timing('common.settle320'));
  }, [p]);

  useEffect(() => {
    canPrev.value = index > 0;
    canNext.value = index < cards.length - 1;
    hit.value = { l: (size.w - cur.w) / 2, t: regionTop + (maxH - cur.h) / 2, w: cur.w, h: cur.h };
    zs.value = 1;
    zsSaved.value = 1;
    zx.value = 0;
    zy.value = 0;
  }, [index, cards.length, size.w, cur.w, cur.h, regionTop, maxH, canPrev, canNext, hit, zs, zsSaved, zx, zy]);

  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    zs.value = withTiming(1, APP_MOTION.inOutQuick);
    zx.value = withTiming(0, APP_MOTION.inOutQuick);
    zy.value = withTiming(0, APP_MOTION.inOutQuick);
    const r = await getRect(card.cardId);
    fromDx.value = r ? r.x + r.w / 2 - cx : 0;
    fromDy.value = r ? r.y + r.h / 2 - cy : 0;
    fromS.value = r ? r.w / cur.w : 0.9;
    p.value = withTiming(0, APP_MOTION.progressSettle, (finished) => {
      if (finished) runOnJS(onClosed)();
    });
  };

  useAndroidBack(85, true, () => { void close(); return true; });

  const stageW = win.width;
  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      zs.value = Math.min(4, Math.max(1, zsSaved.value * e.scale));
    })
    .onEnd(() => {
      zsSaved.value = zs.value;
      if (zs.value <= 1.02) {
        zs.value = withSpring(1);
        zsSaved.value = 1;
        zx.value = withSpring(0);
        zy.value = withSpring(0);
      }
    });

  const pan = Gesture.Pan()
    .maxPointers(1)
    .onStart(() => {
      panX.value = zx.value;
      panY.value = zy.value;
    })
    .onUpdate((e) => {
      if (zs.value > 1.05) {
        zx.value = panX.value + e.translationX;
        zy.value = panY.value + e.translationY;
      } else {
        drag.value = rubber(e.translationX, canPrev.value, canNext.value);
      }
    })
    .onEnd((e) => {
      if (zs.value > 1.05) return;
      if ((e.translationX < -stageW / 3 || e.velocityX < -600) && canNext.value) {
        runOnJS(onStep)(1);
      } else if ((e.translationX > stageW / 3 || e.velocityX > 600) && canPrev.value) {
        runOnJS(onStep)(-1);
      }
    })
    .onFinalize(() => {
      // 与槽位 tx 同一条弹簧：换卡时两者叠加连续
      drag.value = withSpring(0, MOTION.springConfig);
    });

  const flipCurrent = () => onFlip(card);
  const tap = Gesture.Tap()
    .maxDuration(260)
    .onEnd((e, success) => {
      if (!success) return;
      if (zs.value > 1.05) {
        zs.value = withTiming(1, APP_MOTION.revealSettle);
        zsSaved.value = 1;
        zx.value = withTiming(0, APP_MOTION.revealSettle);
        zy.value = withTiming(0, APP_MOTION.revealSettle);
        return;
      }
      const h = hit.value;
      if (e.x >= h.l && e.x <= h.l + h.w && e.y >= h.t && e.y <= h.t + h.h) {
        runOnJS(flipCurrent)();
      } else {
        runOnJS(close)();
      }
    });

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
    pointerEvents: zs.value > 1.05 ? 'none' : 'box-none',
  }));

  const view = app.cardView(card.cardId);

  return (
    <View style={styles.focusRoot}>
      <Animated.View style={[StyleSheet.absoluteFill, backdropStyle]} pointerEvents="none">
        <BlurView
          intensity={40}
          tint={palette.isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.scrim }]} />
      </Animated.View>

      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, tap)}>
        <Animated.View style={StyleSheet.absoluteFill}>
          <Animated.View
            style={[{ position: 'absolute', left: 0, top: regionTop, width: size.w, height: maxH }, flyStyle]}
          >
            {[-1, 0, 1].map((d) => {
              const c = cards[index + d];
              if (!c) return null;
              const s = fit(c);
              return (
                <FocusSlot
                  key={c.cardId}
                  card={c}
                  delta={d}
                  slotW={slotW}
                  w={s.w}
                  h={s.h}
                  left={(size.w - s.w) / 2}
                  top={(maxH - s.h) / 2}
                  drag={drag}
                  p={p}
                  zs={zs}
                  zx={zx}
                  zy={zy}
                />
              );
            })}
          </Animated.View>
        </Animated.View>
      </GestureDetector>

      <Animated.View
        style={[styles.focusRow, { top: regionTop + maxH + 18 }, rowStyle]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={view.seen ? '取消已看过' : '标为已看过'}
          accessibilityState={{ selected: view.seen }}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={() => { playSfx('tap'); void app.toggleCardSeen(card.cardId); }}
        >
          <GlassSurface borderRadius={20} style={styles.barBtn}>
            <Text style={[styles.barBtnText, { color: view.seen ? palette.brass : palette.ink, fontFamily: FONT.sans }]}>
              {view.seen ? '取消已看过' : '标为已看过'}
            </Text>
          </GlassSurface>
        </Pressable>
        <Text style={[styles.focusPage, { color: palette.ink3 }]}>
          {index + 1} / {cards.length}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            !card.hasBack
              ? (view.showBack ? '合上卡背' : '翻面')
              : view.showBack
                ? '看正面'
                : '翻面'
          }
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={() => onFlip(card)}
          style={[styles.barPrimaryBtn, { backgroundColor: palette.brass }]}
        >
          <AppIcon name="flip" size={15} color={palette.on} />
          <Text style={[styles.barBtnText, { color: palette.on, fontWeight: '600' }]}>
            {!card.hasBack
              ? (view.showBack ? '合上卡背' : '翻面')
              : view.showBack
                ? '看正面'
                : '翻面'}
          </Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

function FocusSlot({
  card,
  delta,
  slotW,
  w,
  h,
  left,
  top,
  drag,
  p,
  zs,
  zx,
  zy,
}: {
  card: ClueCard;
  delta: number;
  slotW: number;
  w: number;
  h: number;
  left: number;
  top: number;
  drag: SharedValue<number>;
  p: SharedValue<number>;
  zs: SharedValue<number>;
  zx: SharedValue<number>;
  zy: SharedValue<number>;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const tx = useSharedValue(delta * slotW);
  const center = useSharedValue(delta === 0 ? 1 : 0);
  const mounted = useSharedValue(delta === 0 ? 1 : 0);

  useEffect(() => {
    tx.value = withSpring(delta * slotW, MOTION.springConfig);
    center.value = withTiming(delta === 0 ? 1 : 0, APP_MOTION.cardIn);
    mounted.value = withTiming(1, APP_MOTION.cardIn);
  }, [delta, slotW, tx, center, mounted]);

  const style = useAnimatedStyle(() => ({
    opacity: interpolate(center.value, [0, 1], [0.5 * p.value * mounted.value, 1]),
    transform: [
      { translateX: tx.value + drag.value + zx.value * center.value },
      { translateY: zy.value * center.value },
      { scale: (0.9 + 0.1 * center.value) * (1 + (zs.value - 1) * center.value) },
    ],
  }));

  const pulseMotion = delta === 0
    ? designAnimation('t5pulse', '#t5s5 .th.pulse', { palette: designPalette(palette), reducedMotion })
    : null;
  const pulseGlow = delta === 0
    ? designGlowFromRule('t5pulse', 1, { reducedMotion })
    : null;

  return (
    <MotionView style={[styles.focusSlot, { left, top, width: w, height: h }, pulseMotion]}>
      <DesignGlowLayer
        animation={pulseGlow}
        color={palette.brass}
        borderRadius={10}
        spread={4}
      />
      <Animated.View style={[StyleSheet.absoluteFill, style]}>
        <View style={styles.focusFrame}>
          <FlipFace card={card} showBack={app.cardView(card.cardId).showBack} />
        </View>
        {!app.cardView(card.cardId).seen ? <CornerNewDot /> : null}
      </Animated.View>
    </MotionView>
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
    () =>
      rollCount === 0
        ? null
        : designAnimation('b1tab_roll', null, { palette: designPalette(palette) }),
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

function FilterBar({
  activeGroup,
  availableTotal,
  groups,
  reducedMotion,
  onSelect,
}: {
  activeGroup: string;
  availableTotal: number;
  groups: { name: string; list: ClueCard[]; paused: boolean }[];
  reducedMotion: boolean;
  onSelect: (groupName: string, firstCardId?: string) => void;
}) {
  const palette = useTheme();
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const [scrollX, setScrollX] = useState(0);
  const [containerW, setContainerW] = useState(0);
  const [contentW, setContentW] = useState(0);
  const indX = useSharedValue(0);
  const indW = useSharedValue(0);
  const initializedRef = useRef(false);
  const showRightFade = contentW > containerW + 2 && scrollX < contentW - containerW - 4;

  const cur = layouts[activeGroup];
  useEffect(() => {
    if (!cur) return;
    if (!initializedRef.current || reducedMotion) {
      initializedRef.current = true;
      indX.value = cur.x;
      indW.value = cur.w;
      return;
    }
    indX.value = withTiming(cur.x, timing('common.tab450'));
    indW.value = withTiming(cur.w, timing('common.tab450'));
  }, [cur?.x, cur?.w, indW, indX, reducedMotion]);

  const indStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indX.value }],
    width: indW.value,
  }));

  const onChipLayout = (key: string) => (e: { nativeEvent: { layout: { x: number; width: number } } }) => {
    const { x, width } = e.nativeEvent.layout;
    setLayouts((prev) => {
      const old = prev[key];
      if (old && old.x === x && old.w === width) return prev;
      return { ...prev, [key]: { x, w: width } };
    });
  };

  return (
    <View style={styles.groupBarWrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onLayout={(e) => setContainerW(e.nativeEvent.layout.width)}
        onContentSizeChange={(w) => setContentW(w)}
        onScroll={(e) => setScrollX(e.nativeEvent.contentOffset.x)}
        style={styles.groupScroll}
        contentContainerStyle={styles.groupWrapScroll}
      >
      <GlassSurface borderRadius={999} style={styles.filtersGlass}>
        <View style={styles.filtersRow}>
          {cur ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.filterInd,
                {
                  backgroundColor: designAlpha(palette.ink, 0.12),
                },
                indStyle,
              ]}
            />
          ) : null}

          <Pressable
            testID="cards-filter-ALL"
            accessibilityRole="button"
            accessibilityLabel={`全部 ${availableTotal} 张`}
            accessibilityState={{ selected: activeGroup === 'ALL' }}
            hitSlop={{ top: 7, bottom: 7 }}
            onLayout={onChipLayout('ALL')}
            onPress={() => onSelect('ALL')}
            style={styles.filterBtn}
          >
            <Text
              style={[
                styles.filterLabel,
                {
                  color: activeGroup === 'ALL' ? palette.ink : palette.ink2,
                  fontFamily: FONT.sans,
                },
              ]}
            >
              全部
            </Text>
            <RollingCount count={availableTotal} active={activeGroup === 'ALL'} reducedMotion={reducedMotion} />
          </Pressable>

          {groups.map((g, idx) => {
            if (g.paused) {
              return (
                <Text
                  key={g.name}
                  style={[styles.pausedLabel, { color: palette.ink3, fontFamily: FONT.sans }]}
                >
                  ‖ {g.name}
                </Text>
              );
            }
            const on = activeGroup === g.name;
            const avail = g.list.filter((c) => c.isAvailable);
            return (
              <Pressable
                key={g.name}
                testID={`cards-filter-${g.name}`}
                accessibilityRole="button"
                accessibilityLabel={`${g.name} ${avail.length} 张`}
                accessibilityState={{ selected: on }}
                hitSlop={{ top: 7, bottom: 7 }}
                onLayout={onChipLayout(g.name)}
                onPress={() => onSelect(g.name, avail[0]?.cardId)}
                style={styles.filterBtn}
              >
                <Text
                  style={[
                    styles.filterLabel,
                    {
                      color: on ? palette.ink : palette.ink2,
                      fontFamily: FONT.sans,
                    },
                  ]}
                >
                  {g.name}
                </Text>
                <RollingCount count={avail.length} active={on} reducedMotion={reducedMotion} />
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
      </ScrollView>
      {showRightFade ? (
        <LinearGradient
          pointerEvents="none"
          colors={[designAlpha(palette.bg, 0), palette.bg]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.groupRightFade}
        />
      ) : null}
    </View>
  );
}

function StripWaveSweep({ active, triggerKey, reducedMotion }: { active: boolean; triggerKey: string; reducedMotion: boolean }) {
  const palette = useTheme();
  const rule = designRuleFor('b1tab_wave');
  const animation = useMemo(
    () => active && rule
      ? designSweepAnimation(-1.25, 3.75, {
          duration: rule.duration,
          easing: rule.easing,
          delay: rule.delay,
          iterations: rule.iterations,
          direction: rule.direction,
          fillMode: rule.fillMode,
          holdOpacity: true,
          reducedMotion,
        })
      : null,
    [active, reducedMotion, rule, triggerKey],
  );

  return (
    <DesignSweepLayer
      animation={animation}
      colors={[
        'transparent',
        designAlpha(palette.brass, 0.30),
        'transparent',
      ]}
      width="40%"
      skew="0deg"
      style={styles.stripWave}
    />
  );
}

function StripThumb({
  card,
  cur,
  showBack,
  isFresh,
  animateDrop,
  reducedMotion,
  onPress,
}: {
  card: ClueCard;
  cur: boolean;
  showBack: boolean;
  isFresh: boolean;
  animateDrop: boolean;
  reducedMotion: boolean;
  onPress: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const landMotion = useMemo(
    () => (animateDrop ? designAnimation('b1tab_land', '#sG .th.new', { reducedMotion }) : null),
    [animateDrop, reducedMotion],
  );

  const thumbW = Math.abs((cardFrontAspectRatio(card) ?? 1.5) - 1.5) < 0.08
    ? THUMB_W
    : Math.round(THUMB_H * (cardFrontAspectRatio(card) ?? 1.5));
  const thumbRadius = clueCardBorderRadius(thumbW);
  const frontSrc = resolveImageSource(cardImageSource(app, card.cardId, 'front'));
  const effectiveShowBack = showBack && card.hasBack;
  const visible = !card.hasBack || isCardFaceVisible(card, showBack);

  return (
    <MotionView style={[styles.thumbWrap, { opacity: cur || isFresh ? 1 : 0.55 }, landMotion]}>
      <Pressable
        testID={`strip-thumb-${card.cardId}`}
        accessibilityRole="button"
        accessibilityLabel={`${formatCardDisplayTitle(card)}${isFresh ? '，新线索' : ''}`}
        accessibilityState={{ selected: cur }}
        onPress={onPress}
        style={[
          styles.thumb,
          {
            width: thumbW,
            borderRadius: thumbRadius,
            borderColor: Platform.OS !== 'web' && cur ? palette.brass : 'transparent',
            borderWidth: Platform.OS !== 'web' && cur ? 2 : 0,
            // 设计稿 `#sG .th{background:var(--paper)}`、`.th.back` 用暗色渐变：
            // 背面缩略图不用实色垫底，改为渐变 + inset 1px ink 18% 细框（见下方 .th.back 分支）。
            backgroundColor: effectiveShowBack ? 'transparent' : palette.paper,
          },
          Platform.OS === 'web' && cur
            ? ({ boxShadow: `0 0 0 2px ${palette.brass}` } as unknown as Record<string, unknown>)
            : null,
        ]}
      >
        {effectiveShowBack ? (
          <LinearGradient
            colors={[APP_COLORS.tint3A1A22, APP_COLORS.tint1A0A0E]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              StyleSheet.absoluteFill,
              Platform.OS === 'web'
                ? ({ boxShadow: `inset 0 0 0 1px ${designAlpha(COLORS.night.ink, 0.18)}` } as unknown as Record<string, unknown>)
                : { borderWidth: 1, borderColor: designAlpha(COLORS.night.ink, 0.18), borderRadius: thumbRadius },
            ]}
          />
        ) : !visible ? (
          frontSrc && !app.showDemoMode ? (
            <SingleSideCardCover card={card} mini />
          ) : null
        ) : frontSrc && !effectiveShowBack && !app.showDemoMode ? (
          <NightFilterImage
            source={frontSrc}
            nightMode={app.night}
            contentFit="cover"
            style={StyleSheet.absoluteFill}
          />
        ) : effectiveShowBack ? (
          <LinearGradient
            colors={[APP_COLORS.tint3A1A22, APP_COLORS.tint1A0A0E]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              StyleSheet.absoluteFill,
              {
                borderWidth: 1,
                borderColor: designAlpha(COLORS.night.ink, 0.18),
                borderRadius: thumbRadius,
              },
            ]}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.paper }]} />
        )}
      </Pressable>
      {isFresh ? (
        <View
          pointerEvents="none"
          style={[
            styles.thumbNewDot,
            {
              backgroundColor: palette.brass,
              borderColor: palette.panel,
            },
            Platform.OS === 'web'
              ? ({
                  boxShadow: `0 0 0 2px ${palette.panel}, 0 0 12px ${palette.brass}`,
                } as unknown as Record<string, unknown>)
              : {},
          ]}
        />
      ) : null}
    </MotionView>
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
  const shown = Boolean(message);
  const y = useSharedValue(shown ? 0 : -80);

  useEffect(() => {
    if (reducedMotion) {
      y.value = shown ? 0 : -80;
      return;
    }
    y.value = withTiming(shown ? 0 : -80, timing('common.actRise'));
  }, [reducedMotion, shown, y]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value }],
    opacity: y.value < -60 ? 0 : 1,
  }));

  if (!shown) return null;

  return (
    <Animated.View pointerEvents="none" style={[styles.arrivalToastWrap, { top }, animStyle]}>
      <GlassSurface borderRadius={999} style={styles.arrivalToast}>
        <View style={[styles.arrivalDot, { backgroundColor: palette.brass }]} />
        <Text style={[styles.arrivalText, { color: palette.ink, fontFamily: FONT.sans }]}>
          {message}
        </Text>
      </GlassSurface>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
  },
  header: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 4,
  },
  stage: { flex: 1, width: '100%', marginTop: 186, marginBottom: 190 },
  gridHost: {
    position: 'absolute',
    top: 10,
    bottom: 0,
    left: 44,
    right: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: designAlpha(APP_COLORS.black, 0.28),
    overflow: 'hidden',
  },
  gridList: { gap: 10, padding: 14, paddingBottom: 40 },
  gridRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  gridCard: {
    borderRadius: 9,
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  gridCardClip: { flex: 1, borderRadius: 9, overflow: 'hidden' },
  gridFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 48 },
  title: {
    fontWeight: '400',
    textAlign: 'center',
  },
  toolbar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 8,
  },
  groupBarWrap: {
    position: 'relative',
    width: '100%',
    flexShrink: 1,
    overflow: 'hidden',
    borderRadius: 999,
  },
  groupScroll: {
    flexGrow: 0,
  },
  groupRightFade: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    width: 32,
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
  },
  groupWrapScroll: {
    alignItems: 'center',
  },
  filtersGlass: {
    height: 42,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    position: 'relative',
  },
  filterInd: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: 34,
    borderRadius: 999,
  },
  filterBtn: {
    height: 34,
    paddingHorizontal: 16,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    zIndex: 1,
  },
  filterLabel: {
    fontSize: 14,
  },
  filterCount: {
    fontSize: 12,
  },
  pausedLabel: {
    fontSize: 13,
    opacity: 0.7,
    paddingHorizontal: 12,
  },
  searchExpandedWrap: {
    position: 'absolute',
    zIndex: 10,
  },
  searchBarGlass: {
    height: 42,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  gridNoMatch: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  gridNoMatchTitle: {
    fontSize: 16,
  },
  gridNoMatchChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    justifyContent: 'center',
  },
  gridNoMatchChip: {
    height: 32,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolsWrap: {
    position: 'absolute',
    zIndex: 9,
  },
  toolsGlass: {
    height: 42,
    paddingHorizontal: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  /** `#t5s1 .tools{padding:0 4px}` + `button{34×34}`：与 #sG 的 6px/36px 不同一档。 */
  toolsGlassWall: {
    paddingHorizontal: 4,
  },
  toolIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  /** `#t5s1 .tools button{width:34px;height:34px}` */
  toolIconBtnWall: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  searchExpanded: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 10,
    width: 240,
  },
  searchInputInline: {
    flex: 1,
    height: 34,
    fontSize: 13,
  },
  tileOuter: {
    position: 'absolute',
    borderRadius: 14,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 18 },
  },
  tileFrame: {
    flex: 1,
    borderRadius: 14,
    overflow: 'hidden',
  },
  tileActions: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -58,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
    zIndex: 6,
  },
  tileActionsWall: {
    bottom: -58,
  },
  roundBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wallActionPillBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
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
  stripGlass: {
    height: 76,
    paddingHorizontal: 0,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  stripOuter: {
    position: 'relative',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  stripWave: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '40%',
    zIndex: 2,
    // 设计稿 `#sG .wave{opacity:0}`（b1tab.html:96）：动画无 fill，跑完回到 0 才隐形。
    opacity: 0,
  },
  strip: { gap: 10, paddingHorizontal: 12, paddingVertical: 6, alignItems: 'center' },
  thumbWrap: {
    position: 'relative',
  },
  thumb: {
    height: THUMB_H,
    borderRadius: 8,
    overflow: 'hidden',
  },
  thumbNewDot: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: Platform.OS === 'web' ? 0 : 2,
  },
  barWrap: {
    position: 'absolute',
    bottom: 110,
    alignItems: 'center',
    maxWidth: '92%',
    zIndex: 8,
  },
  arrivalToastWrap: {
    position: 'absolute',
    alignSelf: 'center',
    zIndex: 20,
  },
  arrivalToast: {
    height: 38,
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
  barGlass: {
    height: 60,
    width: 540,
    maxWidth: '92%',
    paddingLeft: 24,
    paddingRight: 10,
    justifyContent: 'center',
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  barDesc: {
    flex: 1,
  },
  barTitle: {
    fontSize: 15,
    fontWeight: '400',
  },
  barGhostBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  barBtn: {
    height: 40,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barPrimaryBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barBtnText: {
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
  focusRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 22,
  },
  focusPage: {
    fontSize: 14,
    letterSpacing: 3,
    minWidth: 64,
    textAlign: 'center',
  },
  emptyRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 60,
    gap: 14,
  },
  waveLayer: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  stackWrap: {
    width: 216,
    height: 146,
    marginBottom: 14,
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
  emptyTitle: {
    fontSize: 22,
    fontWeight: '400',
    letterSpacing: 3,
  },
  emptySub: {
    fontSize: 15,
  },
  toast: {
    position: 'absolute',
    bottom: 164,
    height: 38,
    paddingHorizontal: 18,
    borderRadius: 19,
    justifyContent: 'center',
    zIndex: 1000,
  },
});
