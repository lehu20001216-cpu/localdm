import { type ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { APP_MOTION } from '../theme/appMotion';
import { chineseNumber } from '../v2/fanLayout';
import { Capsule, Glow, HoldDial, IconButton, LiveStatusRegion, MainRegion, ScreenHeading, TextButton, Toast, V2Pressable } from '../v2/kit';
import { MOTION, SHADOW, SONG, fade, useV2 } from '../v2/theme';
import { DevicesModal, type DeviceItem } from './DevicesModal';
import { ExtraIconButton } from './icons';
import { PageDots, StoryCoverArt } from './kitExtra';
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
  settingsModal?: ReadingSettingsModalProps | null;
  adminNotice?: boolean;
  tip?: string | null;
  onDismissTip?: () => void;
}

export function circularOffset(index: number, active: number, total: number): number {
  if (total < 3) return index - active;
  return ((index - active + total + (total >> 1)) % total) - (total >> 1);
}

function LobbyCoverCard({
  story,
  offset,
  cardW,
  cardH,
  selected,
  tall,
  isDay,
  reduced,
  onPress,
}: {
  story: LobbyStoryItem;
  offset: number;
  cardW: number;
  cardH: number;
  selected: boolean;
  tall: boolean;
  isDay: boolean;
  reduced: boolean;
  onPress: () => void;
}) {
  const { c } = useV2();
  const abs = Math.abs(offset);
  const hidden = (selected && offset !== 0) || abs > (tall ? 1 : 3);
  const targetX = Math.sign(offset) * (cardW * 0.86 + (abs - 1) * cardW * 0.62) * (abs ? 1 : 0);
  const targetScale = abs ? 0.78 - 0.08 * (abs - 1) : 1;
  const targetOpacity = hidden ? 0 : 1;

  const tx = useSharedValue(targetX);
  const sc = useSharedValue(targetScale);
  const op = useSharedValue(targetOpacity);

  useEffect(() => {
    if (reduced) {
      tx.value = targetX;
      sc.value = targetScale;
      op.value = targetOpacity;
      return;
    }
    tx.value = withTiming(targetX, { ...MOTION.deal });
    sc.value = withTiming(targetScale, { ...MOTION.deal });
    op.value = withTiming(targetOpacity, { ...MOTION.zoomIn });
  }, [targetX, targetScale, targetOpacity, reduced, tx, sc, op]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: op.value,
    transform: [{ translateX: tx.value }, { scale: sc.value }],
  }));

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
          boxShadow: isDay
            ? '0 22px 44px rgba(0,0,0,.18), 0 0 0 1px rgba(90,50,30,.12)'
            : '0 30px 60px rgba(0,0,0,.5), 0 0 0 1px rgba(255,255,255,.1)',
        },
        animStyle,
      ]}
    >
      <V2Pressable
        testID={`lobby-cover-${story.id}`}
        accessibilityRole="button"
        accessibilityLabel={countLabel}
        accessibilityState={{ selected: offset === 0 }}
        onPress={onPress}
        style={[
          styles.coverBtn,
          offset !== 0 && Platform.OS === 'web'
            ? ({ filter: isDay ? 'saturate(0.75) brightness(1.06)' : 'brightness(0.55)' } as object)
            : null,
        ]}
      >
        <StoryCoverArt
          title={story.title}
          source={story.cover}
          publicCover
          paletteIndex={story.paletteIndex ?? 0}
          radius={10}
          titleSize={Math.round(tall ? 60 : 52)}
          titleTop={Math.round(tall ? 36 : 30)}
          titleRight={Math.round(tall ? 32 : 28)}
        />
        {offset !== 0 && Platform.OS !== 'web' && (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: isDay ? c.bg : fade(0.35), opacity: isDay ? 0.22 : 1 },
            ]}
          />
        )}
      </V2Pressable>
    </Animated.View>
  );
}

/** 第 6 页：大厅选本（对应设计稿 lobby 与 LobbyScreen.tsx）。 */
export function LobbyView(p: LobbyViewProps) {
  const { c, w, s, tall, dt, db, reduced, dark, insets } = useV2();
  const isDay = !dark;
  const [localIndex, setLocalIndex] = useState(p.activeIndex ?? 0);
  const [selectedRoleIdx, setSelectedRoleIdx] = useState(-1);
  const [devicesOpen, setDevicesOpen] = useState(false);

  const controlled = p.activeIndex !== undefined;
  const rawIdx = controlled ? p.activeIndex! : localIndex;
  const total = p.stories.length;
  const safeIdx = total === 0 ? 0 : ((rawIdx % total) + total) % total;
  const activeStory = p.stories[safeIdx] ?? null;

  useEffect(() => {
    setSelectedRoleIdx(-1);
  }, [safeIdx, activeStory?.id]);

  const setIndex = (next: number) => {
    if (total === 0 || p.busy || p.selected) return;
    const normalized = ((next % total) + total) % total;
    if (!controlled) setLocalIndex(normalized);
    p.onChangeIndex?.(normalized);
  };

  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!p.selected && total > 1 && !p.busy)
        .activeOffsetX([-16, 16])
        .failOffsetY([-22, 22])
        .onEnd(e => {
          if (Math.abs(e.translationX) < 46 * s) return;
          runOnJS(setIndex)(e.translationX < 0 ? safeIdx + 1 : safeIdx - 1);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.selected, total, p.busy, s, safeIdx],
  );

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
  const cardW = Math.round((tall ? 400 : 286) * s);
  const cardH = Math.round((tall ? 590 : 420) * s);
  const carouselTop = Math.round((tall ? 110 : 76) * s) + dt;
  const carouselH = Math.round((tall ? 600 : 440) * s);
  const infoTop = Math.round((tall ? 738 : 524) * s) + dt;
  const infoW = Math.min(Math.round((tall ? 700 : 720) * s), w - 48);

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
          <IconButton disabled={p.busy} testID="lobby-change-pc-btn" icon="pc" label="换电脑" onPress={p.onChangePc} />
        </Capsule>
        {(!p.adminNotice || w >= 800) && (
          <Text numberOfLines={1} style={[styles.connLabel, { color: c.ink2 }]}>
            {statusText}
          </Text>
        )}
        <View pointerEvents="none" style={{ flex: 1, alignItems: 'center' }}>
          {p.adminNotice && (
            <Text testID="lobby-admin-notice" accessibilityLiveRegion="polite" numberOfLines={1}
              accessibilityLabel="你是管理员，由你带大家进入下一环节"
              style={[styles.connLabel, { color: c.ink }]}>
              {w < 700 ? '你是管理员' : '你是管理员，由你带大家进入下一环节'}
            </Text>
          )}
        </View>
        <Capsule>
          <TextButton
            testID="lobby-devices-btn"
            text={`${onlineCount} 台平板`}
            label="查看已连平板"
            onPress={handleOpenDevices}
            style={{ paddingHorizontal: 14 }}
          />
          <IconButton disabled={p.busy} testID="lobby-settings-btn" icon="set" label="设置" onPress={p.onOpenSettings} />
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
                opacity: p.loading ? 0.5 : 1,
              },
            ]}
          >
            <ExtraIconButton
              testID="lobby-refresh-btn"
              icon="re"
              size={Math.round(30 * s)}
              label="刷新剧本列表"
              disabled={Boolean(p.loading)}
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
          {/* 封面轮播 .cf */}
          <GestureDetector gesture={swipe}>
            <View testID="lobby-carousel" style={[styles.carousel, { top: carouselTop, height: carouselH }]}>
              {p.stories.map((story, idx) => (
                <LobbyCoverCard
                  key={story.id}
                  story={story}
                  offset={circularOffset(idx, safeIdx, total)}
                  cardW={cardW}
                  cardH={cardH}
                  selected={Boolean(p.selected)}
                  tall={tall}
                  isDay={isDay}
                  reduced={reduced}
                  onPress={() => {
                    if (p.selected || p.busy) return;
                    setIndex(idx);
                  }}
                />
              ))}
            </View>
          </GestureDetector>

          {/* 剧本信息 .lb0 */}
          <View testID="lobby-info" style={[styles.infoBox, { top: infoTop, width: infoW }]}>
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
                    style={{ maxWidth: infoW, maxHeight: 44 }}
                    contentContainerStyle={styles.rolesRow}
                  >
                    {activeStory.roles.map((role, rIdx) => {
                      const active = rIdx === selectedRoleIdx;
                      return (
                        <V2Pressable
                          key={`${role.name}-${rIdx}`}
                          testID={`lobby-role-${rIdx}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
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
                <ScrollView key={String(activeStory.id) + ':' + selectedRoleIdx} nestedScrollEnabled
                  style={{ maxHeight: Math.round(68 * s), maxWidth: Math.round(600 * s) }}>
                <Text
                  testID="lobby-synopsis"
                  style={[
                    styles.synopsis,
                    {
                      fontSize: Math.round(17 * s),
                      lineHeight: Math.round(17 * 1.75 * s),
                      maxWidth: Math.round(600 * s),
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

          {/* 底部圆点分页 */}
          {!p.selected && total > 1 && (
            <View style={[styles.dotsWrap, { bottom: (tall ? 30 : 26) + db }]} pointerEvents="box-none">
              <PageDots
                testID="lobby-dots"
                total={total}
                current={safeIdx}
                onSelectIndex={p.busy ? undefined : setIndex}
                label="剧本"
              />
            </View>
          )}

          {/* 右下/底部居中 选定圆钮 或 等管理员选剧本 */}
          {!p.selected && (
            p.isAdmin !== false ? (
              <View
                testID="lobby-pick-wrap"
                style={[
                  styles.pickWrap,
                  tall
                    ? { left: 0, right: 0, bottom: Math.round(80 * s) + db, alignItems: 'center' }
                    : { right: Math.round(44 * s), bottom: Math.round(38 * s) + db, alignItems: 'center' },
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
                  disabled={Boolean(p.busy || devicesOpen || p.settingsModal?.visible)}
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
                  tall
                    ? { left: 0, right: 0, bottom: Math.round(120 * s) + db, alignItems: 'center' }
                    : { right: Math.round(44 * s), bottom: Math.round(38 * s) + db, alignItems: 'center' },
                ]}
                pointerEvents="none"
              >
                <Text style={[styles.pickLabel, { fontSize: Math.round(17 * s), color: c.ink2 }]}>
                  {p.hasAdmin === false ? '请在电脑上选剧本' : '等管理员选剧本'}
                </Text>
              </View>
            )
          )}
        </MainRegion>
      )}

      {p.tip ? <Toast text={p.tip} bottom={120 + db} onPress={p.onDismissTip} /> : null}
      {!p.onOpenDevices && (
        <DevicesModal
          visible={devicesOpen}
          devices={resolvedModalDevices}
          onClose={() => setDevicesOpen(false)}
        />
      )}

      {p.settingsModal && <ReadingSettingsModal {...p.settingsModal} />}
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
  carousel: {
    position: 'absolute',
    left: 0,
    right: 0,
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
    position: 'absolute',
    alignSelf: 'center',
    alignItems: 'center',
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
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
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
