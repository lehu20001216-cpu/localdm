import { BlurView } from 'expo-blur';
import { useAndroidBack } from '../components/androidSystemUi';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { AppIcon } from '../components/AppIcon';
import { GlassSurface } from '../components/GlassSurface';
import { NightFilterImage } from '../components/NightFilterImage';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardImageSource } from '../data/pageImages';
import { cardFrontAspectRatio, type ClueCard } from '../data/models';
import { getPref, setPref } from '../data/storage';
import { useTheme } from '../theme/ThemeContext';
import { MOTION, SHAPE } from '../theme/tokens';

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

const SIDE_SCALE = 0.78;
const CARD_GAP = 28;
const THUMB_H = 56;
const WALL_SPRING = { damping: 20, stiffness: 180, mass: 1 };
const STAMP_FG = '#0F1F0E';
let cachedCardLayout: 'grid' | 'wall' | null = null;

/** 第 j 张卡中心相对舞台中心的 x：在「以 c 为中心」的静止布局之间随 p 线性插值 */
function cardX(p: number, j: number, w: number[], P: number[], slot: number) {
  'worklet';
  const last = w.length - 1;
  const dist = (c: number) => {
    if (j === c) return 0;
    if (j > c) return w[c]! / 2 + CARD_GAP + (P[j]! - P[c + 1]!) + (SIDE_SCALE * w[j]!) / 2;
    return -(w[c]! / 2 + CARD_GAP + (P[c]! - P[j + 1]!) + (SIDE_SCALE * w[j]!) / 2);
  };
  const c0 = Math.min(last, Math.max(0, Math.floor(p)));
  const c1 = Math.min(last, c0 + 1);
  const t = p - c0;
  return c1 === c0 ? dist(c0) - t * slot : dist(c0) * (1 - t) + dist(c1) * t;
}

function measureRect(node: ViewRef | null | undefined): Promise<Rect | null> {
  return new Promise((resolve) => {
    if (!node) return resolve(null);
    node.measureInWindow((x, y, w, h) => resolve(w > 0 ? { x, y, w, h } : null));
  });
}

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
  const landscape = window.width >= window.height;
  const minColumns = 4;
  const maxColumns = 8;
  const [grid, setGrid] = useState(() => cachedCardLayout === 'grid');
  const [cardLayoutReady, setCardLayoutReady] = useState(cachedCardLayout !== null);
  const [density, setDensity] = useState<number | null>(null);
  const columns = Math.max(minColumns, Math.min(maxColumns, density ?? (landscape ? 6 : 4)));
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
    let mounted = true;
    void getPref('localdm.cardLayout').then((layout) => {
      if (mounted) {
        cachedCardLayout = layout === 'grid' ? 'grid' : 'wall';
        setGrid(cachedCardLayout === 'grid');
        setCardLayoutReady(true);
      }
    });
    return () => { mounted = false; };
  }, []);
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

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewerCard, setViewerCard] = useState<ClueCard | null>(null);
  useAndroidBack(90, viewerCard !== null, () => { setViewerCard(null); return true; });
  useAndroidBack(50, searchOpen, () => { setSearchOpen(false); setQuery(''); return true; });
  const [toast, setToast] = useState<string | null>(null);
  const prevAvailableRef = useRef<Set<string>>(new Set());
  const [newlyArrivedIds, setNewlyArrivedIds] = useState<Set<string>>(new Set());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const currentIds = new Set(allOrdered.filter((c) => c.isAvailable).map((c) => c.cardId));
    if (prevAvailableRef.current.size > 0) {
      const fresh = new Set<string>();
      for (const id of currentIds) {
        if (!prevAvailableRef.current.has(id)) fresh.add(id);
      }
      if (fresh.size > 0) {
        setNewlyArrivedIds((prev) => new Set([...prev, ...fresh]));
        if (Platform.OS !== 'web') {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      }
    }
    prevAvailableRef.current = currentIds;
  }, [allOrdered]);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  };

  const selectedIndex = useMemo(() => {
    if (visibleCards.length === 0) return -1;
    const idx = visibleCards.findIndex((c) => c.cardId === selectedId);
    return idx >= 0 ? idx : 0;
  }, [visibleCards, selectedId]);

  const selectedCard = selectedIndex >= 0 ? visibleCards[selectedIndex]! : null;
  useEffect(() => {
    gridRowByCard.current.clear();
  }, [activeGroup, columns, grid, query]);

  const position = useSharedValue(0);
  const [renderCenter, setRenderCenter] = useState(0);
  useAnimatedReaction(
    () => Math.round(position.value),
    (value, previous) => {
      if (value !== previous) runOnJS(setRenderCenter)(value);
    },
  );
  const cardH = Math.max(160, Math.min(320, stageSize.h - 24));
  const wallLayout = useMemo(() => {
    const w = visibleCards.map((c) => cardH * (cardFrontAspectRatio(c) ?? 1.5));
    const P = [0];
    for (const x of w) P.push(P[P.length - 1]! + SIDE_SCALE * x + CARD_GAP);
    return { w, P, slot: cardH * 1.3 + CARD_GAP };
  }, [visibleCards, cardH]);
  const thumbX = useMemo(() => {
    const xs: number[] = [];
    let x = 0;
    for (const c of visibleCards) {
      xs.push(x);
      x += THUMB_H * (cardFrontAspectRatio(c) ?? 1.5) + 8;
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
    if (selectedIndex < 0) return;
    const sources = visibleCards
      .slice(Math.max(0, selectedIndex - 4), Math.min(visibleCards.length, selectedIndex + 5))
      .map((card) => cardImageSource(app, card.cardId, 'front'))
      .filter((source) => source.kind === 'uri' && source.uri);
    const uris = sources.map((source) => source.uri!);
    const headers = sources.find((source) => source.headers)?.headers;
    if (uris.length) void Image.prefetch(uris, { cachePolicy: 'memory-disk', ...(headers ? { headers } : {}) });
  }, [selectedIndex, visibleCards, app]);
  useEffect(() => {
    const c = visibleCards[selectedIndex];
    if (!c || grid) return;
    const w = THUMB_H * (cardFrontAspectRatio(c) ?? 1.5);
    stripRef.current?.scrollTo({ x: Math.max(0, thumbX[selectedIndex]! + w / 2 - stripW / 2), animated: true });
  }, [selectedIndex, grid, stripW, thumbX, visibleCards]);

  const scrollSelectedRowIntoView = () => {
    const offset = selectedCard ? gridRowByCard.current.get(selectedCard.cardId) : undefined;
    if (offset !== undefined) {
      gridScroll.current?.scrollTo({ y: offset, animated: false });
    }
  };

  const chooseLayout = (toGrid: boolean) => {
    if (toGrid === grid) return;
    if (selectedCard) setSelectedId(selectedCard.cardId);
    setGrid(toGrid);
    cachedCardLayout = toGrid ? 'grid' : 'wall';
    setCardLayoutReady(true);
    void setPref('localdm.cardLayout', cachedCardLayout);
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };
  const changeDensity = (scale: number) => {
    const steps = Math.round(Math.log(scale) / Math.log(1.34));
    if (!steps) return;
    setDensity(Math.max(minColumns, Math.min(maxColumns, columns - steps)));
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
  const slot = wallLayout.slot;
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
      const raw = startPos.value - e.translationX / slot;
      position.value = raw < 0 ? raw * 0.3 : raw > lastIdx ? lastIdx + (raw - lastIdx) * 0.3 : raw;
    })
    .onEnd((e) => {
      const from = Math.round(startPos.value);
      const moved = startPos.value - e.translationX / slot - from;
      const dir = e.velocityX < -500 ? 1 : e.velocityX > 500 ? -1 : moved > 0.3 ? 1 : moved < -0.3 ? -1 : 0;
      const target = Math.max(0, Math.min(lastIdx, from + dir));
      runOnJS(commitIndex)(target);
      position.value = withSpring(target, WALL_SPRING);
    });

  const handleOpenZoom = (card: ClueCard) => {
    setViewerCard(card);
  };

  const handleFlip = (card: ClueCard) => {
    if (!card.hasBack) {
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      showToast('这张卡没有背面');
      return;
    }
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

  const openFocus = async (card: ClueCard) => {
    const from = await getCellRect(card.cardId);
    setSelectedId(card.cardId);
    setFocus({ from });
  };
  // 焦点层在 Shell 的胶囊导航之下渲染，借沉浸模式收起顶/底 chrome
  const focusOpen = focus !== null;
  useEffect(() => {
    if (!focusOpen) return;
    app.toggleImmersive(true);
    return () => app.toggleImmersive(false);
  }, [focusOpen, app]);

  const availableTotal = allOrdered.filter((c) => c.isAvailable).length;

  if (availableTotal === 0) {
    return (
      <View style={styles.emptyRoot}>
        <View style={styles.stackWrap}>
          <View style={[styles.stackCard, { borderColor: palette.line, transform: [{ rotate: '-8deg' }] }]} />
          <View style={[styles.stackCard, { borderColor: palette.line, transform: [{ rotate: '4deg' }] }]} />
          <View style={[styles.stackCard, { borderColor: palette.line }]} />
        </View>
        <Text style={[styles.emptyTitle, { color: palette.ink }]}>还没有线索卡</Text>
        <Text style={[styles.emptySub, { color: palette.ink3 }]}>等主持人发放</Text>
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
      {/* 标题与计数 */}
      <View style={[styles.header, { marginTop: 64 + insets.top }]}>
        <Text style={[styles.title, { color: palette.ink }]}>线索</Text>
        <Text style={[styles.subtitle, { color: palette.ink3 }]}>
          未看过 {newCount} · 已看过 {seenCount}
        </Text>
      </View>

      <View style={styles.toolbar}>
        {searchOpen ? (
          <View style={styles.searchRow}>
            <TextInput
              autoFocus
              value={query}
              onChangeText={setQuery}
              placeholder="搜索名称或编号"
              placeholderTextColor={palette.ink3}
              style={[styles.searchInput, { color: palette.ink, backgroundColor: palette.panel }]}
            />
            <Pressable
              onPress={closeSearch}
              accessibilityRole="button"
              accessibilityLabel="收起搜索"
              style={styles.searchClose}
            >
              <AppIcon name="x" size={16} color={palette.ink2} />
            </Pressable>
          </View>
        ) : (
          /* 分组过滤胶囊 */
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.groupScroll}
            contentContainerStyle={styles.groupRow}
          >
            <Pressable onPress={() => setActiveGroup('ALL')}>
              <View
                style={[
                  styles.groupChip,
                  {
                    borderColor: activeGroup === 'ALL' ? palette.ink : palette.line,
                    backgroundColor: activeGroup === 'ALL' ? palette.ink : 'transparent',
                  },
                ]}
              >
                <Text style={{ color: activeGroup === 'ALL' ? palette.bg : palette.ink2, fontSize: 13 }}>
                  全部 <Text style={{ opacity: 0.65 }}>{availableTotal}</Text>
                </Text>
              </View>
            </Pressable>

            {groups.map((g) => {
              const on = activeGroup === g.name;
              return (
                <Pressable
                  key={g.name}
                  disabled={g.paused}
                  onPress={() => {
                    setActiveGroup(g.name);
                    const first = g.list.find((c) => c.isAvailable);
                    if (first) setSelectedId(first.cardId);
                  }}
                >
                  <View
                    style={[
                      styles.groupChip,
                      g.paused && { borderStyle: 'dashed' },
                      {
                        borderColor: on ? palette.ink : palette.line,
                        backgroundColor: on ? palette.ink : 'transparent',
                      },
                    ]}
                  >
                    <Text style={{ color: g.paused ? palette.ink3 : on ? palette.bg : palette.ink2, fontSize: 13 }}>
                      {g.name}
                      {g.paused ? ' · 暂停分发' : ` ${g.list.filter((c) => c.isAvailable).length}`}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        <GlassSurface borderRadius={18} style={styles.segment}>
          {(
            [
              { icon: 'search', label: '搜索', on: searchOpen, press: () => setSearchOpen(true) },
              { icon: 'carousel', label: '横滑浏览', on: !grid, press: () => chooseLayout(false) },
              { icon: 'grid', label: '网格总览', on: grid, press: () => chooseLayout(true) },
            ] as const
          ).map((b) => (
            <Pressable
              key={b.icon}
              onPress={b.press}
              accessibilityRole="button"
              accessibilityLabel={b.label}
              style={styles.segmentBtn}
            >
              <AppIcon name={b.icon} size={18} color={b.on ? palette.brass : palette.ink2} />
            </Pressable>
          ))}
        </GlassSurface>
      </View>

      <View
        style={styles.stage}
        onLayout={(e) =>
          setStageSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
        }
      >
        {!cardLayoutReady ? null : grid ? (
          <View style={[styles.gridHost, { borderColor: palette.line }]}>
            <GestureDetector gesture={gridPinch}>
              <ScrollView
                ref={gridScroll}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.gridList}
                onContentSizeChange={scrollSelectedRowIntoView}
              >
                {visibleCards.map((card, index) => {
                  if (index % columns !== 0) return null;
                  const rowCards = visibleCards.slice(index, index + columns);
                  return (
                    <View
                      key={card.cardId}
                      style={styles.gridRow}
                      onLayout={(event) => {
                        const offset = event.nativeEvent.layout.y;
                        for (const item of rowCards) {
                          gridRowByCard.current.set(item.cardId, offset);
                        }
                        if (selectedCard && rowCards.some((item) => item.cardId === selectedCard.cardId)) {
                          gridScroll.current?.scrollTo({ y: offset, animated: false });
                        }
                      }}
                    >
                      {rowCards.map((item) => {
                        const view = app.cardView(item.cardId);
                        const side = item.hasBack && view.showBack ? 'back' : 'front';
                        const src = resolveImageSource(cardImageSource(app, item.cardId, side));
                        return (
                          <Pressable
                            key={item.cardId}
                            ref={(node) => {
                              if (node) cellRefs.current.set(item.cardId, node);
                              else cellRefs.current.delete(item.cardId);
                            }}
                            onPress={() => void openFocus(item)}
                            style={[
                              styles.gridCard,
                              {
                                maxWidth: `${100 / columns}%`,
                                opacity: focusedId === item.cardId ? 0 : 1,
                              },
                            ]}
                          >
                            <View style={styles.gridCardClip}>
                              {src ? (
                                <Image
                                  source={src}
                                  contentFit="cover"
                                  blurRadius={18}
                                  style={StyleSheet.absoluteFill}
                                />
                              ) : null}
                              <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.45)' }]} />
                              <NightFilterImage
                                source={src}
                                nightMode={app.night}
                                contentFit="contain"
                                style={StyleSheet.absoluteFill}
                              />
                              {view.seen ? <SeenDim /> : null}
                            </View>
                            {!view.seen ? (
                              <View style={[styles.newBadge, { backgroundColor: palette.brass }]}>
                                <Text style={[styles.newBadgeText, { color: palette.on }]}>新</Text>
                              </View>
                            ) : (
                              <SeenStamp small />
                            )}
                          </Pressable>
                        );
                      })}
                    </View>
                  );
                })}
                {visibleCards.length === 0 && <Text style={{ color: palette.ink3 }}>没有匹配的线索卡</Text>}
              </ScrollView>
            </GestureDetector>
            <LinearGradient
              pointerEvents="none"
              colors={['transparent', `${palette.bg}CC`]}
              style={styles.gridFade}
            />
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
                    seen={viewState.seen}
                    showBack={viewState.showBack}
                    isFresh={newlyArrivedIds.has(card.cardId)}
                    onSelect={() => {
                      if (Platform.OS !== 'web') void Haptics.selectionAsync();
                      setSelectedId(card.cardId);
                    }}
                    actions={
                      isCenter ? (
                        <>
                          <Pressable
                            onPress={() => void app.toggleCardSeen(card.cardId)}
                            accessibilityRole="button"
                            accessibilityLabel={viewState.seen ? '取消已看过' : '已看过'}
                          >
                            <GlassSurface
                              borderRadius={20}
                              style={[styles.roundBtn, viewState.seen && { backgroundColor: palette.ok }]}
                            >
                              <AppIcon name="check" size={17} color={viewState.seen ? STAMP_FG : palette.ink} />
                            </GlassSurface>
                          </Pressable>
                          <Pressable
                            onPress={() => handleOpenZoom(card)}
                            accessibilityRole="button"
                            accessibilityLabel="放大"
                          >
                            <GlassSurface borderRadius={20} style={styles.roundBtn}>
                              <AppIcon name="zoom" size={17} color={palette.ink} />
                            </GlassSurface>
                          </Pressable>
                          <Pressable
                            onPress={() => handleFlip(card)}
                            accessibilityRole="button"
                            accessibilityLabel="翻面"
                            style={[
                              styles.roundBtn,
                              { backgroundColor: card.hasBack ? palette.brass : palette.high },
                              !card.hasBack && { opacity: 0.72 },
                            ]}
                          >
                            <AppIcon name="flip" size={17} color={card.hasBack ? palette.on : palette.ink3} />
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

      {selectedCard ? (
        <View style={styles.barWrap}>
          <GlassSurface borderRadius={20} style={styles.barGlass}>
            {grid ? (
              <View style={styles.barRow}>
                <Text style={[styles.barTitle, styles.barDesc, { color: palette.ink }]} numberOfLines={1}>
                  {selectedCard.groupName} · 第 {selectedCard.sourceOrder} 张
                </Text>
                <Pressable onPress={() => void app.toggleCardSeen(selectedCard.cardId)}>
                  <GlassSurface borderRadius={20} style={styles.barBtn}>
                    <AppIcon
                      name="check"
                      size={15}
                      color={app.cardView(selectedCard.cardId).seen ? palette.ok : palette.ink}
                    />
                    <Text style={[styles.barBtnText, { color: palette.ink }]}>
                      {app.cardView(selectedCard.cardId).seen ? '取消已看过' : '已看过'}
                    </Text>
                  </GlassSurface>
                </Pressable>
                <Pressable
                  onPress={() => handleFlip(selectedCard)}
                  style={[
                    styles.barPrimaryBtn,
                    {
                      backgroundColor: selectedCard.hasBack ? palette.brass : palette.high,
                      opacity: selectedCard.hasBack ? 1 : 0.72,
                    },
                  ]}
                >
                  <AppIcon
                    name="flip"
                    size={15}
                    color={selectedCard.hasBack ? palette.on : palette.ink3}
                  />
                  <Text
                    style={[
                      styles.barBtnText,
                      { color: selectedCard.hasBack ? palette.on : palette.ink3, fontWeight: '600' },
                    ]}
                  >
                    {!selectedCard.hasBack
                      ? '没有背面'
                      : app.cardView(selectedCard.cardId).showBack
                        ? '看正面'
                        : '翻到背面'}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <ScrollView
                ref={stripRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                onLayout={(e) => setStripW(e.nativeEvent.layout.width)}
                contentContainerStyle={styles.strip}
              >
                {visibleCards.map((c, i) => {
                  const cur = i === selectedIndex;
                  const v = app.cardView(c.cardId);
                  return (
                    <Pressable
                      key={c.cardId}
                      onPress={() => setSelectedId(c.cardId)}
                      style={[
                        styles.thumb,
                        {
                          width: THUMB_H * (cardFrontAspectRatio(c) ?? 1.5),
                          opacity: cur ? 1 : 0.6,
                          borderColor: cur ? palette.brass : 'transparent',
                        },
                      ]}
                    >
                      <NightFilterImage
                        source={resolveImageSource(cardImageSource(app, c.cardId, 'front'))}
                        nightMode={app.night}
                        contentFit="contain"
                        style={StyleSheet.absoluteFill}
                      />
                      {v.seen ? <SeenDim /> : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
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

      {toast ? (
        <View style={[styles.toast, { backgroundColor: palette.ink }]} pointerEvents="none">
          <Text style={{ color: palette.bg, fontSize: 14, fontWeight: '500' }}>{toast}</Text>
        </View>
      ) : null}

      {viewerCard ? (
        <FullscreenCardViewer
          card={viewerCard}
          onFlip={() => handleFlip(viewerCard)}
          onClose={() => setViewerCard(null)}
        />
      ) : null}
    </View>
  );
}

/** 正反面 3D 翻转（rotateY），两面叠放在父容器内 */
function FlipFace({ card, showBack }: { card: ClueCard; showBack: boolean }) {
  const app = useAppState();
  const flipVal = useSharedValue(showBack && card.hasBack ? 1 : 0);

  useEffect(() => {
    flipVal.value = withTiming(showBack && card.hasBack ? 1 : 0, {
      duration: 380,
      easing: MOTION.easeIos,
    });
  }, [showBack, card.hasBack, flipVal]);

  const frontFlipStyle = useAnimatedStyle(() => {
    const rot = interpolate(flipVal.value, [0, 1], [0, 180]);
    return {
      transform: [{ perspective: 1100 }, { rotateY: `${rot}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const backFlipStyle = useAnimatedStyle(() => {
    const rot = interpolate(flipVal.value, [0, 1], [180, 360]);
    return {
      transform: [{ perspective: 1100 }, { rotateY: `${rot}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const frontSrc = resolveImageSource(cardImageSource(app, card.cardId, 'front'));
  const backSrc = card.hasBack ? resolveImageSource(cardImageSource(app, card.cardId, 'back')) : null;

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, frontFlipStyle]}>
        <NightFilterImage
          source={frontSrc}
          nightMode={app.night}
          contentFit="contain"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      {backSrc ? (
        <Animated.View style={[StyleSheet.absoluteFill, backFlipStyle]}>
          <NightFilterImage
            source={backSrc}
            nightMode={app.night}
            contentFit="contain"
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
    </>
  );
}

/** 已看过：整张压暗（亮度约 0.6） */
function SeenDim() {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.4)' }]} />;
}

function SeenStamp({ small }: { small?: boolean }) {
  const palette = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[styles.stamp, { backgroundColor: palette.ok }, small && styles.stampSmall]}
    >
      <Text style={{ color: STAMP_FG, fontSize: small ? 11 : 13, fontWeight: '700' }}>✓ 已看过</Text>
    </View>
  );
}

function WallCard({
  card,
  idx,
  position,
  layout,
  cardH,
  stage,
  seen,
  showBack,
  isFresh,
  onSelect,
  actions,
}: {
  card: ClueCard;
  idx: number;
  position: SharedValue<number>;
  layout: { w: number[]; P: number[]; slot: number };
  cardH: number;
  stage: { w: number; h: number };
  seen: boolean;
  showBack: boolean;
  isFresh: boolean;
  onSelect: () => void;
  actions: React.ReactNode;
}) {
  const palette = useTheme();
  const { w, P, slot } = layout;
  const width = w[idx]!;
  const entryY = useSharedValue(isFresh ? -240 : 0);

  useEffect(() => {
    if (isFresh) entryY.value = withSpring(0, MOTION.bounceSpring);
  }, [isFresh, entryY]);

  const wrapStyle = useAnimatedStyle(() => {
    const d = Math.abs(idx - position.value);
    return {
      opacity: interpolate(d, [0, 1], [1, 0.55], Extrapolation.CLAMP),
      transform: [
        { translateX: cardX(position.value, idx, w, P, slot) },
        { translateY: entryY.value },
        { scale: interpolate(d, [0, 1], [1, SIDE_SCALE], Extrapolation.CLAMP) },
      ],
    };
  });
  const ringStyle = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(idx - position.value), [0, 1], [1, 0], Extrapolation.CLAMP),
  }));
  const actionStyle = useAnimatedStyle(() => ({
    opacity: interpolate(Math.abs(idx - position.value), [0, 0.5], [1, 0], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      style={[
        styles.tileOuter,
        {
          left: (stage.w - width) / 2,
          top: (stage.h - cardH) / 2,
          width,
          height: cardH,
          shadowColor: isFresh ? palette.brass : '#000',
          shadowOpacity: isFresh ? 0.55 : 0.35,
        },
        wrapStyle,
      ]}
    >
      <Pressable onPress={onSelect} style={StyleSheet.absoluteFill}>
        <View style={styles.tileFrame}>
          <FlipFace card={card} showBack={showBack} />
          {seen ? <SeenDim /> : null}
        </View>
        <Animated.View
          pointerEvents="none"
          style={[styles.tileRing, { borderColor: palette.brass }, ringStyle]}
        />
        {!seen ? (
          <View style={[styles.newBadge, { backgroundColor: palette.brass }]}>
            <Text style={[styles.newBadgeText, { color: palette.on }]}>新</Text>
          </View>
        ) : (
          <SeenStamp />
        )}
      </Pressable>
      {actions ? (
        <Animated.View style={[styles.tileActions, actionStyle]} pointerEvents="box-none">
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
    p.value = withTiming(1, { duration: 320, easing: MOTION.easeIos });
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
    zs.value = withTiming(1, { duration: 200 });
    zx.value = withTiming(0, { duration: 200 });
    zy.value = withTiming(0, { duration: 200 });
    const r = await getRect(card.cardId);
    fromDx.value = r ? r.x + r.w / 2 - cx : 0;
    fromDy.value = r ? r.y + r.h / 2 - cy : 0;
    fromS.value = r ? r.w / cur.w : 0.9;
    p.value = withTiming(0, { duration: 260, easing: MOTION.easeIos }, (finished) => {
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
        zs.value = withTiming(1, { duration: 240, easing: MOTION.easeIos });
        zsSaved.value = 1;
        zx.value = withTiming(0, { duration: 240, easing: MOTION.easeIos });
        zy.value = withTiming(0, { duration: 240, easing: MOTION.easeIos });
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
        <Pressable onPress={() => void app.toggleCardSeen(card.cardId)}>
          <GlassSurface borderRadius={20} style={styles.barBtn}>
            <AppIcon name="check" size={15} color={view.seen ? palette.ok : palette.ink} />
            <Text style={[styles.barBtnText, { color: palette.ink }]}>已看过</Text>
          </GlassSurface>
        </Pressable>
        <Text style={[styles.focusPage, { color: palette.ink3 }]}>
          {index + 1} / {cards.length}
        </Text>
        <Pressable
          onPress={() => onFlip(card)}
          style={[
            styles.barPrimaryBtn,
            {
              backgroundColor: card.hasBack ? palette.brass : palette.high,
              opacity: card.hasBack ? 1 : 0.72,
            },
          ]}
        >
          <AppIcon name="flip" size={15} color={card.hasBack ? palette.on : palette.ink3} />
          <Text
            style={[
              styles.barBtnText,
              { color: card.hasBack ? palette.on : palette.ink3, fontWeight: '600' },
            ]}
          >
            {!card.hasBack ? '没有背面' : view.showBack ? '看正面' : '翻面'}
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
  const tx = useSharedValue(delta * slotW);
  const center = useSharedValue(delta === 0 ? 1 : 0);
  const mounted = useSharedValue(delta === 0 ? 1 : 0);

  useEffect(() => {
    tx.value = withSpring(delta * slotW, MOTION.springConfig);
    center.value = withTiming(delta === 0 ? 1 : 0, { duration: 240 });
    mounted.value = withTiming(1, { duration: 240 });
  }, [delta, slotW, tx, center, mounted]);

  const style = useAnimatedStyle(() => ({
    opacity: interpolate(center.value, [0, 1], [0.5 * p.value * mounted.value, 1]),
    transform: [
      { translateX: tx.value + drag.value + zx.value * center.value },
      { translateY: zy.value * center.value },
      { scale: (0.9 + 0.1 * center.value) * (1 + (zs.value - 1) * center.value) },
    ],
  }));

  return (
    <Animated.View style={[styles.focusSlot, { left, top, width: w, height: h }, style]}>
      <View style={styles.focusFrame}>
        <FlipFace card={card} showBack={app.cardView(card.cardId).showBack} />
        {app.cardView(card.cardId).seen ? <SeenDim /> : null}
      </View>
      {app.cardView(card.cardId).seen ? <SeenStamp /> : null}
    </Animated.View>
  );
}

function FullscreenCardViewer({
  card,
  onFlip,
  onClose,
}: {
  card: ClueCard;
  onFlip: () => void;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const showBack = card.hasBack && app.cardView(card.cardId).showBack;
  const src = resolveImageSource(cardImageSource(app, card.cardId, showBack ? 'back' : 'front'));

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const presentation = useSharedValue(0);

  useEffect(() => {
    presentation.value = withTiming(1, { duration: 260, easing: MOTION.easeIos });
  }, [presentation]);
  useEffect(() => {
    app.toggleImmersive(true);
    return () => app.toggleImmersive(false);
  }, [app]);
  const closeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scale.value, [1.05, 1.2], [1, 0], Extrapolation.CLAMP),
    pointerEvents: scale.value > 1.05 ? 'none' : 'auto',
  }));

  const presentationStyle = useAnimatedStyle(() => ({
    opacity: presentation.value,
    transform: [{ scale: 0.94 + presentation.value * 0.06 }],
  }));

  const closeViewer = () => {
    presentation.value = withTiming(0, { duration: 190, easing: MOTION.easeIos }, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.min(4, Math.max(1, savedScale.value * e.scale));
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1.02) {
        scale.value = withSpring(1);
        savedScale.value = 1;
        tx.value = withSpring(0);
        ty.value = withSpring(0);
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (scale.value > 1.05) {
        tx.value = e.translationX;
        ty.value = e.translationY;
      } else {
        ty.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (scale.value <= 1.05 && (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850)) {
        runOnJS(closeViewer)();
        return;
      }
      if (scale.value <= 1.05) {
        ty.value = withSpring(0);
      }
    });

  const longPress = Gesture.LongPress()
    .minDuration(420)
    .onStart(() => {
      runOnJS(onFlip)();
    });
  const tap = Gesture.Tap().maxDuration(260).maxDistance(10).onEnd((_event, success) => {
    if (!success) return;
    if (scale.value <= 1.05) {
      runOnJS(closeViewer)();
    } else {
      savedScale.value = 1;
      scale.value = withTiming(1, { duration: 240, easing: MOTION.easeIos });
      tx.value = withTiming(0, { duration: 240, easing: MOTION.easeIos });
      ty.value = withTiming(0, { duration: 240, easing: MOTION.easeIos });
    }
  });

  const imgStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  return (
    <Animated.View style={[styles.viewerRoot, presentationStyle]}>
      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(longPress, tap))}>
        <Animated.View style={[styles.viewerStage, imgStyle]}>
          <NightFilterImage
            source={src}
            nightMode={app.night}
            contentFit="contain"
            style={styles.viewerImg}
          />
        </Animated.View>
      </GestureDetector>

      <Animated.View style={[styles.viewerClose, closeStyle]}>
        <Pressable onPress={closeViewer}>
          <GlassSurface borderRadius={18} style={styles.viewerCloseGlass}>
            <AppIcon name="x" size={18} color={palette.ink} />
          </GlassSurface>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
  },
  header: {
    alignItems: 'center',
  },
  stage: { flex: 1, width: '100%', marginBottom: 176 },
  gridHost: {
    position: 'absolute',
    top: 10,
    bottom: 0,
    left: 44,
    right: 44,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(0,0,0,0.28)',
    overflow: 'hidden',
  },
  gridList: { gap: 10, padding: 14, paddingBottom: 40 },
  gridRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  gridCard: {
    flexBasis: 0,
    flexGrow: 1,
    aspectRatio: 1.5,
    borderRadius: 9,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  gridCardClip: { flex: 1, borderRadius: 9, overflow: 'hidden' },
  gridFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 48 },
  title: {
    fontSize: 30,
    fontWeight: '400',
    letterSpacing: 3,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 4,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginTop: 14,
    paddingRight: 20,
    gap: 12,
  },
  groupScroll: {
    flex: 1,
    maxHeight: 46,
  },
  groupRow: {
    paddingHorizontal: 24,
    gap: 8,
    alignItems: 'center',
  },
  groupChip: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 17,
    borderWidth: 1,
    justifyContent: 'center',
  },
  searchRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: 24,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    paddingHorizontal: 16,
    fontSize: 14,
  },
  searchClose: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segment: {
    height: 36,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
  },
  segmentBtn: {
    width: 38,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileOuter: {
    position: 'absolute',
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  tileFrame: {
    flex: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  tileRing: {
    ...StyleSheet.absoluteFill,
    borderRadius: 10,
    borderWidth: 2,
  },
  tileActions: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    gap: 8,
  },
  roundBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stamp: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  stampSmall: { left: 6, bottom: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  strip: { gap: 8, paddingHorizontal: 12, alignItems: 'center' },
  thumb: {
    height: THUMB_H,
    borderRadius: 6,
    borderWidth: 2,
    overflow: 'hidden',
  },
  newBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    height: 22,
    paddingHorizontal: 8,
    borderRadius: 11,
    justifyContent: 'center',
    alignItems: 'center',
  },
  newBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  barWrap: {
    position: 'absolute',
    bottom: 92,
    width: '100%',
    maxWidth: 820,
    paddingHorizontal: 20,
  },
  barGlass: {
    paddingVertical: 10,
    paddingHorizontal: 6,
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
    fontSize: 17,
    fontWeight: '500',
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
  stackWrap: {
    width: 148,
    height: 196,
    marginBottom: 8,
    position: 'relative',
  },
  stackCard: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  emptyTitle: {
    fontSize: 26,
    fontWeight: '400',
    letterSpacing: 2,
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
  viewerRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(10, 4, 6, 0.96)',
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerStage: {
    width: '90%',
    height: '88%',
  },
  viewerImg: {
    width: '100%',
    height: '100%',
  },
  viewerClose: {
    position: 'absolute',
    top: 20,
    right: 20,
  },
  viewerCloseGlass: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
