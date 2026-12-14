import { ActionPressable } from '../components/ActionPressable';
import React, { useContext, useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';
import { GlassSurface } from '../components/GlassSurface';
import { DesignSweepLayer } from '../components/DesignOverlayLayers';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { designAnimation, designRuleFor, designTransition } from '../theme/designAnimation';
import { designSweepAnimation } from '../theme/designEquivalents';
import { MotionView } from '../theme/cssMotion';
import { useAppReducedMotion } from '../theme/motion';
import { FONT } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { SPACE, TYPE_SCALE, LEADING, COLORS, alpha as designAlpha } from '../theme/design';
import { easingSpec, timing } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';
import { APP_MOTION } from '../theme/appMotion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

interface WaitingPeer {
  id: string;
  badge: string;
  label: string;
  isMe: boolean;
}

const PREP_CATEGORIES = ['角色本', '线索卡', '手册', '真相'] as const;
const RING_R = 9;
const RING_CIRC = 2 * Math.PI * RING_R; // ~56.55
const DEFAULT_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function WaitingScreen() {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const insets = useContext(SafeAreaInsetsContext) ?? DEFAULT_INSETS;
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < winH;

  const preparing = app.stage === 'preparing';
  const [confirmSwap, setConfirmSwap] = useState(false);

  // sH 主持人开本揭晓态：由真实快照（storyState 变为 Ready）驱动
  const [storyOpened, setStoryOpened] = useState(false);
  const [prepReady, setPrepReady] = useState(() => app.showDemoMode && app.readerCache.complete);

  const storyReady = app.catalog.storyState === 'Ready' && Boolean(app.catalog.storyTitle);
  useEffect(() => {
    setStoryOpened(storyReady);
  }, [storyReady]);

  const isOpened = storyOpened;
  const isPrepReady = prepReady;

  // 左上角指示灯呼吸：设计稿 `#sH .conn i` 的 `b1tab_bre`（2.4s，50% 放大到 1.15）
  const dotMotion = designAnimation('b1tab_bre', '#sH .conn i', { reducedMotion });

  // 三圈波纹 + 中心光核：设计稿 `#sH .orb i` 的 `b1tab_wave2`（4s，延迟 0 / 1.33s / 2.66s）
  // 与 `#sH .orb b` 的 `b1tab_bre`（3.2s），全部来自同一份 @keyframes 原文。
  const ringMotion = [
    designAnimation('b1tab_wave2', '#sH .orb i', { reducedMotion }),
    designAnimation('b1tab_wave2', '#sH .orb i:nth-child(2)', { reducedMotion }),
    designAnimation('b1tab_wave2', '#sH .orb i:nth-child(3)', { reducedMotion }),
  ];
  const orbCoreMotion = designAnimation('b1tab_bre', '#sH .orb b', { reducedMotion });

  // 开本：设计稿 `#sH.open .orb` 的 `transition:transform 1.2s cubic-bezier(.6,0,.2,1),opacity 1.2s`
  const orbExitMotion = designTransition(['transform', 'opacity'], {
    duration: [1200, 1200],
    timingFunction: [[0.6, 0, 0.2, 1], 'linear'],
    reducedMotion,
  });
  // `#sH.open .msg, #sH.open .others { opacity:0; transform:translateY(-14px) }`（transition .5s）
  const msgExitMotion = designTransition(['transform', 'opacity'], {
    duration: [500, 500],
    timingFunction: ['ease', 'ease'],
    reducedMotion,
  });

  const orbExitStyle = isOpened
    ? { opacity: 0, transform: [{ scale: 9 }], ...orbExitMotion }
    : { opacity: 1, transform: [{ scale: 1 }], ...orbExitMotion };
  const msgExitStyle = isOpened
    ? { opacity: 0, transform: [{ translateY: -14 }], ...msgExitMotion }
    : { opacity: 1, transform: [{ translateY: 0 }], ...msgExitMotion };

  const revealTiming = timing('common.settle1200');
  const revealDelay = APP_MOTION.ringEnter.duration;
  const bookRevealMotion = isOpened
    ? designTransition(['transform', 'opacity'], {
        duration: [revealTiming.duration, revealTiming.duration],
        timingFunction: [easingSpec('common.settle1200'), easingSpec('common.settle1200')],
        delay: [revealDelay, revealDelay],
        reducedMotion,
      })
    : null;
  const bookBlurStyle =
    Platform.OS === 'web' && !reducedMotion
      ? ({
          filter: isOpened ? 'blur(0px)' : 'blur(10px)',
        } as unknown as Record<string, unknown>)
      : null;
  const bookBlurMotion = Platform.OS === 'web' && isOpened
    ? designTransition(['filter'], {
        duration: [revealTiming.duration],
        timingFunction: [easingSpec('common.settle1200')],
        delay: [revealDelay],
        reducedMotion,
      })
    : null;

  // 这里只有设备摘要，无操作。大桌优先留出本机位置，不把缺失的设备猜成 iPad。
  const deviceList = app.catalog.devices ?? [];
  const visibleDevices = deviceList.slice(0, 6);
  const ownDevice = deviceList.find((d) => d.isSelf);
  if (ownDevice && !visibleDevices.includes(ownDevice)) visibleDevices[5] = ownDevice;
  const peers: WaitingPeer[] = visibleDevices.map((d) => ({
    id: d.id,
    badge: d.isSelf ? '你' : d.label.replace(/^[0-9]+号\s*·\s*/, '').slice(0, 1) || '客',
    label: d.label.replace(/^[0-9]+号\s*·\s*/, '') + (d.online === false ? ' · 离线' : ''),
    isMe: d.isSelf,
  }));

  // 已连上的同伴胶囊：按设计稿 500 + i*700ms 依次弹入（500ms cubic-bezier(.25,1.5,.4,1)）
  const [visiblePeerCount, setVisiblePeerCount] = useState<number>(() =>
    reducedMotion ? peers.length : 0);
  useEffect(() => {
    if (reducedMotion) {
      setVisiblePeerCount(peers.length);
      return undefined;
    }
    setVisiblePeerCount(0);
    const timers = peers.map((_, index) =>
      setTimeout(() => {
        setVisiblePeerCount(index + 1);
        if (index > 0) playSfx('tap');
      }, 500 + index * 700));
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peers.length, reducedMotion]);

  const shownPeers = peers.slice(0, visiblePeerCount);

  // t1s3 分类环进度（0..4 完成阶段）
  const [prepStage, setPrepStage] = useState<number>(isPrepReady ? 4 : 0);
  useEffect(() => {
    if (!preparing) return;
    if (reducedMotion || isPrepReady) {
      setPrepStage(4);
      setPrepReady(true);
      return;
    }
    const timers: ReturnType<typeof setTimeout>[] = [];
    const delays = [450, 1250, 2050, 2850];
    delays.forEach((ms, i) => {
      timers.push(
        setTimeout(() => {
          setPrepStage((prev) => Math.max(prev, i + 0.5));
        }, ms),
      );
      timers.push(
        setTimeout(() => {
          setPrepStage(i + 1);
          playSfx('tap');
        }, ms + 820),
      );
    });
    timers.push(
      setTimeout(() => {
        setPrepReady(true);
        playSfx('done');
      }, 4100),
    );
    return () => timers.forEach(clearTimeout);
  }, [isPrepReady, preparing, reducedMotion]);

  const sidePad = isPortrait ? 24 : 36;
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 24 : 36;
  const sideLeft = Math.max(sidePad, insets.left + 16);
  const sideRight = Math.max(sidePad, insets.right + 16);
  const bottomPad = insets.bottom > 0 ? insets.bottom + 12 : 0;

  if (preparing) {
    const heroTop = topPad + SPACE[8] * 2;
    const sweepRule = designRuleFor('t1Sweep');
    const titleSweep = sweepRule
      ? designSweepAnimation(1.1, -0.1, {
          duration: sweepRule.duration,
          easing: sweepRule.easing,
          delay: sweepRule.delay,
          iterations: sweepRule.iterations,
          direction: sweepRule.direction,
          fillMode: sweepRule.fillMode,
          reducedMotion,
        })
      : null;

    return (
      <View testID="waiting-root" style={styles.root}>
        <View testID="waiting-t1bar" style={[styles.t1Bar, { left: sideLeft, right: sideRight, top: topPad, gap: SPACE[2] }]}>
          <GlassSurface borderRadius={999} style={styles.connPill}>
            <View style={styles.connInner}>
              <MotionView style={[styles.connDot, { backgroundColor: app.online ? palette.brass : palette.warn }, dotMotion]} />
              <Text style={[styles.connText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                {!app.online ? '正在重连主持电脑' : app.serverAddress ? '已连上 ' + app.serverAddress.replace(/:\d+$/, '') : '已连主持电脑'}
              </Text>
            </View>
          </GlassSurface>
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="换电脑"
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            onPress={() => { playSfx('tap'); void app.disconnect(); }}
          >
            <GlassSurface borderRadius={999} style={styles.connPill}>
              <View style={styles.connInner}>
                <Text style={[styles.connText, { color: palette.ink2, fontFamily: FONT.sans }]}>换电脑</Text>
              </View>
            </GlassSurface>
          </ActionPressable>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.centerContent}
          style={[
            styles.prepHero,
            {
              top: heroTop,
              left: Math.max(24, insets.left + 16),
              right: Math.max(24, insets.right + 16),
              bottom: bottomPad,
            },
          ]}
        >
          <Text style={[styles.kicker, { color: palette.brass, fontFamily: FONT.sans }]}>
            {isPrepReady ? '材料已齐' : '正在整理材料'}
          </Text>
          <View style={styles.btitleSweepWrap}>
            <Text style={[styles.btitle, { color: palette.ink, fontFamily: FONT.serif }]}>
              {app.catalog.storyTitle}
            </Text>
            <DesignSweepLayer
              animation={titleSweep}
              colors={[
                'transparent',
                designAlpha(palette.brass, 0.18),
                designAlpha(palette.brass, 0.58),
                designAlpha(palette.brass, 0.18),
                'transparent',
              ]}
              width="100%"
              skew="-12deg"
              style={[styles.btitleSweep, Platform.OS === 'web' && isPrepReady ? { opacity: 0 } : null]}
            />
          </View>

          <View style={styles.catsRow}>
            {PREP_CATEGORIES.map((cat, idx) => {
              const catDone = prepStage >= idx + 1;
              const catActive = !catDone && prepStage >= idx + 0.5;
              return (
                <CategoryRingPill
                  key={cat}
                  label={cat}
                  active={catActive}
                  done={catDone}
                  reducedMotion={reducedMotion}
                />
              );
            })}
          </View>

          {isPrepReady ? (
            <ActionPressable
              accessibilityRole="button"
              accessibilityLabel="去选角色"
              onPress={() => {
                playSfx('tap');
                app.enterRolePick();
              }}
              style={[
                styles.heroCta,
                {
                  backgroundColor: palette.brass,
                  marginTop: 44,
                  paddingHorizontal: 36,
                },
                Platform.OS === 'web'
                  ? ({
                      boxShadow: `0 6px 20px -6px ${palette.isDark ? designAlpha(COLORS.night.brass, 0.75) : designAlpha(COLORS.night.accent, 0.65)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                    } as unknown as Record<string, unknown>)
                  : {},
              ]}
            >
              <Text style={[styles.heroCtaText, { color: palette.on, fontFamily: FONT.sans }]}>
                去选角色
              </Text>
            </ActionPressable>
          ) : null}
        </ScrollView>
      </View>
    );
  }

  return (
    <View testID="waiting-root" style={styles.root}>
      {/* 左上连接小胶囊 */}
      <View testID="waiting-conn-wrap" style={[styles.connWrap, { left: sideLeft, top: topPad }]}>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel={app.online ? '已连主持电脑，点击切换换电脑选项' : `正在重连 ${app.serverAddress}`}
          accessibilityState={{ expanded: confirmSwap }}
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            setConfirmSwap((v) => !v);
          }}
        >
          <GlassSurface borderRadius={999} style={styles.connPill}>
            <View style={styles.connInner}>
              <MotionView
                style={[
                  styles.connDot,
                  { backgroundColor: app.online ? palette.brass : palette.warn },
                  dotMotion,
                ]}
              />
              <Text style={[styles.connText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                {app.online ? '已连主持电脑' : app.serverAddress ? '正在重连 ' + app.serverAddress : '正在重连主持电脑'}
              </Text>
            </View>
          </GlassSurface>
        </ActionPressable>
        {confirmSwap ? (
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel="换电脑"
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            onPress={() => {
              playSfx('tap');
              void app.disconnect();
            }}
          >
            <GlassSurface borderRadius={999} style={[styles.connPill, { marginLeft: 8 }]}>
              <View style={styles.connInner}>
                <Text style={[styles.connText, { color: palette.ink, fontFamily: FONT.sans }]}>换电脑</Text>
              </View>
            </GlassSurface>
          </ActionPressable>
        ) : null}
      </View>

      {/* 等待态：三圈波纹 + 中心呼吸金光核 */}
      <MotionView
        pointerEvents="none"
        style={[styles.orbWrap, orbExitStyle]}
      >
        <View style={[styles.lamp, { backgroundColor: designAlpha(palette.brass,.04) }]} />
        <View style={[styles.lampInner, { backgroundColor: designAlpha(palette.brass,.09) }]} />
        <MotionView
          style={[
            styles.orbRing,
            {
              borderColor: designAlpha(palette.brass, .18),
            },
            ringMotion[0],
          ]}
        />
        <MotionView
          style={[
            styles.orbRing,
            {
              borderColor: designAlpha(palette.brass, .14),
            },
            ringMotion[1],
          ]}
        />
        <MotionView
          style={[
            styles.orbRing,
            {
              borderColor: designAlpha(palette.brass, .10),
            },
            ringMotion[2],
          ]}
        />
        <MotionView
          style={[
            styles.orbCoreWrap,
            orbCoreMotion,
            Platform.OS === 'web'
              ? ({
                  boxShadow: `0 0 50px ${palette.isDark ? designAlpha(COLORS.night.brass, 0.70) : designAlpha(COLORS.night.accent, 0.55)}`,
                } as unknown as Record<string, unknown>)
              : {
                  shadowColor: palette.brass,
                  shadowOpacity: 0.7,
                  shadowRadius: 25,
                  shadowOffset: { width: 0, height: 0 },
                },
          ]}
        >
          <LinearGradient
            colors={[APP_COLORS.tintFFF5DF, palette.brass, palette.isDark ? designAlpha(COLORS.night.brass, 0.35) : designAlpha(COLORS.night.accent, 0.35)]}
            locations={[0, 0.45, 1]}
            start={{ x: 0.35, y: 0.3 }}
            end={{ x: 0.85, y: 0.9 }}
            style={styles.orbCoreGrad}
          />
        </MotionView>
      </MotionView>

      {/* 等待标题 */}
      <MotionView pointerEvents="none" style={[styles.msgWrap, { left: insets.left, right: insets.right }, msgExitStyle]}>
        <Text style={[styles.msgTitle, { color: palette.ink, fontFamily: FONT.serif }]}>
          {app.online ? '等主持人打开剧本' : '正在连接主持电脑'}
        </Text>
      </MotionView>

      {/* 下方已连上同伴气泡 */}
      <MotionView
        pointerEvents="none"
        style={[
          styles.peersWrap,
          {
            left: Math.max(24, insets.left + 16),
            right: Math.max(24, insets.right + 16),
            paddingBottom: bottomPad,
          },
          msgExitStyle,
        ]}
      >
        {shownPeers.map((peer) => (
          <PeerPill key={peer.id} peer={peer} reducedMotion={reducedMotion} />
        ))}
        {deviceList.length > peers.length && shownPeers.length === peers.length && (
          <Text style={{ color: palette.ink2, fontFamily: FONT.sans, fontSize: TYPE_SCALE.body, alignSelf: 'center' }}>
            另有 {deviceList.length - peers.length} 台
          </Text>
        )}
      </MotionView>

      {/* 主持人开本揭晓态（sH.open） */}
      <MotionView
        testID="waiting-book-reveal"
        pointerEvents={isOpened ? 'auto' : 'none'}
        style={[
          styles.bookReveal,
          {
            left: insets.left,
            right: insets.right,
            top: topPad + SPACE[8] * 2,
            bottom: bottomPad,
            opacity: isOpened ? 1 : 0,
            transform: [{ scale: isOpened ? 1 : 0.94 }],
          },
          bookRevealMotion,
        ]}
      >
        {isOpened ? (
          <ScrollView contentContainerStyle={styles.centerContent} showsVerticalScrollIndicator={false}>
          <MotionView style={[styles.bookRevealInner, bookBlurStyle, bookBlurMotion]}>
            <Text style={[styles.bookKicker, { color: palette.brass, fontFamily: FONT.sans }]}>
              主持人打开了
            </Text>
            <Text style={[styles.bookTitle, { color: palette.ink, fontFamily: FONT.serif }]}>
              {app.catalog.storyTitle}
            </Text>
            {app.catalog.roles.length > 0 ? (
              <Text style={[styles.bookMeta, { color: palette.ink3, fontFamily: FONT.sans }]}>
                {app.catalog.roles.length} 人
              </Text>
            ) : null}
            <ActionPressable
              testID="waiting-go-pick-role"
              accessibilityRole="button"
              accessibilityLabel="去选角色"
              onPress={() => {
                playSfx('tap');
                setStoryOpened(false);
                app.enterRolePick();
              }}
              style={({ pressed }) => [
                styles.heroCta,
                {
                  backgroundColor: palette.brass,
                  transform: [{ scale: pressed ? 0.95 : 1 }],
                },
                Platform.OS === 'web'
                  ? ({
                      boxShadow: `0 6px 20px -6px ${palette.isDark ? designAlpha(COLORS.night.brass, 0.75) : designAlpha(COLORS.night.accent, 0.65)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                    } as unknown as Record<string, unknown>)
                  : {
                      shadowColor: palette.brass,
                      shadowOpacity: 0.65,
                      shadowRadius: 16,
                      shadowOffset: { width: 0, height: 6 },
                    },
              ]}
            >
              <Text style={[styles.heroCtaText, { color: palette.on, fontFamily: FONT.sans }]}>
                去选角色
              </Text>
            </ActionPressable>
          </MotionView>
          </ScrollView>
        ) : null}
      </MotionView>
    </View>
  );
}

function PeerPill({ peer, reducedMotion }: { peer: WaitingPeer; reducedMotion: boolean }) {
  const palette = useTheme();
  const enter = useSharedValue(reducedMotion ? 1 : 0);

  useEffect(() => {
    if (reducedMotion) {
      enter.value = 1;
      return;
    }
    enter.value = withTiming(1, timing('common.landSoft'));
  }, [enter, reducedMotion]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [
      { translateY: (1 - enter.value) * 10 },
      { scale: 0.9 + 0.1 * enter.value },
    ],
  }));

  return (
    <Animated.View style={animStyle}>
      <GlassSurface borderRadius={999} style={styles.peerPill}>
        <View style={styles.peerInner}>
          <View
            style={[
              styles.peerAvatar,
              {
                backgroundColor: peer.isMe
                  ? palette.brass
                  : palette.isDark
                    ? designAlpha(COLORS.night.ink, 0.12)
                    : designAlpha(COLORS.night.text, 0.12),
              },
            ]}
          >
            <Text
              style={[
                styles.peerAvatarText,
                {
                  color: peer.isMe ? palette.on : palette.ink,
                  fontFamily: FONT.sans,
                },
              ]}
            >
              {peer.badge}
            </Text>
          </View>
          <Text numberOfLines={1} accessibilityLabel={peer.label} style={[styles.peerName, { color: palette.ink2, fontFamily: FONT.sans }]}>
            {peer.label}
          </Text>
        </View>
      </GlassSurface>
    </Animated.View>
  );
}

function CategoryRingPill({
  label,
  active,
  done,
  reducedMotion,
}: {
  label: string;
  active: boolean;
  done: boolean;
  reducedMotion: boolean;
}) {
  const palette = useTheme();
  const ringProg = useSharedValue(done ? 1 : 0);
  const dotScale = useSharedValue(done ? 1 : 0.4);

  useEffect(() => {
    const target = done ? 1 : active ? 0.68 : 0;
    if (reducedMotion) {
      ringProg.value = target;
      dotScale.value = done ? 1 : 0.4;
      return;
    }
    ringProg.value = withTiming(target, timing('common.settle850'));
    dotScale.value = withTiming(done ? 1 : 0.4, timing('common.spring400'));
  }, [active, done, dotScale, reducedMotion, ringProg]);

  const circleProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRC * (1 - ringProg.value),
  }));

  const dotStyle = useAnimatedStyle(() => ({
    opacity: done ? 1 : 0,
    transform: [{ scale: dotScale.value }],
  }));

  return (
    <GlassSurface
      borderRadius={999}
      style={[
        styles.catPill,
        done
          ? {
              borderColor: palette.isDark ? designAlpha(COLORS.night.brass, 0.55) : designAlpha(COLORS.night.accent, 0.55),
            }
          : active
            ? {
                borderColor: palette.isDark ? designAlpha(COLORS.night.brass, 0.35) : designAlpha(COLORS.night.accent, 0.35),
              }
            : null,
      ]}
    >
      <View style={styles.catInner}>
        <View style={styles.catRingBox}>
          <Svg width={24} height={24} viewBox="0 0 24 24" style={{ transform: [{ rotate: '-90deg' }] }}>
            <Circle
              cx={12}
              cy={12}
              r={RING_R}
              stroke={palette.inkFaint}
              strokeWidth={2}
              fill="none"
            />
            <AnimatedCircle
              cx={12}
              cy={12}
              r={RING_R}
              stroke={palette.brass}
              strokeWidth={2}
              strokeDasharray={`${RING_CIRC}`}
              strokeLinecap="round"
              fill="none"
              animatedProps={circleProps}
            />
          </Svg>
          <Animated.View
            style={[
              styles.catCenterDot,
              { backgroundColor: palette.brass },
              dotStyle,
            ]}
          />
        </View>
        <Text
          style={[
            styles.catLabel,
            {
              color: done || active ? palette.ink : palette.ink2,
              fontFamily: FONT.sans,
            },
          ]}
        >
          {label}
        </Text>
      </View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  t1Bar: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  connWrap: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    zIndex: 10,
  },
  connPill: {
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  connInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  connDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  connText: {
    fontSize: TYPE_SCALE.body,
  },
  orbWrap: {
    position: 'absolute',
    left: '50%',
    top: '36%',
    width: 152,
    height: 152,
    marginLeft: -76,
    marginTop: -76,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lamp: { position: 'absolute', width: 276, height: 276, borderRadius: 138 },
  lampInner: { position: 'absolute', width: 136, height: 136, borderRadius: 68 },
  orbRing: {
    position: 'absolute',
    width: 152,
    height: 152,
    borderRadius: 76,
    borderWidth: 1,
  },
  orbCoreWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    overflow: 'hidden',
  },
  orbCoreGrad: {
    flex: 1,
    borderRadius: 24,
  },
  msgWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '52%',
    alignItems: 'center',
  },
  msgTitle: {
    fontSize: TYPE_SCALE.title,
    letterSpacing: 1,
    textAlign: 'center',
    fontWeight: '600',
  },
  peersWrap: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '65%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 12,
  },
  peerPill: {
    height: 36,
    justifyContent: 'center',
    paddingLeft: SPACE[2],
    paddingRight: SPACE[4],
  },
  peerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  peerAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peerAvatarText: {
    fontSize: 11,
    fontWeight: '600',
  },
  peerName: {
    fontSize: TYPE_SCALE.body,
    maxWidth: 132,
  },
  bookReveal: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'stretch',
  },
  centerContent: {
    flexGrow: 1,
    paddingHorizontal: SPACE[6],
    paddingVertical: SPACE[6],
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookRevealInner: {
    alignItems: 'center',
  },
  bookKicker: {
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    letterSpacing: SPACE[1],
  },
  bookTitle: {
    fontSize: TYPE_SCALE.display + SPACE[3],
    lineHeight: 68,
    letterSpacing: 1,
    marginTop: SPACE[4],
    marginBottom: SPACE[5],
    fontWeight: '600',
    textAlign: 'center',
  },
  bookMeta: {
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
    marginBottom: SPACE[8],
  },
  heroCta: {
    height: 52,
    borderRadius: 999,
    paddingHorizontal: SPACE[8],
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCtaText: {
    fontSize: 16,
    fontWeight: '600',
  },
  prepHero: {
    position: 'absolute',
    left: 24,
    right: 24,
    minHeight: 0,
  },
  kicker: {
    fontSize: 12,
    letterSpacing: 5.4,
    marginBottom: SPACE[4],
  },
  btitle: {
    fontSize: TYPE_SCALE.display,
    letterSpacing: 1,
    lineHeight: 56,
    fontWeight: '600',
    textAlign: 'center',
  },
  btitleSweepWrap: {
    position: 'relative',
    width: '100%',
    overflow: 'hidden',
    alignItems: 'center',
  },
  btitleSweep: {
    opacity: 0.24,
  },
  catsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACE[4],
    marginTop: 40,
  },
  catPill: {
    height: 48,
    justifyContent: 'center',
    paddingLeft: SPACE[4],
    paddingRight: 20,
  },
  catInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
  },
  catRingBox: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  catCenterDot: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  catLabel: {
    fontSize: 15,
  },
});
