import { hitArea, targetFor } from '../theme/touch';
import { ActionPressable } from '../components/ActionPressable';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';
import * as RN from 'react-native';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { DevicesPopover } from '../components/DevicesPopover';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import type { PackageSummary } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/fonts';
import { designAnimation } from '../theme/designAnimation';
import { MotionPressable, MotionText, MotionView } from '../theme/cssMotion';
import { swipeSpring } from '../utils/pagedPosition';
import { useAppReducedMotion } from '../theme/motion';
import { playSfx } from '../utils/sfx';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { DESIGN_TRANSITION_EXTRA } from '../theme/designEasing';
import { designTransition } from '../theme/designAnimation';

const Platform = (RN as { Platform?: { OS?: string } }).Platform;


function SlidingCover({ index, position, children }: {
  index: number; position: SharedValue<number>; children: React.ReactNode;
}) {
  const motion = useAnimatedStyle(() => {
    const delta = index - position.value;
    const distance = Math.abs(delta);
    return {
      opacity: Math.max(0, 1 - distance * 0.45),
      zIndex: 4 - Math.round(distance),
      transform: [{ translateX: delta * 326 }, { scale: Math.max(0.6, 1 - distance * 0.18) }],
    };
  });
  return <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, motion]}>{children}</Animated.View>;
}

const CN_ORD = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾'] as const;
const DEFAULT_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

const COVER_GRADIENTS: ReadonlyArray<readonly [string, string]> = [
  [APP_COLORS.tint4B3A78, APP_COLORS.tint1A1230],
  [APP_COLORS.tint8A2E3C, APP_COLORS.tint240B11],
  [APP_COLORS.tint2F5E52, APP_COLORS.tint0F211C],
];

/**
 * 选本大厅（1:1 对齐 t1s4 轮播/设备/按住选定 & t1s5 空状态）：
 * 保持纯 RN 基础组件与 rAF 动画，确保在最小单测 Mock 与 Web/iOS/Android 下稳定运行。
 */
export function LobbyScreen() {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const insets = useContext(SafeAreaInsetsContext) ?? DEFAULT_INSETS;
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < winH;
  const isWeb = Platform?.OS === 'web';

  const [packages, setPackages] = useState<PackageSummary[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [refreshSpin, setRefreshSpin] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [holdProg, setHoldProg] = useState(0);
  const [openingPhase, setOpeningPhase] = useState<'idle' | 'expanding' | 'waiting'>('idle');

  const holdRafRef = useRef<number | null>(null);
  const expandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spinTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const packagesRef = useRef(packages);
  packagesRef.current = packages;

  const refreshPackages = useCallback(async () => {
    setLoading(true);
    setRefreshSpin(true);
    playSfx('tap');
    const started = Date.now();
    try {
      const list = await app.fetchPackages();
      setPackages(list);
      setActiveIndex((prev) => {
        if (list.length === 0) return 0;
        if (list.length === 3 && prev === 0) return 1;
        return Math.min(prev, list.length - 1);
      });
    } finally {
      setLoading(false);
      const elapsed = Date.now() - started;
      const waitMore = Math.max(0, 1500 - elapsed);
      if (spinTimerRef.current) clearTimeout(spinTimerRef.current);
      spinTimerRef.current = setTimeout(() => {
        setRefreshSpin(false);
        playSfx('land');
      }, waitMore);
    }
  }, [app]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    app
      .fetchPackages()
      .then((list) => {
        if (!active) return;
        setPackages(list);
        setActiveIndex((prev) => {
          if (list.length === 0) return 0;
          if (list.length === 3 && prev === 0) return 1;
          return Math.min(prev, list.length - 1);
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [app]);

  useEffect(() => {
    return () => {
      if (holdRafRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(holdRafRef.current);
      }
      if (expandTimerRef.current) clearTimeout(expandTimerRef.current);
      if (spinTimerRef.current) clearTimeout(spinTimerRef.current);
    };
  }, []);

  const safeIdx = packages.length === 0 ? 0 : Math.min(activeIndex, packages.length - 1);
  const activePkg = packages[safeIdx] ?? null;
  const dotRail = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const dotSize = targetFor(Platform?.OS ?? 'ios');
  const railWidth = isPortrait ? winW - insets.left - insets.right : 624;
  useEffect(() => {
    if (packages.length * dotSize <= railWidth) return;
    dotRail.current?.scrollTo?.({
      x: Math.max(0, (safeIdx + 0.5) * dotSize - railWidth / 2),
      animated: !reducedMotion,
    });
  }, [packages.length, railWidth, reducedMotion, safeIdx, dotSize]);
  const emptyOutlineMotions = [
    designAnimation('t1Float1', '#t1s5 .outline:nth-child(1)', { reducedMotion }),
    designAnimation('t1Float2', '#t1s5 .outline:nth-child(2)', { reducedMotion }),
    designAnimation('t1Float3', '#t1s5 .outline:nth-child(3)', { reducedMotion }),
  ] as const;
  const waitingOrbMotion = (index: number) =>
    designAnimation('t1Orb', '#t1s4 .wait .orb i', { delay: index * 1600, reducedMotion });
  const refreshSpinMotion = designAnimation('t1Spin', 'div.empty>button.ghost.press>span.arc>svg', { reducedMotion });

  const commitOpenPackage = useCallback(
    async (pkg: PackageSummary) => {
      if (!app.isAdmin || busy) return;
      setDevicesOpen(false);
      setOpeningPhase('expanding');
      playSfx('done');
      if (expandTimerRef.current) clearTimeout(expandTimerRef.current);
      expandTimerRef.current = setTimeout(() => {
        setOpeningPhase('waiting');
      }, 850);

      if (app.showDemoMode) return;
      setBusy(true);
      const context = app.adminActionContext();
      const result = await app.adminAction('open', pkg.id, context);
      setFeedback(result.message);
      setBusy(false);
    },
    [app, busy],
  );

  const startHoldSelect = () => {
    if (!activePkg || !app.isAdmin || busy || openingPhase !== 'idle') return;
    if (holdRafRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(holdRafRef.current);
    }
    playSfx('down');
    const t0 = Date.now();
    const tick = () => {
      const p = Math.min(1, (Date.now() - t0) / 900);
      setHoldProg(p);
      if (p >= 1) {
        holdRafRef.current = null;
        setHoldProg(0);
        void commitOpenPackage(activePkg);
        return;
      }
      if (typeof requestAnimationFrame !== 'undefined') {
        holdRafRef.current = requestAnimationFrame(tick);
      }
    };
    if (typeof requestAnimationFrame !== 'undefined') {
      holdRafRef.current = requestAnimationFrame(tick);
    } else {
      void commitOpenPackage(activePkg);
    }
  };

  const cancelHoldSelect = () => {
    if (holdRafRef.current !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setHoldProg(0);
  };

  const position = useSharedValue(safeIdx);
  const start = useSharedValue(safeIdx);
  const last = packages.length - 1;
  useEffect(() => {
    position.value = reducedMotion || Math.abs(position.value - safeIdx) > 2
      ? safeIdx : withSpring(safeIdx, swipeSpring());
  }, [safeIdx, position, reducedMotion]);
  const settleCover = (index: number) => {
    if (index !== safeIdx) playSfx('tap');
    setActiveIndex(Math.max(0, Math.min(packagesRef.current.length - 1, index)));
  };
  const swipe = Gesture.Pan()
    .enabled(last > 0 && openingPhase === 'idle' && !busy)
    .activeOffsetX([-7, 7])
    .failOffsetY([-22, 22])
    .onStart(() => { start.value = position.value; })
    .onUpdate((e) => {
      const raw = start.value - e.translationX / 326;
      position.value = raw < 0 ? raw * 0.18 : raw > last ? last + (raw - last) * 0.18 : raw;
    })
    .onEnd((e) => {
      const projected = position.value - Math.max(-0.65, Math.min(0.65, e.velocityX / 1550));
      const target = Math.max(0, Math.min(last, Math.round(projected)));
      position.value = reducedMotion ? target : withSpring(target, swipeSpring(-e.velocityX / 326));
      runOnJS(settleCover)(target);
    })
    .onFinalize((_, ok) => {
      if (!ok) position.value = reducedMotion ? safeIdx : withSpring(safeIdx, swipeSpring());
    });

  const hostShort = app.serverAddress
    ? app.serverAddress.replace(/:\d+$/, '')
    : '192.168.1.20';
  const devices = app.catalog.devices ?? [];
  const onlineCount = devices.filter((d) => d.online !== false).length || devices.length;
  const sidePad = isPortrait ? 24 : 36;
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 24 : 36;
  const sideLeft = Math.max(sidePad, insets.left + 16);
  const sideRight = Math.max(sidePad, insets.right + 16);
  const bottomPad = insets.bottom > 0 ? insets.bottom + 12 : 0;
  const safeW = Math.max(320, winW - insets.left - insets.right);
  const safeH = Math.max(320, winH - insets.top - insets.bottom);
  const baseW = isPortrait ? 820 : 1180;
  const baseH = isPortrait ? 1180 : 820;
  const stageOffX = insets.left + Math.max(0, (safeW - baseW) / 2);
  const stageOffY = insets.top + Math.max(0, (safeH - baseH) / 2);
  const portraitCarouselTop = Math.max(topPad + 52, 96);

  const activeGradient = COVER_GRADIENTS[safeIdx % COVER_GRADIENTS.length]!;
  const ringBorderDeg = Math.round(holdProg * 360);

  return (
    <View style={styles.root}>
      {/* 顶栏 */}
      <View testID="lobby-tbar" style={[styles.tbar, { left: sideLeft, right: sideRight, top: topPad }]}>
        <GlassSurface borderRadius={999} style={styles.topPill}>
          <View style={styles.topPillInner}>
            <View style={[styles.dot, { backgroundColor: palette.brass }]} />
            <Text style={[styles.topPillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
              已连 · {hostShort}
            </Text>
          </View>
        </GlassSurface>

        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="换电脑"
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            void app.disconnect();
          }}
        >
          <GlassSurface borderRadius={999} style={styles.topPill}>
            <View style={styles.topPillInner}>
              <Text style={[styles.topPillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                换电脑
              </Text>
            </View>
          </GlassSurface>
        </ActionPressable>

        <View style={{ flex: 1 }} />

        <ActionPressable
          testID="lobby-devices-btn"
          accessibilityRole="button"
          accessibilityState={{ expanded: devicesOpen }}
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            setDevicesOpen((v) => !v);
          }}
          accessibilityLabel="查看已连平板"
        >
          <GlassSurface
            borderRadius={999}
            style={[
              styles.topPill,
              devicesOpen ? { borderColor: palette.brass } : null,
            ]}
          >
            <View style={styles.topPillInner}>
              <View style={[styles.dot, { backgroundColor: palette.brass }]} />
              <Text style={[styles.topPillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                {onlineCount} 台平板
              </Text>
            </View>
          </GlassSurface>
        </ActionPressable>
      </View>

      {/* 空状态 (t1s5) */}
      {packages.length === 0 ? (
        <View
          style={[
            styles.emptyRoot,
            {
              paddingTop: insets.top > 0 ? topPad + 40 : 24,
              paddingBottom: bottomPad,
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          <View style={styles.stackWrap}>
            {[
              {
                dx: -34,
                dy: 6,
                rot: '-11deg',
                brass: false,
              },
              {
                dx: 34,
                dy: 8,
                rot: '10deg',
                brass: false,
              },
              {
                dx: 0,
                dy: -4,
                rot: '0deg',
                brass: true,
              },
            ].map((item, idx) => (
              <MotionView
                key={idx}
                testID={`lobby-empty-outline-${idx + 1}`}
                style={[
                  styles.outlineCard,
                  {
                    backgroundColor: `${palette.panel}52`,
                    borderColor: item.brass
                      ? palette.isDark
                        ? designAlpha(COLORS.night.brass, 0.45)
                        : designAlpha(COLORS.night.accent, 0.45)
                      : palette.isDark
                        ? designAlpha(COLORS.night.ink, 0.30)
                        : designAlpha(COLORS.night.text, 0.28),
                    transform: [
                      { translateX: item.dx },
                      { translateY: item.dy },
                      { rotate: item.rot },
                    ],
                  },
                  emptyOutlineMotions[idx] ?? null,
                ]}
              />
            ))}
          </View>

          <Text style={[styles.emptyTitle, { color: palette.ink, fontFamily: FONT.disp }]}>
            电脑上还没有导入剧本
          </Text>

          <ActionPressable
            testID="lobby-refresh-btn"
            accessibilityRole="button"
            accessibilityLabel="刷新剧本列表"
            accessibilityState={{ disabled: loading, busy: loading }}
            onPress={() => void refreshPackages()}
            disabled={loading}
            hitSlop={hitArea(44)}
          >
            <GlassSurface
              borderRadius={999}
              style={[
                styles.refreshBtn,
                refreshSpin
                  ? {
                      gap: SPACE[2],
                      borderColor:
                        palette.isDark ? designAlpha(COLORS.night.brass, 0.55) : designAlpha(COLORS.night.accent, 0.55),
                    }
                  : null,
              ]}
            >
              {refreshSpin ? (
                <MotionView
                  testID="lobby-refresh-spin"
                  style={[
                    styles.spinArc,
                    {
                      borderColor: palette.brass,
                      borderTopColor: 'transparent',
                    },
                    refreshSpinMotion,
                  ]}
                />
              ) : null}
              <Text
                style={[
                  styles.refreshText,
                  {
                    color: refreshSpin ? palette.ink : palette.ink2,
                    fontFamily: FONT.sans,
                  },
                ]}
              >
                刷新
              </Text>
            </GlassSurface>
          </ActionPressable>
        </View>
      ) : activePkg ? (
        <View style={StyleSheet.absoluteFill}>
          {openingPhase !== 'waiting' ? (
            <>
              {/* 左侧抽象渐变轮播封面区 */}
              <GestureDetector gesture={swipe}>
              <View
                style={[
                  styles.carouselBox,
                  isPortrait
                    ? { left: Math.round(insets.left + (safeW - 624) / 2), top: portraitCarouselTop, width: 624, height: 480 }
                    : { left: stageOffX + 32, top: Math.max(topPad + 52, stageOffY + 128), width: 624, height: 560 },
                  isWeb
                    ? ({
                        WebkitMaskImage:
                          `linear-gradient(90deg, transparent, ${APP_COLORS.black} 10%, ${APP_COLORS.black} 90%, transparent)`,
                        maskImage:
                          `linear-gradient(90deg, transparent, ${APP_COLORS.black} 10%, ${APP_COLORS.black} 90%, transparent)`,
                      } as unknown as Record<string, unknown>)
                    : {},
                ]}
              >
                {packages.map((pkg, i) => {
                  const pos = i - safeIdx;

                  const [c1, c2] = COVER_GRADIENTS[i % COVER_GRADIENTS.length]!;
                  const isActive = pos === 0;
                  const coverTitleMotion = designTransition(['transform'], {
                    ...DESIGN_TRANSITION_EXTRA.t1s4CoverTitle,
                    reducedMotion,
                  });
                  return (
                    <SlidingCover key={pkg.id} index={i} position={position}>
                    <MotionPressable
                      testID={`lobby-cover-${i}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${pkg.title}，${pkg.playerCount || pkg.roles?.length || 6} 人`}
                      accessibilityState={{ selected: isActive }}
                      onPress={() => {
                        if (openingPhase !== 'idle') return;
                        playSfx('tap');
                        setActiveIndex(i);
                      }}
                      style={[
                        styles.coverCard,
                        {
                          top: isPortrait ? 16 : 40,
                          height: isPortrait ? 430 : 468,
                          backgroundColor: c2,
                          borderColor: isActive
                            ? palette.isDark
                              ? designAlpha(COLORS.night.brass, 0.45)
                              : designAlpha(COLORS.night.accent, 0.42)
                            : designAlpha(APP_COLORS.white, 0.12),
                        },
                        isWeb
                          ? ({
                              backgroundImage: `radial-gradient(70% 60% at 75% 80%, ${designAlpha(COLORS.night.brass, 0.22)}, transparent 70%), radial-gradient(90% 80% at 25% 20%, ${c1}, ${c2})`,
                              boxShadow: isActive
                                ? `0 40px 72px -22px ${designAlpha(APP_COLORS.black, 0.86)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.2)}`
                                : `0 32px 60px -24px ${designAlpha(APP_COLORS.black, 0.78)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.16)}`,
                            } as unknown as Record<string, unknown>)
                          : {},
                      ]}
                    >
                      {!isWeb ? (
                        <View
                          style={[
                            StyleSheet.absoluteFill,
                            { backgroundColor: c1, opacity: 0.35 },
                          ]}
                        />
                      ) : null}
                      <View style={styles.spine} />
                      <MotionText
                        style={[
                          styles.coverTitle,
                          {
                            fontFamily: FONT.serif,
                            transform: [{ translateX: pos * 64 }],
                          },
                          coverTitleMotion,
                        ]}
                      >
                        {pkg.title}
                      </MotionText>
                      <Text style={[styles.coverNum, { fontFamily: FONT.sans }, FONT.tabularNums]}>
                        {pkg.playerCount || pkg.roles?.length || 6} 人
                      </Text>
                    </MotionPressable>
                    </SlidingCover>
                  );
                })}
              </View>
              </GestureDetector>

              {/* 轮播圆点指示 */}
              <ScrollView
                ref={dotRail}
                horizontal
                showsHorizontalScrollIndicator={false}
                scrollEnabled={packages.length * dotSize > railWidth}
                contentContainerStyle={styles.dotsRow}
                style={[
                  { position: 'absolute', width: railWidth, height: dotSize },
                  isPortrait
                    ? { left: insets.left, top: portraitCarouselTop + 480 - (dotSize - 8) / 2 }
                    : { left: stageOffX + 32, bottom: Math.max(bottomPad + 24, winH - (stageOffY + 728)) - (dotSize - 8) / 2 },
                ]}
              >
                {packages.map((pkg, i) => {
                  const on = i === safeIdx;
                  return (
                    <ActionPressable
                      key={pkg.id}
                      testID={`lobby-dot-${i}`}
                      accessibilityRole="button"
                      accessibilityLabel={`切换到第 ${i + 1} 本剧本 ${pkg.title}`}
                      accessibilityState={{ selected: on }}
                      onPress={() => {
                        playSfx('tap');
                        setActiveIndex(i);
                      }}
                      style={{ width: dotSize, height: dotSize, justifyContent: 'center', alignItems: 'center' }}
                    >
                      <View pointerEvents="none" style={[
                        styles.dotBtn, { width: on ? 24 : 8, backgroundColor: on ? palette.brass : palette.inkFaint },
                      ]} />
                    </ActionPressable>
                  );
                })}
              </ScrollView>

              {/* 右侧剧本介绍与角色筹码 */}
              <View
                style={[
                  styles.infoCol,
                  isPortrait
                    ? { left: Math.max(48, insets.left + 24), right: Math.max(48, insets.right + 24), top: portraitCarouselTop + 520, paddingBottom: bottomPad }
                    : {
                        left: stageOffX + 692,
                        right: Math.max(sideRight, winW - stageOffX - 1180 + 54),
                        top: Math.max(topPad + 52, stageOffY + 206),
                        paddingBottom: bottomPad,
                      },
                ]}
              >
                <Text style={[styles.infoTitle, { color: palette.ink, fontFamily: FONT.disp }]}>
                  {activePkg.title}
                </Text>
                {(() => {
                  const count = activePkg.playerCount || activePkg.roles?.length || 0;
                  const parts: string[] = [];
                  if (count > 0) parts.push(`${count} 人`);
                  if (activePkg.durationMinutes != null && activePkg.durationMinutes > 0) {
                    parts.push(`约 ${activePkg.durationMinutes} 分钟`);
                  }
                  return parts.length > 0 ? (
                    <Text style={[styles.infoMeta, { color: palette.brass, fontFamily: FONT.sans }]}>
                      {parts.join(' · ')}
                    </Text>
                  ) : null;
                })()}
                <Text
                  style={[styles.infoDesc, { color: palette.ink2, fontFamily: FONT.sans }]}
                  numberOfLines={3}
                >
                  {activePkg.synopsis || '点击角色可查看公开背景介绍。'}
                </Text>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.charsRow}
                  style={styles.charsScroll}
                >
                  {(activePkg.roles ?? []).slice(0, 8).map((r, ri) => (
                    <GlassSurface
                      key={`${r.name}-${ri}`}
                      borderRadius={12}
                      style={[styles.charChip, { borderColor: palette.inkFaint }]}
                    >
                      <Text style={[styles.charOrd, { color: palette.ink, fontFamily: FONT.serif }]}>
                        {CN_ORD[ri] ?? String(ri + 1)}
                      </Text>
                      <Text
                        style={[styles.charName, { color: palette.ink3, fontFamily: FONT.sans }]}
                        numberOfLines={1}
                      >
                        {r.name}
                      </Text>
                    </GlassSurface>
                  ))}
                </ScrollView>

                {app.isAdmin ? (
                  <Pressable
                    testID="lobby-hold-open"
                    accessibilityRole="button"
                    accessibilityLabel="按住选定，开始选角"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPressIn={startHoldSelect}
                    onPressOut={cancelHoldSelect}
                    style={({ pressed }) => [
                      styles.selBtn,
                      {
                        backgroundColor: palette.brass,
                        transform: [{ scale: pressed ? 0.985 : 1 }],
                      },
                      isWeb
                        ? ({
                            boxShadow: `0 6px 20px -6px ${designAlpha(palette.brass, 0.70)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                          } as unknown as Record<string, unknown>)
                        : {},
                    ]}
                  >
                    <View
                      pointerEvents="none"
                      style={[
                        styles.holdOverlay,
                        {
                          width: `${Math.round(holdProg * 100)}%`,
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.ringTrack,
                        {
                          borderColor:
                            holdProg > 0
                              ? palette.on
                              : `${palette.on}48`,
                          borderTopColor: palette.on,
                          transform: [{ rotate: `${ringBorderDeg}deg` }],
                        },
                      ]}
                    />
                    <Text
                      style={[
                        styles.selBtnText,
                        { color: palette.on, fontFamily: FONT.sans },
                      ]}
                    >
                      按住选定，开始选角
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.waitAdminWrap}>
                    <Text style={[styles.waitAdminText, { color: palette.ink3, fontFamily: FONT.sans }]}>
                      {app.catalog.hasAdmin ? '等管理员选剧本' : '请在电脑上选剧本'}
                    </Text>
                  </View>
                )}

                {feedback ? (
                  <Text style={[styles.feedbackText, { color: palette.warn, fontFamily: FONT.sans }]}>
                    {feedback}
                  </Text>
                ) : null}
              </View>
            </>
          ) : null}

          {/* 选中瞬间全屏扩展渐变封面 */}
          {openingPhase === 'expanding' ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                styles.expandLayer,
                { backgroundColor: activeGradient[1] },
                isWeb
                  ? ({
                      backgroundImage: `radial-gradient(90% 80% at 25% 20%, ${activeGradient[0]}, ${activeGradient[1]})`,
                    } as unknown as Record<string, unknown>)
                  : {},
              ]}
            >
              <Text style={[styles.expandName, { fontFamily: FONT.serif }]}>
                {activePkg.title}
              </Text>
            </View>
          ) : null}

          {/* 淡出后进入「等其他平板」呼吸等待 */}
          {openingPhase === 'waiting' ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                styles.waitStage,
                {
                  paddingTop: topPad,
                  paddingBottom: bottomPad,
                  paddingLeft: sideLeft,
                  paddingRight: sideRight,
                },
              ]}
            >
              <View style={styles.orbBox}>
                {[0, 1].map((idx) => {
                  return (
                    <MotionView
                      key={idx}
                      testID={`lobby-wait-orb-${idx}`}
                      style={[
                        styles.orbRing,
                        {
                          borderColor: palette.brass,
                        },
                        waitingOrbMotion(idx),
                      ]}
                    />
                  );
                })}
                <View style={[styles.orbDot, { backgroundColor: palette.brass }]} />
              </View>
              <Text style={[styles.waitTitle, { color: palette.ink, fontFamily: FONT.disp }]}>
                等其他平板
              </Text>
              <Text style={[styles.waitSub, { color: palette.ink2, fontFamily: FONT.sans }]}>
                已选定《{activePkg.title}》
              </Text>
              <View style={styles.peersRow}>
                {devices.slice(0, 3).map((d) => (
                  <GlassSurface key={d.id} borderRadius={999} style={styles.peerPill}>
                    <View style={[styles.dot, { backgroundColor: palette.brass }]} />
                    <Text style={[styles.peerText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                      {d.label.replace(/^[0-9]+号\s*·\s*/, '')}
                    </Text>
                  </GlassSurface>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <DevicesPopover
        visible={devicesOpen}
        onClose={() => setDevicesOpen(false)}
        anchor="right"
        topOffset={topPad + 50}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  tbar: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    zIndex: 8,
  },
  topPill: {
    height: 40,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  topPillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  topPillText: {
    fontSize: 14,
  },
  emptyRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 28,
    paddingTop: 24,
  },
  stackWrap: {
    width: 232,
    height: 208,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineCard: {
    position: 'absolute',
    width: 132,
    height: 184,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  emptyTitle: {
    fontSize: 32,
    letterSpacing: 6.4,
    fontWeight: '400',
  },
  refreshBtn: {
    height: 44,
    paddingHorizontal: SPACE[6],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spinArc: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
  },
  refreshText: {
    fontSize: 15,
  },
  carouselBox: {
    position: 'absolute',
    overflow: 'hidden',
  },
  coverCard: {
    position: 'absolute',
    left: '50%',
    marginLeft: -180,
    width: 360,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spine: {
    position: 'absolute',
    left: 18,
    top: 24,
    bottom: 24,
    width: 1,
    backgroundColor: designAlpha(APP_COLORS.white, 0.16),
  },
  coverTitle: {
    paddingLeft: 36,
    paddingRight: 24,
    textAlign: 'center',
    fontWeight: '200',
    fontSize: 60,
    lineHeight: 72,
    letterSpacing: 8.4,
    color: designAlpha(COLORS.night.ink, 0.92),
  },
  coverNum: {
    position: 'absolute',
    right: 24,
    bottom: 22,
    fontSize: 12,
    letterSpacing: 2.4,
    color: designAlpha(COLORS.night.ink, 0.55),
  },
  dotsRow: {
    flexDirection: 'row',
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dotBtn: {
    height: 8,
    borderRadius: 4,
  },
  infoCol: {
    position: 'absolute',
  },
  infoTitle: {
    fontSize: 48,
    letterSpacing: 8.6,
    fontWeight: '400',
  },
  infoMeta: {
    marginTop: 8,
    fontSize: 14,
    letterSpacing: 1.1,
  },
  infoDesc: {
    marginTop: SPACE[4],
    marginBottom: SPACE[6],
    fontSize: 14,
    lineHeight: 24,
    minHeight: 48,
  },
  charsScroll: {
    flexGrow: 0,
    marginBottom: SPACE[8],
  },
  charsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  charChip: {
    width: 60,
    height: 72,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  charOrd: {
    fontSize: 22,
    fontWeight: '300',
    lineHeight: 24,
  },
  charName: {
    fontSize: 11,
  },
  selBtn: {
    width: '100%',
    height: 56,
    borderRadius: 999,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[2],
    position: 'relative',
  },
  holdOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: designAlpha(APP_COLORS.white, 0.32),
  },
  ringTrack: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2.2,
  },
  selBtnText: {
    fontSize: 16,
    fontWeight: '600',
  },
  waitAdminWrap: {
    height: 52,
    justifyContent: 'center',
  },
  waitAdminText: {
    fontSize: 14,
  },
  feedbackText: {
    marginTop: SPACE[2],
    fontSize: 12,
  },
  expandLayer: {
    zIndex: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandName: {
    fontSize: 84,
    fontWeight: '200',
    letterSpacing: 18,
    color: designAlpha(COLORS.night.ink, 0.94),
  },
  waitStage: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[4],
    zIndex: 10,
  },
  orbBox: {
    width: 72,
    height: 72,
    position: 'relative',
    marginBottom: SPACE[2],
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbRing: {
    position: 'absolute',
    inset: 0,
    borderRadius: 36,
    borderWidth: 1,
  },
  orbDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  waitTitle: {
    fontSize: 38,
    letterSpacing: 9,
    fontWeight: '400',
  },
  waitSub: {
    fontSize: 14,
    letterSpacing: 1.7,
  },
  peersRow: {
    flexDirection: 'row',
    gap: SPACE[2],
    marginTop: 8,
  },
  peerPill: {
    height: 36,
    paddingHorizontal: SPACE[4],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  peerText: {
    fontSize: 13,
  },
});
