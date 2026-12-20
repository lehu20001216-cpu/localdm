import { type ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, type SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { APP_MOTION } from '../theme/appMotion';
import { toggleButtonA11y } from '../components/webAria';
import {
  carouselOffsetX,
  carouselOpacityAt,
  carouselScaleAt,
  carouselWebFilterAt,
  computeCarouselMetrics,
  type CarouselLayoutMetrics,
} from '../utils/carouselLayout';
import { chineseNumber } from '../v2/fanLayout';
import { Capsule, Glow, HoldDial, IconButton, LiveStatusRegion, MainRegion, ScreenHeading, TextButton, Toast, V2Pressable } from '../v2/kit';
import { MOTION } from '../v2/motion';
import { SHADOW, SONG, fade, useV2 } from '../v2/theme';
import { DevicesModal, type DeviceItem } from './DevicesModal';
import { ExtraIconButton } from './icons';
import { AdminNoticeBanner, PageDots, StoryCoverArt } from './kitExtra';
import { ReadingSettingsModal, type ReadingSettingsModalProps } from './ReadingSettingsModal';

export interface LobbyRoleItem {
  id?: string;
  name: string;
  intro?: string;
}

export interface LobbyStoryItem {
  id: string;
  title: string;
  playerCount: number;
  durationLabel?: string;
  cover: ImageSource | null;
  paletteIndex?: number;
  synopsis?: string;
  roles: readonly LobbyRoleItem[];
}

export interface LobbyPeerItem {
  id: string;
  label: string;
  isSelf?: boolean;
}

export interface LobbyViewProps {
  stories: readonly LobbyStoryItem[];
  activeIndex?: number;
  onChangeIndex?: (index: number) => void;
  selected?: boolean;
  peers?: readonly LobbyPeerItem[];
  isAdmin?: boolean;
  hasAdmin?: boolean;
  busy?: boolean;
  loading?: boolean;
  unavailable?: boolean;
  holdMs?: number;
  hostAddress?: string;
  deviceCount?: number;
  modalDevices?: readonly DeviceItem[];
  onChangePc?: () => void;
  onRefresh?: () => void;
  useAppBackground?: boolean;
  onHoldStart?: (story: LobbyStoryItem) => void;
  onHoldCancel?: () => void;
  onSelectStory?: (story: LobbyStoryItem) => void;
  onOpenDevices?: () => void;
  onOpenSettings?: () => void;
  onRequestTakeover?: () => void;
  settingsModal?: ReadingSettingsModalProps | null;
  adminNotice?: boolean;
  tip?: string | null;
  onDismissTip?: () => void;
  floatingOverlay?: React.ReactNode;
}

export function circularOffset(index: number, active: number, total: number): number {
  if (total < 3) return index - active;
  return ((index - active + total + (total >> 1)) % total) - (total >> 1);
}

function LobbyCoverCard({
  story,
  offset,
  dragX,
  cardW,
  cardH,
  metrics,
  scale,
  selected,
  disabled,
  tall,
  isDay,
  reduced,
  onPress,
}: {
  story: LobbyStoryItem;
  offset: number;
  dragX: SharedValue<number>;
  cardW: number;
  cardH: number;
  metrics: CarouselLayoutMetrics;
  scale: number;
  selected: boolean;
  disabled: boolean;
  tall: boolean;
  isDay: boolean;
  reduced: boolean;
  onPress: () => void;
}) {
  const { c } = useV2();
  const abs = Math.abs(offset);
  const hidden = (selected && offset !== 0) || abs > metrics.maxVisibleSide;
  const targetX = carouselOffsetX(offset, metrics);
  const targetScale = carouselScaleAt(offset, metrics);
  const targetOpacity = hidden ? 0 : carouselOpacityAt(offset, metrics);
  const webFilter = carouselWebFilterAt(offset, !isDay);

  const tx = useSharedValue(targetX);
  const sc = useSharedValue(targetScale);
  const op = useSharedValue(targetOpacity);

  useEffect(() => {
    tx.value = targetX;
    sc.value = targetScale;
    if (reduced) {
      op.value = targetOpacity;
      return;
    }
    op.value = withTiming(targetOpacity, { ...MOTION.zoomIn });
  }, [targetX, targetScale, targetOpacity, reduced, tx, sc, op]);

  const animStyle = useAnimatedStyle(() => {
    const drag = dragX.value;
    const step = Math.max(1, metrics.stepX);
    const dragRatio = Math.max(-1, Math.min(1, drag / step));
    const effScale = Math.max(0.55, Math.min(1.02, sc.value + (offset === 0 ? -Math.abs(dragRatio) * 0.14 : Math.sign(offset) * -dragRatio * 0.1)));
    return {
      opacity: op.value,
      transform: [{ translateX: tx.value + drag }, { scale: effScale }],
    };
  });

  const countLabel = story.playerCount > 0 ? `${story.title}，${story.playerCount} 人` : story.title;

  return (
    <Animated.View
      pointerEvents={hidden || (selected && offset !== 0) ? 'none' : 'auto'}
      style={[
        styles.coverSlot,
        {
          width: cardW,
          height: cardH,
          marginLeft: -cardW / 2,
          zIndex: 9 - abs,
          transformOrigin: '50% 50%',
          boxShadow: isDay
            ? '0 22px 44px rgba(0,0,0,.18), 0 0 0 1px rgba(90,50,30,.12)'
            : '0 30px 60px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.1)',
        },
        animStyle,
      ]}
    >
      <V2Pressable
        testID={`lobby-cover-${story.id}`}
        {...toggleButtonA11y(offset === 0, { disabled })}
        accessibilityLabel={countLabel}
        disabled={disabled}
        dimWhenDisabled={false}
        onPress={onPress}
        style={[
          styles.coverBtn,
          offset !== 0 && Platform.OS === 'web' && webFilter
            ? ({ filter: webFilter } as object)
            : null,
        ]}
      >
        <StoryCoverArt
          title={story.title}
          source={story.cover}
          publicCover
          paletteIndex={story.paletteIndex ?? 0}
          radius={10}
          titleSize={Math.max(12, Math.round((tall ? 60 : 52) * scale))}
          titleTop={Math.max(8, Math.round((tall ? 36 : 30) * scale))}
          titleRight={Math.max(8, Math.round((tall ? 32 : 28) * scale))}
        />
        {offset !== 0 && Platform.OS !== 'web' && (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: isDay ? c.bg : fade(0.42), opacity: isDay ? 0.28 : 1 },
            ]}
          />
        )}
      </V2Pressable>
    </Animated.View>
  );
}

type LobbySortMode = 'default' | 'title' | 'players';

const LOBBY_SORT_LABELS: Record<LobbySortMode, string> = {
  default: '默认排序',
  title: '按标题',
  players: '按人数',
};

const LOBBY_NEXT_SORT: Record<LobbySortMode, LobbySortMode> = {
  default: 'title',
  title: 'players',
  players: 'default',
};

/** 第 6 页：大厅选本（对应设计稿 lobby 与 LobbyScreen.tsx）。 */
export function LobbyView(p: LobbyViewProps) {
  const { c, w, h, s, tall, db, reduced, dark, insets } = useV2();
  const isDay = !dark;
  const [localIndex, setLocalIndex] = useState(p.activeIndex ?? 0);
  const [selectedRoleIdx, setSelectedRoleIdx] = useState(-1);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [playerFilter, setPlayerFilter] = useState<number | null>(null);
  const [sortMode, setSortMode] = useState<LobbySortMode>('default');

  const modalOpen = devicesOpen || Boolean(p.settingsModal?.visible);
  const locked = Boolean(p.busy || modalOpen);

  const playerCounts = useMemo(() => {
    const counts = new Set<number>();
    for (const story of p.stories) {
      if (story.playerCount > 0) counts.add(story.playerCount);
    }
    return [...counts].sort((a, b) => a - b);
  }, [p.stories]);

  const isFilteredOrSorted = playerFilter !== null || sortMode !== 'default';
  const visibleStories = useMemo(() => {
    const base = playerFilter === null
      ? [...p.stories]
      : p.stories.filter(story => story.playerCount === playerFilter);
    if (sortMode === 'title') {
      base.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
    } else if (sortMode === 'players') {
      base.sort((a, b) => a.playerCount - b.playerCount || a.title.localeCompare(b.title, 'zh-Hans-CN'));
    }
    return base;
  }, [p.stories, playerFilter, sortMode]);

  const controlled = p.activeIndex !== undefined && !isFilteredOrSorted;
  const rawIdx = controlled ? p.activeIndex! : localIndex;
  const total = visibleStories.length;
  const safeIdx = total === 0 ? 0 : ((rawIdx % total) + total) % total;
  const activeStory = visibleStories[safeIdx] ?? null;

  useEffect(() => {
    setSelectedRoleIdx(-1);
  }, [safeIdx, activeStory?.id]);

  const setIndex = (next: number) => {
    if (total === 0 || locked || p.selected) return;
    const normalized = ((next % total) + total) % total;
    if (!controlled) setLocalIndex(normalized);
    if (isFilteredOrSorted) {
      const target = visibleStories[normalized];
      const originalIdx = target ? p.stories.findIndex(st => st.id === target.id) : -1;
      if (originalIdx >= 0) p.onChangeIndex?.(originalIdx);
    } else {
      p.onChangeIndex?.(normalized);
    }
  };

  const dragX = useSharedValue(0);
  useEffect(() => {
    dragX.value = 0;
  }, [safeIdx, dragX]);

  const onlineCount =
    p.deviceCount ?? (p.modalDevices ? p.modalDevices.filter(d => d.online).length : p.peers?.length ?? 0);

  const resolvedModalDevices = useMemo<readonly DeviceItem[]>(() => {
    if (p.modalDevices) return p.modalDevices;
    return (p.peers ?? []).map(peer => ({
      id: peer.id,
      name: peer.label,
      avatar: { kind: 'initials', name: peer.label },
      isSelf: peer.isSelf,
      online: true,
    }));
  }, [p.modalDevices, p.peers]);

  const handleOpenDevices = () => {
    if (p.onOpenDevices) {
      p.onOpenDevices();
      return;
    }
    setDevicesOpen(true);
  };

  const statusText = p.hostAddress ? `已连 ${p.hostAddress}` : '已连主持电脑';
  const topBarBottom = 14 + insets.top + 52;
  const stageTopPad = topBarBottom + Math.max(12, Math.round((tall ? 18 : 10) * s)) + (p.adminNotice ? 56 : 0);
  const stageBottomPad = Math.round(16 * s) + db;
  const stageH = Math.max(240, h - stageTopPad - stageBottomPad);

  const baseCardW = Math.round((tall ? 400 : 286) * s);
  const baseCardH = Math.round((tall ? 590 : 420) * s);
  const baseCarouselH = Math.round((tall ? 600 : 440) * s);
  const dotsReserveH = !p.selected && total > 1 ? 42 : 0;
  const portraitActionReserveH = tall && !p.selected ? (p.isAdmin !== false ? 172 : 44) : 0;
  const infoReserveH = p.selected ? Math.round(170 * s) : Math.round((tall ? 215 : 225) * s);
  const maxCarouselH = Math.max(Math.round((tall ? 240 : 200) * s), stageH - dotsReserveH - portraitActionReserveH - infoReserveH);
  const carouselScale = Math.min(1, maxCarouselH / Math.max(1, baseCarouselH));
  const cardW = Math.round(baseCardW * carouselScale);
  const carouselMetrics = useMemo(
    () =>
      computeCarouselMetrics({
        centerW: cardW,
        sideScale: 0.78,
        scaleStep: 0.08,
        minScale: 0.56,
        minGap: Math.max(20, Math.round(cardW * 0.075)),
        maxVisibleSide: tall ? 1 : 3,
        dark,
      }),
    [cardW, tall, dark],
  );
  const swipeStep = Math.max(1, carouselMetrics.stepX);
  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!p.selected && total > 1 && !locked)
        .activeOffsetX([-8, 8])
        .failOffsetY([-24, 24])
        .onUpdate(e => {
          dragX.value = e.translationX;
        })
        .onEnd(e => {
          const threshold = 46 * s;
          const flick = Math.abs(e.velocityX) >= 420;
          if (Math.abs(e.translationX) >= threshold || flick) {
            const dir = Math.abs(e.translationX) >= threshold ? e.translationX : e.velocityX;
            const nextIdx = dir < 0 ? safeIdx + 1 : safeIdx - 1;
            const slideOut = dir < 0 ? -swipeStep : swipeStep;
            dragX.value = reduced
              ? 0
              : withTiming(slideOut, { duration: 180 }, finished => {
                  if (finished) {
                    runOnJS(setIndex)(nextIdx);
                  }
                });
            if (reduced) {
              runOnJS(setIndex)(nextIdx);
            }
          } else {
            dragX.value = reduced
              ? 0
              : withSpring(0, { damping: 24, stiffness: 280, mass: 0.8 });
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.selected, total, locked, s, safeIdx, reduced, swipeStep],
  );
  const cardH = Math.round(baseCardH * carouselScale);
  const carouselH = Math.round(baseCarouselH * carouselScale);

  const infoW = Math.min(Math.round((tall ? 700 : 720) * s), w - 48);
  const landscapePickReserve = !tall && !p.selected ? 136 + Math.round(44 * s) + 16 : 0;
  const synopsisMaxW = Math.max(
    200,
    Math.min(Math.round(600 * s), tall ? infoW : w - landscapePickReserve * 2),
  );

  const selectedRole =
    activeStory && selectedRoleIdx >= 0 && selectedRoleIdx < activeStory.roles.length
      ? activeStory.roles[selectedRoleIdx]
      : null;

  const summaryText = selectedRole
    ? selectedRole.intro || '角色档案尚未公开。'
    : activeStory?.synopsis || '点击角色可查看公开背景介绍。';

  return (
    <View testID="lobby-view" style={styles.root}>
      {!p.useAppBackground && <Glow />}

      {/* 顶栏 .tp0 */}
      <View
        testID="lobby-tbar"
        accessibilityLabel="顶部栏"
        style={[styles.topBar, {
          top: 14 + insets.top, left: Math.max(tall ? 24 : 36, insets.left + 16),
          right: Math.max(tall ? 24 : 36, insets.right + 16),
        }]}
        {...({ role: 'banner' } as Record<string, unknown>)}
      >
        <Capsule>
          <IconButton disabled={locked} testID="lobby-change-pc-btn" icon="pc" label="换电脑" onPress={p.onChangePc} />
        </Capsule>
        <Text numberOfLines={1} style={[styles.connLabel, { color: c.ink2 }]}>
          {statusText}
        </Text>
        <View pointerEvents="none" style={{ flex: 1 }} />
        <Capsule>
          <TextButton
            disabled={locked}
            testID="lobby-devices-btn"
            text={`${onlineCount} 台平板`}
            label={`${onlineCount} 台平板，查看已连平板`}
            onPress={handleOpenDevices}
            style={{ paddingHorizontal: 14 }}
          />
          <IconButton disabled={locked} testID="lobby-settings-btn" icon="set" label="设置" onPress={p.onOpenSettings} />
        </Capsule>
      </View>

      {total === 0 || !activeStory ? (
        <MainRegion testID="lobby-empty" style={[styles.emptyStage, { gap: Math.round(26 * s) }]}>
          <LiveStatusRegion
            mode={!p.loading && Boolean(p.unavailable || p.tip) ? 'alert' : 'status'}
            testID="lobby-empty-status"
          >
            <ScreenHeading
              level={1}
              testID="lobby-empty-title"
              style={[
                styles.emptyTitle,
                {
                  fontSize: Math.round(44 * s),
                  lineHeight: Math.round(44 * 1.2 * s),
                  letterSpacing: Math.round(44 * 0.04 * s),
                  color: c.ink,
                },
              ]}
            >
              {p.loading ? '正在读取剧本' : p.unavailable || p.tip ? '读取剧本失败' : '电脑上还没有导入剧本'}
            </ScreenHeading>
          </LiveStatusRegion>
          <View
            style={[
              styles.refreshWrap,
              {
                width: Math.round(60 * s),
                height: Math.round(60 * s),
                borderRadius: Math.round(30 * s),
                backgroundColor: c.soft,
                opacity: p.loading || p.busy ? 0.5 : 1,
              },
            ]}
          >
            <ExtraIconButton
              testID="lobby-refresh-btn"
              icon="re"
              size={Math.round(30 * s)}
              label="刷新剧本列表"
              disabled={Boolean(p.loading || p.busy)}
              onPress={p.onRefresh}
              style={{
                width: Math.round(60 * s),
                height: Math.round(60 * s),
              }}
            />
          </View>
        </MainRegion>
      ) : (
        <MainRegion testID="lobby-main" style={StyleSheet.absoluteFill}>
          <View
            testID="lobby-stage"
            style={[
              styles.stage,
              {
                paddingTop: stageTopPad,
                paddingBottom: stageBottomPad,
                gap: Math.round((tall ? 12 : 8) * s),
              },
            ]}
          >
          {/* 筛选排序条（纯前端基于现有目录字段） */}
          {!p.selected && p.stories.length > 1 && (
            <View testID="lobby-filter-bar" style={[styles.filterBar, { maxWidth: infoW }]}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterChips}
              >
                <V2Pressable
                  testID="lobby-filter-all"
                  {...toggleButtonA11y(playerFilter === null, { disabled: locked })}
                  disabled={locked}
                  accessibilityLabel="全部人数"
                  onPress={() => { setPlayerFilter(null); setLocalIndex(0); }}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: playerFilter === null ? c.acc : c.soft,
                      borderColor: playerFilter === null ? c.acc : c.hair,
                    },
                  ]}
                >
                  <Text style={[styles.filterChipText, { color: playerFilter === null ? c.on : c.ink2 }]}>
                    全部
                  </Text>
                </V2Pressable>
                {playerCounts.map(count => {
                  const active = playerFilter === count;
                  return (
                    <V2Pressable
                      key={count}
                      testID={`lobby-filter-${count}`}
                      {...toggleButtonA11y(active, { disabled: locked })}
                      disabled={locked}
                      accessibilityLabel={`仅看 ${count} 人剧本`}
                      onPress={() => { setPlayerFilter(prev => (prev === count ? null : count)); setLocalIndex(0); }}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? c.acc : c.soft,
                          borderColor: active ? c.acc : c.hair,
                        },
                      ]}
                    >
                      <Text style={[styles.filterChipText, { color: active ? c.on : c.ink2 }]}>
                        {chineseNumber(count)}人
                      </Text>
                    </V2Pressable>
                  );
                })}
              </ScrollView>
              <V2Pressable
                testID="lobby-sort-btn"
                disabled={locked}
                accessibilityRole="button"
                accessibilityLabel={`切换排序方式，当前为${LOBBY_SORT_LABELS[sortMode]}`}
                onPress={() => { setSortMode(prev => LOBBY_NEXT_SORT[prev]); setLocalIndex(0); }}
                style={[styles.filterChip, { backgroundColor: c.soft, borderColor: c.hair }]}
              >
                <Text style={[styles.filterChipText, { color: c.ink }]}>{LOBBY_SORT_LABELS[sortMode]}</Text>
              </V2Pressable>
            </View>
          )}

          {/* 封面轮播 .cf */}
          <GestureDetector gesture={swipe}>
            <View testID="lobby-carousel" style={[styles.carousel, { height: carouselH }]}>
              {visibleStories.map((story, idx) => (
                <LobbyCoverCard
                  key={story.id}
                  story={story}
                  offset={circularOffset(idx, safeIdx, total)}
                  dragX={dragX}
                  cardW={cardW}
                  cardH={cardH}
                  metrics={carouselMetrics}
                  scale={s * carouselScale}
                  selected={Boolean(p.selected)}
                  disabled={Boolean(p.selected || locked)}
                  tall={tall}
                  isDay={isDay}
                  reduced={reduced}
                  onPress={() => {
                    if (p.selected || locked) return;
                    setIndex(idx);
                  }}
                />
              ))}
            </View>
          </GestureDetector>

          {/* 剧本信息 .lb0 */}
          <View testID="lobby-info" style={[styles.infoBox, { width: infoW }]}>
            <ScreenHeading
              level={1}
              testID="lobby-story-title"
              numberOfLines={1}
              style={[
                styles.storyTitle,
                {
                  fontSize: Math.round(46 * s),
                  lineHeight: Math.round(46 * 1.2 * s),
                  letterSpacing: Math.round(46 * 0.04 * s),
                  color: c.ink,
                },
              ]}
            >
              {activeStory.title}
            </ScreenHeading>

            <Text style={[styles.metaText, { fontSize: Math.round(18 * s), color: c.ink2 }]}>
              {chineseNumber(activeStory.playerCount)}人
              {activeStory.durationLabel ? `　${activeStory.durationLabel}` : ''}
            </Text>

            {p.selected ? (
              <LiveStatusRegion mode="status" testID="lobby-selected-state" style={styles.selectedWrap}>
                <Text style={[styles.selectedHint, { fontSize: Math.round(20 * s), color: c.ink2 }]}>
                  已选定《{activeStory.title}》，等其他平板
                </Text>
                <View style={[styles.peersRow, { maxWidth: infoW }]}>
                  {(p.peers ?? []).map(peer => (
                    <Text
                      key={peer.id}
                      numberOfLines={1}
                      style={[
                        styles.peerText,
                        { fontSize: Math.round(18 * s), color: peer.isSelf ? c.acc : c.ink2 },
                      ]}
                    >
                      {peer.label}
                    </Text>
                  ))}
                </View>
              </LiveStatusRegion>
            ) : (
              <>
                {activeStory.roles.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    testID="lobby-roles-row"
                    style={{ maxWidth: tall ? infoW : synopsisMaxW, maxHeight: 44, flexGrow: 0 }}
                    contentContainerStyle={styles.rolesRow}
                  >
                    {activeStory.roles.map((role, rIdx) => {
                      const active = rIdx === selectedRoleIdx;
                      return (
                        <V2Pressable
                          key={`${role.name}-${rIdx}`}
                          testID={`lobby-role-${rIdx}`}
                          {...toggleButtonA11y(active)}
                          onPress={() => setSelectedRoleIdx(prev => (prev === rIdx ? -1 : rIdx))}
                          style={styles.roleBtn}
                        >
                          <Text
                            style={[
                              styles.roleText,
                              {
                                fontSize: Math.round(19 * s),
                                color: active ? c.acc : c.ink2,
                                fontWeight: active ? '700' : '500',
                              },
                            ]}
                          >
                            {role.name}
                          </Text>
                        </V2Pressable>
                      );
                    })}
                  </ScrollView>
                )}
                <ScrollView
                  key={String(activeStory.id) + ':' + selectedRoleIdx}
                  nestedScrollEnabled
                  style={[
                    styles.synopsisScroll,
                    {
                      maxHeight: tall ? undefined : Math.round(68 * s),
                      maxWidth: synopsisMaxW,
                    },
                  ]}
                >
                  <Text
                    testID="lobby-synopsis"
                    style={[
                      styles.synopsis,
                      {
                        fontSize: Math.round(17 * s),
                        lineHeight: Math.round(17 * 1.75 * s),
                        maxWidth: synopsisMaxW,
                        color: c.ink2,
                      },
                    ]}
                  >
                    {summaryText}
                  </Text>
                </ScrollView>
              </>
            )}
          </View>

          {/* 竖屏底部居中 选定圆钮 或 等管理员选剧本（位于 flex 流内，不遮挡简介） */}
          {tall && !p.selected && (
            p.isAdmin !== false ? (
              <View
                testID="lobby-pick-wrap"
                style={styles.pickFlowWrap}
                pointerEvents="box-none"
              >
                <HoldDial
                  key={activeStory.id}
                  testID="lobby-hold-select"
                  onStart={() => p.onHoldStart?.(activeStory)}
                  onCancel={p.onHoldCancel}
                  label="按住选定，开始选角"
                  text="按住"
                  holdMs={p.holdMs ?? 850}
                  disabled={locked}
                  busy={Boolean(p.busy)}
                  onDone={() => p.onSelectStory?.(activeStory)}
                />
                <Text style={[styles.pickLabel, { fontSize: Math.round(17 * s), color: c.ink2 }]}>
                  选定
                </Text>
              </View>
            ) : (
              <View
                testID="lobby-wait-admin"
                style={styles.pickFlowWrap}
                pointerEvents="box-none"
              >
                <Text
                  pointerEvents="none"
                  style={[styles.pickLabel, { fontSize: Math.round(17 * s), color: c.ink2 }]}
                >
                  {p.hasAdmin === false ? '请在电脑上选剧本' : '等管理员选剧本'}
                </Text>
                {p.onRequestTakeover ? (
                  <V2Pressable
                    testID="lobby-takeover-admin-btn"
                    feedback="opacity"
                    accessibilityRole="button"
                    accessibilityLabel="接管管理员"
                    onPress={p.onRequestTakeover}
                    style={styles.takeoverLinkBtn}
                  >
                    <Text
                      style={[
                        styles.takeoverLinkText,
                        {
                          fontSize: Math.round(15 * s),
                          color: c.acc,
                          borderBottomColor: c.acc,
                        },
                      ]}
                    >
                      接管管理员
                    </Text>
                  </V2Pressable>
                ) : null}
              </View>
            )
          )}

          {/* 底部圆点分页 */}
          {!p.selected && total > 1 && (
            <View style={styles.dotsWrap} pointerEvents="box-none">
              <PageDots
                testID="lobby-dots"
                total={total}
                current={safeIdx}
                onSelectIndex={locked ? undefined : setIndex}
                label="剧本"
              />
            </View>
          )}

          {/* 横屏右下 选定圆钮 或 等管理员选剧本 */}
          {!tall && !p.selected && (
            p.isAdmin !== false ? (
              <View
                testID="lobby-pick-wrap"
                style={[
                  styles.pickWrap,
                  { right: Math.round(44 * s), bottom: Math.round(38 * s) + db, alignItems: 'center' },
                ]}
                pointerEvents="box-none"
              >
                <HoldDial
                  key={activeStory.id}
                  testID="lobby-hold-select"
                  onStart={() => p.onHoldStart?.(activeStory)}
                  onCancel={p.onHoldCancel}
                  label="按住选定，开始选角"
                  text="按住"
                  holdMs={p.holdMs ?? 850}
                  disabled={locked}
                  busy={Boolean(p.busy)}
                  onDone={() => p.onSelectStory?.(activeStory)}
                />
                <Text style={[styles.pickLabel, { fontSize: Math.round(17 * s), color: c.ink2 }]}>
                  选定
                </Text>
              </View>
            ) : (
              <View
                testID="lobby-wait-admin"
                style={[
                  styles.pickWrap,
                  { right: Math.round(44 * s), bottom: Math.round(38 * s) + db, alignItems: 'center' },
                ]}
                pointerEvents="box-none"
              >
                <Text
                  pointerEvents="none"
                  style={[styles.pickLabel, { fontSize: Math.round(17 * s), color: c.ink2 }]}
                >
                  {p.hasAdmin === false ? '请在电脑上选剧本' : '等管理员选剧本'}
                </Text>
                {p.onRequestTakeover ? (
                  <V2Pressable
                    testID="lobby-takeover-admin-btn"
                    feedback="opacity"
                    accessibilityRole="button"
                    accessibilityLabel="接管管理员"
                    onPress={p.onRequestTakeover}
                    style={styles.takeoverLinkBtn}
                  >
                    <Text
                      style={[
                        styles.takeoverLinkText,
                        {
                          fontSize: Math.round(15 * s),
                          color: c.acc,
                          borderBottomColor: c.acc,
                        },
                      ]}
                    >
                      接管管理员
                    </Text>
                  </V2Pressable>
                ) : null}
              </View>
            )
          )}
          </View>
        </MainRegion>
      )}

      {!modalOpen ? p.floatingOverlay : null}
      {p.tip ? <Toast text={p.tip} bottom={120 + db} onPress={p.onDismissTip} /> : null}
      {!p.onOpenDevices && (
        <DevicesModal
          visible={devicesOpen}
          devices={resolvedModalDevices}
          isAdmin={p.isAdmin}
          onRequestTakeover={p.onRequestTakeover ? () => {
            setDevicesOpen(false);
            p.onRequestTakeover?.();
          } : undefined}
          onClose={() => setDevicesOpen(false)}
        />
      )}

      {p.settingsModal && <ReadingSettingsModal {...p.settingsModal} />}
      <AdminNoticeBanner visible={Boolean(p.adminNotice)} testID="lobby-admin-notice" />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: {
    position: 'absolute',
    zIndex: 20,
    left: 34,
    right: 26,
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  connLabel: {
    fontFamily: SONG,
    fontSize: 17,
    fontWeight: '500',
    flexShrink: 1,
  },
  takeoverLinkBtn: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  takeoverLinkText: {
    fontFamily: SONG,
    fontWeight: '500',
    borderBottomWidth: 1,
    paddingBottom: 2,
  },
  emptyStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  emptyTitle: {
    fontFamily: SONG,
    fontWeight: '600',
    textAlign: 'center',
  },
  refreshWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    alignItems: 'center',
  },
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: 8,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  filterChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  filterChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  carousel: {
    width: '100%',
    position: 'relative',
    flexShrink: 0,
  },
  coverSlot: {
    position: 'absolute',
    left: '50%',
    top: 0,
    borderRadius: 10,
    overflow: 'hidden',
  },
  coverBtn: {
    flex: 1,
  },
  infoBox: {
    flex: 1,
    minHeight: 0,
    alignSelf: 'center',
    alignItems: 'center',
  },
  synopsisScroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  storyTitle: {
    fontFamily: SONG,
    fontWeight: '600',
    textAlign: 'center',
  },
  metaText: {
    fontFamily: SONG,
    fontWeight: '500',
    marginTop: 6,
    marginBottom: 10,
    textAlign: 'center',
  },
  rolesRow: {
    flexDirection: 'row',
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 24,
  },
  roleBtn: {
    height: 44,
    justifyContent: 'center',
  },
  roleText: {
    fontFamily: SONG,
  },
  synopsis: {
    marginTop: 8,
    textAlign: 'center',
  },
  selectedWrap: {
    alignItems: 'center',
  },
  selectedHint: {
    fontFamily: SONG,
    fontWeight: '500',
    marginTop: 8,
    marginBottom: 14,
    textAlign: 'center',
  },
  peersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 30,
  },
  peerText: {
    fontFamily: SONG,
    fontWeight: '500',
  },
  dotsWrap: {
    width: '100%',
    alignItems: 'center',
    flexShrink: 0,
  },
  pickFlowWrap: {
    alignItems: 'center',
    flexShrink: 0,
    gap: 4,
  },
  pickWrap: {
    position: 'absolute',
    gap: 4,
  },
  pickLabel: {
    fontFamily: SONG,
    fontWeight: '500',
    textAlign: 'center',
  },
});
