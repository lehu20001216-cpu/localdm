import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { AppIcon } from '../components/AppIcon';
import { DevicesPopover } from '../components/DevicesPopover';
import { GlassModal } from '../components/GlassModal';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import type { AdminActionContext, PackageSummary } from '../data/models';
import { useTheme } from '../theme/ThemeContext';

const NOIMG_TINTS = ['#3B2228', '#2E2632', '#26302B', '#3A2E20'] as const;

function resolveRoleImageUri(imageUrl: string | null | undefined, serverAddress: string): string | null {
  if (!imageUrl) return null;
  if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://') || imageUrl.startsWith('data:')) {
    return imageUrl;
  }
  const base = serverAddress.trim().replace(/\/+$/, '');
  if (!base) return imageUrl;
  const fullBase = base.startsWith('http://') || base.startsWith('https://') ? base : `http://${base}`;
  return `${fullBase}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
}

function CoverCollage({
  pkg,
  width,
  height,
  serverAddress,
  palette,
}: {
  pkg: PackageSummary;
  width: number;
  height: number;
  serverAddress: string;
  palette: ReturnType<typeof useTheme>;
}) {
  const roles = pkg.roles ?? [];
  const tiles = [0, 1, 2, 3].map((idx) => roles[idx] ?? null);

  const renderTile = (role: (typeof tiles)[number], idx: number) => {
    const uri = resolveRoleImageUri(role?.imageUrl, serverAddress);
    const char = role?.name?.trim().slice(-1) || pkg.title.slice(idx, idx + 1) || '剧';
    const bg = NOIMG_TINTS[idx % NOIMG_TINTS.length];
    return (
      <View
        key={idx}
        style={[
          styles.collageTile,
          { backgroundColor: bg },
        ]}
      >
        {uri ? (
          <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
        ) : (
          <Text style={[styles.collageFallbackChar, { color: palette.brassHi }]}>
            {char}
          </Text>
        )}
      </View>
    );
  };

  return (
    <View
      style={[
        styles.collageFrame,
        {
          width,
          height,
          borderColor: palette.glassBorder,
          backgroundColor: palette.panel,
        },
      ]}
    >
      <View style={styles.collageGrid}>
        <View style={styles.collageRow}>
          {renderTile(tiles[0] ?? null, 0)}
          {renderTile(tiles[1] ?? null, 1)}
        </View>
        <View style={styles.collageRow}>
          {renderTile(tiles[2] ?? null, 2)}
          {renderTile(tiles[3] ?? null, 3)}
        </View>
      </View>
    </View>
  );
}

/**
 * 选本大厅（对照 v7/01.png 方向一·台前、v7/04.png 空态、v9/02.png 平板列表气泡）。
 */
export function LobbyScreen() {
  const app = useAppState();
  const palette = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const topPad = insets.top > 0 ? insets.top : 24;
  const { width, height } = useWindowDimensions();

  const [packages, setPackages] = useState<PackageSummary[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [confirmation, setConfirmation] = useState<{
    packageId: string;
    title: string;
    context: AdminActionContext;
  } | null>(null);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const api = app.api;
  const generation = app.catalog.generation;
  const instanceId = app.catalog.taskIdentity?.instanceId;

  const load = async () => {
    setFeedback('');
    try {
      const list = await app.fetchPackages();
      setPackages(list);
      setActiveIndex((prev) => (list.length === 0 ? 0 : Math.min(prev, list.length - 1)));
    } catch {
      setFeedback('剧本目录未能读取，请重试。');
    }
  };

  useEffect(() => {
    let active = true;
    setConfirmation(null);
    void app
      .fetchPackages()
      .then((list) => {
        if (!active) return;
        setPackages(list);
        setActiveIndex(0);
      })
      .catch(() => {
        if (active) setFeedback('剧本目录未能读取，请重试。');
      });
    return () => {
      active = false;
    };
  }, [app, api, generation, instanceId]);

  const activePkg = packages[activeIndex] ?? null;
  const devices = app.catalog.devices ?? [];
  const onlineCount = devices.filter((d) => d.online !== false).length;

  const stepIndex = (delta: number) => {
    if (packages.length <= 1) return;
    setActiveIndex((prev) => (prev + delta + packages.length) % packages.length);
  };

  const panRef = useRef({ stepIndex });
  panRef.current = { stepIndex };
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 18 && Math.abs(g.dy) < 24,
        onPanResponderRelease: (_, g) => {
          if (g.dx < -40) panRef.current.stepIndex(1);
          else if (g.dx > 40) panRef.current.stepIndex(-1);
        },
      }),
    [],
  );

  const confirmOpen = async () => {
    if (!confirmation || !app.isAdmin || busy) return;
    const captured = confirmation;
    setConfirmation(null);
    setBusy(true);
    const result = await app.adminAction('open', captured.packageId, captured.context);
    setFeedback(result.message);
    setBusy(false);
  };

  const leftNeighborIndex =
    packages.length > 1 ? (activeIndex - 1 + packages.length) % packages.length : -1;
  const rightNeighborIndex =
    packages.length > 2
      ? (activeIndex + 1) % packages.length
      : packages.length === 2
        ? activeIndex === 0
          ? 1
          : -1
        : -1;
  const effectiveLeftIndex =
    packages.length === 2 && activeIndex === 0 ? -1 : leftNeighborIndex;
  const effectiveRightIndex =
    packages.length === 2 && activeIndex === 1 ? -1 : rightNeighborIndex;

  const showSideNeighbors = width >= 980 && packages.length > 1;
  // v7 .l1c：上 92、下 70，封面占满这段高度，宽高比 0.72
  const coverH = Math.max(320, height - 162);
  const coverW = Math.round(coverH * 0.72);

  return (
    <View style={[styles.root, { paddingTop: topPad + 16 }]}>
      {/* 顶栏：左连接状态+换电脑，右刷新+平板数 */}
      <View style={styles.topBar}>
        <View style={styles.topGroup}>
          <GlassSurface borderRadius={18} style={styles.topPill}>
            <View style={styles.topPillInner}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: app.online ? palette.ok : palette.warn },
                ]}
              />
              <Text style={[styles.topPillText, { color: palette.ink2 }]} numberOfLines={1}>
                已连 · {app.serverAddress || '本机'}
              </Text>
            </View>
          </GlassSurface>
          <Pressable onPress={() => void app.disconnect()}>
            <GlassSurface borderRadius={18} style={styles.topPill}>
              <View style={styles.topPillInner}>
                <AppIcon name="swap" size={14} color={palette.ink2} />
                <Text style={[styles.topPillText, { color: palette.ink2 }]}>换电脑</Text>
              </View>
            </GlassSurface>
          </Pressable>
        </View>

        <View style={styles.topGroup}>
          <Pressable onPress={() => void load()}>
            <GlassSurface borderRadius={18} style={styles.topPill}>
              <View style={styles.topPillInner}>
                <Text style={[styles.topPillText, { color: palette.brass }]}>刷新剧本</Text>
              </View>
            </GlassSurface>
          </Pressable>
          <Pressable
            onPress={() => setDevicesOpen((v) => !v)}
            accessibilityLabel="查看已连平板"
          >
            <GlassSurface
              borderRadius={18}
              style={[
                styles.topPill,
                devicesOpen ? { borderColor: palette.brass } : null,
              ]}
            >
              <View style={styles.topPillInner}>
                <View style={[styles.statusDot, { backgroundColor: palette.ok }]} />
                <Text style={[styles.topPillText, { color: palette.ink }]}>
                  {onlineCount} 台平板
                </Text>
              </View>
            </GlassSurface>
          </Pressable>
        </View>
      </View>

      {/* 主舞台：空态或台前剧本轮播 */}
      {packages.length === 0 ? (
        <View style={styles.emptyStage}>
          <View style={styles.emptyContent}>
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>电脑上还没有导入剧本</Text>
            <Text style={[styles.emptySub, { color: palette.ink3 }]}>
              在电脑端「剧本库」导入并准备好后，这里会自动列出来
            </Text>
            <Pressable onPress={() => void load()}>
              <GlassSurface borderRadius={20} style={styles.emptyBtnPill}>
                <View style={styles.emptyBtnInner}>
                  <Text style={[styles.emptyBtnText, { color: palette.ink2 }]}>刷新剧本</Text>
                </View>
              </GlassSurface>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.stageWrap} {...panResponder.panHandlers}>
          <View style={styles.carouselRow}>
            {/* 左侧缩略剧本 */}
            {showSideNeighbors ? (
              <View style={[styles.sideSlot, styles.sideL]}>
                {effectiveLeftIndex >= 0 && packages[effectiveLeftIndex] ? (
                  <Pressable
                    onPress={() => setActiveIndex(effectiveLeftIndex)}
                    style={styles.sideCard}
                    accessibilityLabel={`查看剧本 ${packages[effectiveLeftIndex].title}`}
                  >
                    <CoverCollage
                      pkg={packages[effectiveLeftIndex]}
                      width={143}
                      height={198}
                      serverAddress={app.serverAddress}
                      palette={palette}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.sideTitle, { color: palette.ink2 }]}
                    >
                      《{packages[effectiveLeftIndex].title}》
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {/* 中央主选剧本卡（左 2x2 拼图封面 + 右剧本信息与角色条，对照 v7/01.png） */}
            {activePkg ? (
              <View style={styles.centerSlot}>
                <CoverCollage
                  pkg={activePkg}
                  width={coverW}
                  height={coverH}
                  serverAddress={app.serverAddress}
                  palette={palette}
                />

                <View style={styles.centerRightCol}>
                  <View style={styles.centerInfo}>
                    <Text style={[styles.scriptTitle, { color: palette.ink }]} numberOfLines={1}>
                      {activePkg.title}
                    </Text>
                    <Text style={[styles.scriptMeta, { color: palette.ink3 }]}>
                      {activePkg.playerCount} 人 ·{' '}
                      {activePkg.durationMinutes == null
                        ? '时长未提供'
                        : `约 ${activePkg.durationMinutes} 分钟`}
                    </Text>
                    <Text
                      style={[styles.scriptSynopsis, { color: palette.ink2 }]}
                      numberOfLines={3}
                    >
                      {activePkg.synopsis || '暂无公开简介，选角后可直接打开角色本'}
                    </Text>
                  </View>

                  {/* 角色小海报条 */}
                  {(activePkg.roles ?? []).length > 0 ? (
                    <View style={styles.roleStrip}>
                      {(activePkg.roles ?? []).slice(0, 6).map((role, idx) => {
                        const uri = resolveRoleImageUri(role.imageUrl, app.serverAddress);
                        const lastChar = role.name.trim().slice(-1) || '角';
                        const fallbackBg = NOIMG_TINTS[idx % NOIMG_TINTS.length];
                        return (
                          <View key={`${role.name}-${idx}`} style={styles.roleChip}>
                            <View
                              style={[
                                styles.roleThumb,
                                {
                                  backgroundColor: fallbackBg,
                                  borderColor: palette.glassBorder,
                                },
                              ]}
                            >
                              {uri ? (
                                <Image
                                  source={{ uri }}
                                  style={StyleSheet.absoluteFill}
                                  contentFit="cover"
                                />
                              ) : (
                                <Text style={[styles.roleThumbChar, { color: palette.brassHi }]}>
                                  {lastChar}
                                </Text>
                              )}
                            </View>
                            <Text
                              numberOfLines={1}
                              style={[styles.roleChipName, { color: palette.ink3 }]}
                            >
                              {role.name}
                            </Text>
                          </View>
                        );
                      })}
                    </View>
                  ) : null}

                  {/* 管理员主按钮 / 非管理员静候文案 */}
                  <View style={styles.ctaArea}>
                    {app.isAdmin ? (
                      <Pressable
                        disabled={busy || !app.online || !instanceId}
                        onPress={() =>
                          setConfirmation({
                            packageId: activePkg.id,
                            title: activePkg.title,
                            context: app.adminActionContext(),
                          })
                        }
                        style={[
                          styles.primaryBtn,
                          {
                            backgroundColor: palette.brass,
                            opacity: busy || !app.online || !instanceId ? 0.5 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.primaryBtnText, { color: palette.on }]}>
                          选定这本，开始选角
                        </Text>
                      </Pressable>
                    ) : (
                      <View style={[styles.waitPill, { borderColor: palette.line }]}>
                        <Text style={[styles.waitText, { color: palette.ink3 }]}>
                          等管理员选剧本
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              </View>
            ) : null}

            {/* 右侧缩略剧本 */}
            {showSideNeighbors ? (
              <View style={[styles.sideSlot, styles.sideR]}>
                {effectiveRightIndex >= 0 && packages[effectiveRightIndex] ? (
                  <Pressable
                    onPress={() => setActiveIndex(effectiveRightIndex)}
                    style={styles.sideCard}
                    accessibilityLabel={`查看剧本 ${packages[effectiveRightIndex].title}`}
                  >
                    <CoverCollage
                      pkg={packages[effectiveRightIndex]}
                      width={143}
                      height={198}
                      serverAddress={app.serverAddress}
                      palette={palette}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.sideTitle, { color: palette.ink2 }]}
                    >
                      《{packages[effectiveRightIndex].title}》
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>

          {/* 底部页点 */}
          {packages.length > 1 ? (
            <View style={styles.dotsRow}>
              {packages.map((pkg, idx) => {
                const on = idx === activeIndex;
                return (
                  <Pressable
                    key={pkg.id}
                    onPress={() => setActiveIndex(idx)}
                    style={[
                      styles.pageDot,
                      {
                        width: on ? 22 : 7,
                        backgroundColor: on ? palette.brass : palette.ink3,
                        opacity: on ? 1 : 0.45,
                      },
                    ]}
                  />
                );
              })}
            </View>
          ) : null}
        </View>
      )}

      {feedback ? (
        <View style={styles.feedbackBar}>
          <Text style={[styles.feedbackText, { color: palette.warn }]}>{feedback}</Text>
        </View>
      ) : null}

      <DevicesPopover
        visible={devicesOpen}
        onClose={() => setDevicesOpen(false)}
        anchor="right"
        topOffset={topPad + 62}
      />

      <GlassModal
        visible={confirmation !== null}
        onClose={() => setConfirmation(null)}
        variant="dialog"
      >
        <Text style={[styles.modalTitle, { color: palette.ink }]}>
          选定《{confirmation?.title}》？
        </Text>
        <Text style={[styles.modalDesc, { color: palette.ink2 }]}>
          选定后，所有已连平板将一起进入选角页面。
        </Text>
        <View style={styles.modalActions}>
          <Pressable
            onPress={() => setConfirmation(null)}
            style={[styles.modalBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2 }}>取消</Text>
          </Pressable>
          <Pressable
            onPress={() => void confirmOpen()}
            style={[styles.modalBtn, { backgroundColor: palette.brass }]}
          >
            <Text style={{ color: palette.on, fontWeight: '600' }}>确认选定</Text>
          </Pressable>
        </View>
      </GlassModal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 20,
    paddingBottom: 24,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  topGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topPill: {
    height: 36,
    justifyContent: 'center',
  },
  topPillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  topPillText: {
    fontSize: 13,
    fontWeight: '500',
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  emptyStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyContent: {
    alignItems: 'center',
    gap: 12,
    maxWidth: 440,
  },
  emptyTitle: {
    fontSize: 24,
    fontWeight: '500',
  },
  emptySub: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  emptyBtnPill: {
    marginTop: 10,
    height: 40,
    justifyContent: 'center',
  },
  emptyBtnInner: {
    paddingHorizontal: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  stageWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 24,
  },
  carouselRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    gap: 24,
  },
  // v7 .l1s：两侧剧本缩到 .62、贴屏边只露一截、透明 .38
  sideSlot: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 143,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideL: { left: -88 },
  sideR: { right: -88 },
  sideCard: {
    alignItems: 'center',
    gap: 8,
    opacity: 0.38,
  },
  sideTitle: {
    fontSize: 13,
    fontWeight: '500',
    maxWidth: 136,
  },
  centerSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: 880,
    gap: 40,
  },
  centerRightCol: {
    flex: 1,
    alignItems: 'flex-start',
    gap: 16,
  },
  collageFrame: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
  },
  collageGrid: {
    flex: 1,
    flexDirection: 'column',
  },
  collageRow: {
    flex: 1,
    flexDirection: 'row',
  },
  collageTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  collageFallbackChar: {
    fontSize: 38,
    fontWeight: '600',
    opacity: 0.78,
  },
  centerInfo: {
    alignItems: 'flex-start',
    gap: 6,
  },
  scriptTitle: {
    fontSize: 46,
    lineHeight: 51,
    fontWeight: '400',
    letterSpacing: 4.6,
  },
  scriptMeta: {
    fontSize: 14,
  },
  scriptSynopsis: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'left',
    maxWidth: 400,
    marginTop: 2,
  },
  roleStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    gap: 10,
  },
  roleChip: {
    alignItems: 'center',
    gap: 5,
    width: 50,
  },
  roleThumb: {
    width: 48,
    height: 62,
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleThumbChar: {
    fontSize: 16,
    fontWeight: '600',
  },
  roleChipName: {
    fontSize: 11,
  },
  ctaArea: {
    marginTop: 6,
    width: '100%',
    alignItems: 'flex-start',
  },
  primaryBtn: {
    width: 280,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: '600',
  },
  waitPill: {
    height: 40,
    paddingHorizontal: 22,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waitText: {
    fontSize: 14,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pageDot: {
    height: 7,
    borderRadius: 3.5,
  },
  feedbackBar: {
    alignItems: 'center',
  },
  feedbackText: {
    fontSize: 13,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '600',
    textAlign: 'center',
  },
  modalDesc: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 12,
    marginTop: 8,
  },
  modalBtn: {
    height: 40,
    paddingHorizontal: 22,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
