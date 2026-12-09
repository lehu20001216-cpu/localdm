import { LinearGradient } from 'expo-linear-gradient';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ViewStyle } from 'react-native';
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
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { GlassSurface } from '../components/GlassSurface';
import { NightFilterImage } from '../components/NightFilterImage';
import { useAppState } from '../data/AppStateContext';
import {
  bookLayers,
  bookPair,
  type BookStageMetrics,
  computeBookStage,
  darkenHex,
  limitBookPage,
} from '../data/bookLayout';
import { resolveImageSource } from '../data/fakeAssets';
import { pageImageSource, prefetchAdjacentPages } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { FONT, type Palette } from '../theme/tokens';
import { AppState } from '../data/appState';
import { playSfx } from '../utils/sfx';
import { alpha as designAlpha } from '../theme/design';
import { DESIGN_TRANSITION_EXTRA, EASE } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation, designRuleFor, designTransition } from '../theme/designAnimation';
import { designDropShadowGlowAnimation } from '../theme/designEquivalents';
import { MotionView } from '../theme/cssMotion';
import { useAppReducedMotion } from '../theme/motion';

const FLIP_EASING = EASE.slide;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const t = Math.max(0, Math.min(1, weightB));
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const bl = Math.round(b1 + (b2 - b1) * t);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

export interface BookFaceProps {
  pageNum: number | null;
  pageKind: 'role' | 'handbook' | 'truth';
  opened: number;
  isRole: boolean;
  focused: boolean;
  side: 'left' | 'right';
  scale: number;
  app: AppState;
  palette: Palette;
  spineProgress?: SharedValue<number>;
}

/**
 * 书本单页内容层（对照 reader-book-anim.html）：
 * 已拆封直接渲染真实页图；未拆封保留真实页图并叠加高斯模糊与 0.68 压暗蒙版；
 * 当前聚焦页外侧画出 brassHi 3px（外扩 3px）边框。
 */
export function BookPageFace({
  pageNum,
  pageKind,
  opened,
  isRole,
  side,
  scale,
  app,
  palette,
  spineProgress,
}: BookFaceProps) {
  const radius = Math.max(2, Math.round(5 * scale));
  const cornerStyle =
    side === 'left'
      ? { borderTopLeftRadius: radius, borderBottomLeftRadius: radius }
      : { borderTopRightRadius: radius, borderBottomRightRadius: radius };

  const src = pageNum !== null ? resolveImageSource(pageImageSource(app, pageKind, pageNum)) : null;
  const sealed = pageNum !== null && isRole && pageNum > opened;
  const paperBg = pageKind === 'truth' ? mixHex(palette.paper, palette.ink, 0.04) : palette.paper;
  const cnumColor = mixHex(palette.paperInk, palette.paper, 0.52);
  const spineStyle = useAnimatedStyle(() => ({
    opacity: spineProgress
      ? interpolate(spineProgress.value, [0, 0.84, 1], [0, 0, 1], Extrapolation.CLAMP)
      : 1,
  }));

  return (
    <View style={StyleSheet.absoluteFill}>
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.faceClip,
          cornerStyle,
          { backgroundColor: paperBg },
        ]}
      >
        {pageNum !== null && src ? (
          <NightFilterImage
            source={src}
            nightMode={app.night}
            contentFit="cover"
            blurRadius={sealed ? (Platform.OS === 'ios' ? 12 : 7) : 0}
            style={StyleSheet.absoluteFill}
          />
        ) : null}

        {/* 靠中缝一侧的弯曲阴影（84%~100% 显现） */}
        <Animated.View style={[StyleSheet.absoluteFill, spineStyle]} pointerEvents="none">
          <LinearGradient
            pointerEvents="none"
            start={side === 'left' ? { x: 1, y: 0.5 } : { x: 0, y: 0.5 }}
            end={side === 'left' ? { x: 0, y: 0.5 } : { x: 1, y: 0.5 }}
            colors={[designAlpha(APP_COLORS.black, 0.18), designAlpha(APP_COLORS.black, 0)]}
            style={[
              styles.innerSpineShadow,
              side === 'left' ? { right: 0 } : { left: 0 },
              { width: 40 * scale },
            ]}
          />
        </Animated.View>

        {sealed ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.sealedScrim,
              {
                backgroundColor: `${palette.deep}8F`,
              },
              Platform.OS === 'web'
                ? ({
                    backdropFilter: 'blur(7px)',
                    WebkitBackdropFilter: 'blur(7px)',
                  } as unknown as Record<string, unknown>)
                : {},
            ]}
          >
            <Text
              style={[
                styles.sealedBigNum,
                {
                  fontFamily: FONT.serif,
                  fontSize: Math.max(40, Math.round(68 * scale)),
                  color: `${palette.ink}73`,
                },
                FONT.tabularNums,
              ]}
            >
              {pageNum}
            </Text>
          </View>
        ) : null}

        {pageNum !== null ? (
          <View
            pointerEvents="none"
            style={[
              styles.pnoBadge,
              side === 'left' ? { left: 24 * scale } : { right: 24 * scale },
              { bottom: 18 * scale },
            ]}
          >
            <Text
              style={[
                styles.pnoText,
                {
                  color: sealed ? `${palette.ink}55` : cnumColor,
                  fontSize: Math.max(10, 11 * scale),
                },
              ]}
            >
              {pageNum}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * 左右余页整张页叠（#lst / #rst）与中缝阴影（#spine）。
 */
export function BookStacksAndSpine({
  metrics,
  pair,
  pageCount,
  opened,
  isRole,
  palette,
  spineProgress,
}: {
  metrics: BookStageMetrics;
  pair: { left: number | null; right: number | null };
  pageCount: number;
  opened: number;
  isRole: boolean;
  palette?: Palette;
  spineProgress?: SharedValue<number>;
}) {
  const ctxPalette = useTheme();
  const activePalette = palette ?? ctxPalette;
  const layers = bookLayers(pair.left ?? pair.right ?? 1, pageCount);
  const leftCount = Math.min(5, layers.left);
  const rightCount = Math.min(6, layers.right);
  const s = metrics.scale;
  const r = Math.max(2, Math.round(5 * s));
  const sealBase = mixHex(activePalette.deep, activePalette.warn, 0.3);
  const spineLineStyle = useAnimatedStyle(() => ({
    opacity: spineProgress
      ? interpolate(spineProgress.value, [0, 0.84, 1], [0, 0, 1], Extrapolation.CLAMP)
      : 1,
  }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* 左侧余页堆（已翻页厚度，每张偏移 2px） */}
      {Array.from({ length: leftCount }, (_, idx) => {
        const k = idx + 1;
        return (
          <View
            key={`l-${k}`}
            style={[
              styles.stackSheet,
              {
                left: metrics.leftX - 2 * s * k,
                top: metrics.top + 2 * s * k,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
                borderTopLeftRadius: r,
                borderBottomLeftRadius: r,
                backgroundColor: mixHex(activePalette.paper, APP_COLORS.black, Math.min(0.45, 0.06 + (k - 1) * 0.05)),
                zIndex: 20 - k,
              },
            ]}
          />
        );
      })}

      {/* 右侧余页堆（区分已拆封纸色与未拆封棕红暗色） */}
      {Array.from({ length: rightCount }, (_, idx) => {
        const k = idx + 1;
        const afterRight = (pair.right ?? pageCount) + k;
        const unsealed = isRole && afterRight > opened;
        const bg = unsealed
          ? mixHex(sealBase, APP_COLORS.black, Math.min(0.45, (k - 1) * 0.05))
          : mixHex(activePalette.paper, APP_COLORS.black, Math.min(0.45, 0.06 + (k - 1) * 0.05));
        return (
          <View
            key={`r-${k}`}
            style={[
              styles.stackSheet,
              {
                left: metrics.rightX + 2 * s * k,
                top: metrics.top + 2 * s * k,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
                borderTopRightRadius: r,
                borderBottomRightRadius: r,
                backgroundColor: bg,
                zIndex: 20 - k,
              },
            ]}
          />
        );
      })}

      {/* 中缝垂直细线 */}
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: 'absolute',
            left: metrics.rightX - 0.5,
            top: metrics.top,
            width: 1,
            height: metrics.pageHeight,
            backgroundColor: designAlpha(APP_COLORS.black, 0.28),
            zIndex: 42,
          },
          spineLineStyle,
        ]}
      />
    </View>
  );
}

/**
 * 书本底部页点条静态视觉层（Transition 与 BookView 共用）。
 * 当前对开跨页合并为一枚 brass 胶囊，下一张待拆封页显示呼吸金色光弧。
 */
export function BookDotBarVisual({
  metrics,
  page,
  pageCount,
  opened,
  isRole,
  palette,
  shakeX,
}: {
  metrics: BookStageMetrics;
  page: number;
  pageCount: number;
  opened: number;
  isRole: boolean;
  palette: Palette;
  shakeX?: SharedValue<number>;
}) {
  const s = metrics.scale;
  const reducedMotion = useAppReducedMotion();
  const capsuleTransition = designTransition(['left', 'width'], {
    ...DESIGN_TRANSITION_EXTRA.t3xs1DotCap,
    reducedMotion,
  });
  const arcRule = designRuleFor('t3xArcBreath');
  const arcMotion = designAnimation(
    't3xArcBreath',
    '#t3xs1 .dot-item.next .ring-arc',
    { reducedMotion },
  );
  const glowMotion = arcRule
    ? designDropShadowGlowAnimation(0.9, {
        duration: arcRule.duration,
        easing: arcRule.easing,
        delay: arcRule.delay,
        iterations: arcRule.iterations,
        direction: arcRule.direction,
        fillMode: arcRule.fillMode,
        reducedMotion,
      })
    : null;

  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX ? shakeX.value : 0 }],
  }));
  const pair = bookPair(page, pageCount);
  const capL = pair.left ?? pair.right ?? page;
  const capR = pair.right ?? pair.left ?? page;
  const x1 = metrics.dotCenterX(capL, pageCount);
  const x2 = metrics.dotCenterX(capR, pageCount);
  const cy = metrics.barHeight / 2;
  const capH = 20 * s;

  return (
    <GlassSurface
      borderRadius={Math.round(metrics.barHeight / 2)}
      style={{
        width: metrics.barWidth,
        height: metrics.barHeight,
        justifyContent: 'center',
      }}
    >
      <View style={StyleSheet.absoluteFill}>
        {/* 当前对开两页合并成一枚 brass 胶囊 */}
        <MotionView
          testID="book-dot-cap"
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              left: x1 - 11 * s,
              top: cy - capH / 2,
              width: Math.max(22 * s, x2 - x1 + 22 * s),
              height: capH,
              borderRadius: capH / 2,
              backgroundColor: palette.brass,
              zIndex: 1,
            },
            Platform.OS === 'web'
              ? ({
                  boxShadow: `0 0 0 5px ${palette.brass}38, 0 4px 12px -2px ${palette.brass}8C`,
                } as unknown as Record<string, unknown>)
              : {
                  shadowColor: palette.brass,
                  shadowOpacity: 0.45,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 2 },
                },
            capsuleTransition,
          ]}
        />

        {Array.from({ length: pageCount }, (_, i) => {
          const n = i + 1;
          const cx = metrics.dotCenterX(n, pageCount);
          const inCap = n === capL || n === capR;
          const next = isRole && n === opened + 1;
          const locked = isRole && n > opened + 1;

          if (inCap) {
            return null;
          }

          if (next) {
            const size = 14 * s;
            return (
              <Animated.View
                key={n}
                pointerEvents="none"
                style={[
                  {
                    position: 'absolute',
                    left: cx - size / 2,
                    top: cy - size / 2,
                    width: size,
                    height: size,
                    zIndex: 2,
                  },
                  shakeStyle,
                ]}
              >
                <MotionView
                  testID="book-next-arc"
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { opacity: 0.4 }, arcMotion]}
                >
                  <Svg width={size} height={size} viewBox="0 0 16 16">
                    <Circle
                      cx={8}
                      cy={8}
                      r={5.5}
                      stroke={palette.ink}
                      strokeOpacity={0.42}
                      strokeWidth={1.4}
                      fill="none"
                    />
                    <Path
                      d="M 8 2.5 A 5.5 5.5 0 0 1 13.2 6.3"
                      stroke={palette.brass}
                      strokeWidth={2.1}
                      strokeLinecap="round"
                      fill="none"
                    />
                  </Svg>
                </MotionView>
                <MotionView
                  testID="book-next-arc-glow"
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    { opacity: 0 },
                    Platform.OS === 'web'
                      ? ({ filter: `drop-shadow(0 0 4px ${palette.brass})` } as unknown as ViewStyle)
                      : {
                          shadowColor: palette.brass,
                          shadowOpacity: 0.55,
                          shadowRadius: 4,
                          shadowOffset: { width: 0, height: 0 },
                        },
                    glowMotion,
                  ]}
                >
                  <Svg width={size} height={size} viewBox="0 0 16 16">
                    <Path
                      d="M 8 2.5 A 5.5 5.5 0 0 1 13.2 6.3"
                      stroke={palette.brass}
                      strokeWidth={2.1}
                      strokeLinecap="round"
                      fill="none"
                    />
                  </Svg>
                </MotionView>
              </Animated.View>
            );
          }

          const dotSize = locked ? 9 * s : 7 * s;
          return (
            <View
              key={n}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: cx - dotSize / 2,
                top: cy - dotSize / 2,
                width: dotSize,
                height: dotSize,
                borderRadius: dotSize / 2,
                backgroundColor: locked ? 'transparent' : palette.brass,
                opacity: locked ? 0.5 : 0.7,
                borderWidth: locked ? 1.5 : 0,
                borderColor: palette.ink,
                zIndex: 2,
              }}
            />
          );
        })}
      </View>
    </GlassSurface>
  );
}

interface FlipState {
  frontPage: number | null;
  backPage: number | null;
  baseLeft: number | null;
  baseRight: number | null;
}

/**
 * 桌面摊开书本视图（1:1 对照 reader-book-anim.html 与 v7/05.png）：
 * 双页摊开、整张余页栈、中缝渐变、正反双面叶翻动、底栏工坊丝滑拖拽及未拆封摇晃。
 */
export function BookView({
  page,
  pageCount,
  opened,
  isRole,
  pageKind,
  width,
  height,
  setPage,
  onExit,
  onZoomPage,
  morphProgressSV,
  onLivePinchStart,
  onLivePinchEnd,
}: {
  page: number;
  pageCount: number;
  opened: number;
  isRole: boolean;
  pageKind: 'role' | 'handbook' | 'truth';
  width: number;
  height: number;
  setPage: (page: number) => void;
  onExit: () => void;
  onZoomPage?: (pageNum: number) => void;
  morphProgressSV?: SharedValue<number>;
  onLivePinchStart?: () => void;
  onLivePinchEnd?: (shouldExit: boolean) => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const closeTop = Math.max(36, insets.top > 0 ? insets.top : 36);

  const metrics = computeBookStage(width, height, insets.top);
  const s = metrics.scale;
  const r = Math.max(2, Math.round(4 * s));

  const [flip, setFlip] = useState<FlipState | null>(null);
  const leafDeg = useSharedValue(0);
  const bookDragX = useSharedValue(0);
  const shakeX = useSharedValue(0);
  const tipOpacity = useSharedValue(0);
  const dragActive = useSharedValue(0);
  const scrubPageSV = useSharedValue(0);
  const prevRenderedPage = useRef(page);
  const prevPair = useRef(bookPair(page, pageCount));

  // 翻跨不同对开时触发真实双面叶子 320ms 翻页动画
  useEffect(() => {
    const prev = prevPair.current;
    const next = bookPair(page, pageCount);
    const prevAnchor = prev.left ?? prev.right ?? 1;
    const nextAnchor = next.left ?? next.right ?? 1;
    if (prev.left !== next.left || prev.right !== next.right) {
      const forward = nextAnchor > prevAnchor;
      if (forward) {
        setFlip({
          frontPage: prev.right,
          backPage: next.left,
          baseLeft: prev.left,
          baseRight: next.right,
        });
        leafDeg.value = 0;
        leafDeg.value = withTiming(
          -180,
          APP_MOTION.bookSettle,
          (done) => {
            if (done) runOnJS(setFlip)(null);
          },
        );
        playSfx('tap');
      } else {
        setFlip({
          frontPage: next.right,
          backPage: prev.left,
          baseLeft: next.left,
          baseRight: prev.right,
        });
        leafDeg.value = -180;
        leafDeg.value = withTiming(
          0,
          APP_MOTION.bookSettle,
          (done) => {
            if (done) runOnJS(setFlip)(null);
          },
        );
        playSfx('tap');
      }
    }
    prevRenderedPage.current = page;
    prevPair.current = next;
  }, [page, pageCount, leafDeg]);

  // 预加载当前对开及相邻页（page - 1 / +1 / +2），消除翻页白屏闪烁
  useEffect(() => {
    if (typeof prefetchAdjacentPages !== 'function') return;
    const pairNow = bookPair(page, pageCount);
    const prefetchNums = Array.from(new Set([
      page - 1,
      page + 1,
      page + 2,
      (pairNow.left ?? page) - 2,
      (pairNow.left ?? page) - 1,
      (pairNow.right ?? page) + 1,
      (pairNow.right ?? page) + 2,
    ])).filter((n) => n >= 1 && n <= pageCount && (!isRole || n <= opened));
    return prefetchAdjacentPages(app, pageKind, prefetchNums, { scope: `book:${pageKind}` });
  }, [app, app.online, app.networkImageVersion, pageKind, page, pageCount, isRole, opened]);

  const triggerShake = () => {
    shakeX.value = withSequence(
      withTiming(-4, APP_MOTION.tiltMid),
      withTiming(4, APP_MOTION.tiltLarge),
      withTiming(-3, APP_MOTION.tiltMid),
      withTiming(3, APP_MOTION.tiltSmall),
      withTiming(0, APP_MOTION.tiltSmall),
    );
  };

  const selectPage = (requested: number) => {
    if (isRole && requested > opened) {
      triggerShake();
    }
    const clamped = limitBookPage(requested, opened, isRole);
    if (clamped !== page) {
      setPage(clamped);
    }
  };

  const pinchStarted = useSharedValue(0);
  const pinch = Gesture.Pinch()
    .onStart(() => {
      'worklet';
      pinchStarted.value = 0;
    })
    .onUpdate((e) => {
      'worklet';
      if (!morphProgressSV || !onLivePinchStart) return;
      if (e.scale > 1.02) {
        if (pinchStarted.value === 0) {
          pinchStarted.value = 1;
          runOnJS(onLivePinchStart)();
        }
        morphProgressSV.value = Math.max(0, Math.min(1, 1 - (e.scale - 1) / 1.35));
      }
    })
    .onEnd((e) => {
      'worklet';
      if (pinchStarted.value === 1 && morphProgressSV && onLivePinchEnd) {
        pinchStarted.value = 0;
        const shouldExit = morphProgressSV.value < 0.72 || e.scale > 1.15 || e.velocity > 0.45;
        runOnJS(onLivePinchEnd)(shouldExit);
        return;
      }
      if (e.scale > 1.15) runOnJS(onExit)();
    });

  const swipe = Gesture.Pan()
    .activeOffsetX([-24, 24])
    .failOffsetY([-18, 18])
    .onUpdate((e) => {
      'worklet';
      bookDragX.value = Math.max(-120, Math.min(120, e.translationX * 0.42));
    })
    .onEnd((e) => {
      'worklet';
      bookDragX.value = withTiming(0, APP_MOTION.dragSettle);
      if (Math.abs(e.translationX) > 48 || Math.abs(e.velocityX) > 420) {
        const step = e.translationX < 0 ? 2 : -2;
        runOnJS(selectPage)(Math.max(1, Math.min(pageCount, page + step)));
      }
    });

  const handleUnsealPage = (pageNum: number) => {
    if (!isRole || pageNum !== opened + 1) return;
    app.openPage(
      pageNum,
      () => {
        setPage(pageNum);
      },
      () => {
        triggerShake();
      },
    );
  };

  // 底部圆点条纯 Worklet 拖拽，仅在页码实际变化时回调 JS
  const padX = 34 * s;
  const trackW = Math.max(1, 532 * s);
  const maxAllowed = isRole ? Math.max(1, opened) : pageCount;

  const commitScrub = (nextPage: number, hitSealed: boolean) => {
    if (hitSealed) {
      triggerShake();
    }
    if (nextPage !== page) {
      setPage(nextPage);
    }
  };

  useAnimatedReaction(
    () => scrubPageSV.value,
    (next, prev) => {
      if (next > 0 && next !== prev) {
        runOnJS(commitScrub)(next, false);
      }
    },
  );

  const dotsGesture = Gesture.Pan()
    .minDistance(0)
    .onBegin((e) => {
      'worklet';
      dragActive.value = 1;
      tipOpacity.value = 1;
      const ratio = Math.max(0, Math.min(1, (e.x - padX) / trackW));
      const raw = pageCount <= 1 ? 1 : Math.round(ratio * (pageCount - 1)) + 1;
      if (isRole && raw > maxAllowed) {
        shakeX.value = withSequence(
          withTiming(-4, APP_MOTION.tiltMid),
          withTiming(4, APP_MOTION.tiltLarge),
          withTiming(-3, APP_MOTION.tiltMid),
          withTiming(0, APP_MOTION.tiltSmall),
        );
      }
      scrubPageSV.value = Math.max(1, Math.min(maxAllowed, raw));
    })
    .onUpdate((e) => {
      'worklet';
      const ratio = Math.max(0, Math.min(1, (e.x - padX) / trackW));
      const raw = pageCount <= 1 ? 1 : Math.round(ratio * (pageCount - 1)) + 1;
      const clamped = Math.max(1, Math.min(maxAllowed, raw));
      if (isRole && raw > maxAllowed && scrubPageSV.value !== clamped) {
        shakeX.value = withSequence(
          withTiming(-4, APP_MOTION.tiltMid),
          withTiming(4, APP_MOTION.tiltLarge),
          withTiming(0, APP_MOTION.tiltMid),
        );
      }
      scrubPageSV.value = clamped;
    })
    .onFinalize(() => {
      'worklet';
      dragActive.value = 0;
      tipOpacity.value = withTiming(0, APP_MOTION.inOutQuick);
    });

  const leafContainerStyle = useAnimatedStyle(() => ({
    transform: [
      { perspective: 2200 },
      { rotateY: `${leafDeg.value}deg` },
    ],
  }));

  const frontFaceStyle = useAnimatedStyle(() => ({
    opacity: leafDeg.value > -90 ? 1 : 0,
  }));

  const backFaceStyle = useAnimatedStyle(() => ({
    opacity: leafDeg.value <= -90 ? 1 : 0,
    transform: [{ rotateY: '180deg' }],
  }));

  const frontShadeStyle = useAnimatedStyle(() => ({
    opacity: leafDeg.value > -90 ? 0.25 * Math.sin((Math.abs(leafDeg.value) * Math.PI) / 180) : 0,
  }));

  const backShadeStyle = useAnimatedStyle(() => ({
    opacity: leafDeg.value <= -90 ? 0.25 * Math.sin((Math.abs(leafDeg.value) * Math.PI) / 180) : 0,
  }));

  const tipStyle = useAnimatedStyle(() => ({
    opacity: tipOpacity.value,
  }));

  const stageDragStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: bookDragX.value },
      { scale: 1 - Math.min(0.03, Math.abs(bookDragX.value) / 2400) },
    ],
  }));

  const pair = bookPair(page, pageCount);
  const displayLeft = flip ? flip.baseLeft : pair.left;
  const displayRight = flip ? flip.baseRight : pair.right;

  return (
    <View style={styles.root}>
      {/* 对开深色衬底 .dim */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: designAlpha(palette.deep, 0.76) },
        ]}
      />
      <GestureDetector gesture={Gesture.Simultaneous(pinch, swipe)}>
        <Animated.View style={[StyleSheet.absoluteFill, stageDragStyle]}>
          {/* 余页堆与中缝渐变 */}
          <BookStacksAndSpine
            metrics={metrics}
            pair={{ left: displayLeft, right: displayRight }}
            pageCount={pageCount}
            opened={opened}
            isRole={isRole}
            palette={palette}
          />

          {/* 左页（奇数对开左页为偶数页，page 1 时左边为合页空白底板） */}
          <Pressable
            testID="book-page-left"
            disabled={displayLeft === null}
            onLongPress={() => {
              if (displayLeft !== null) handleUnsealPage(displayLeft);
            }}
            onPress={() => {
              if (displayLeft === null) return;
              const sealed = isRole && displayLeft > opened;
              if (sealed) {
                triggerShake();
                return;
              }
              const target = Math.max(1, displayLeft - 2);
              if (displayLeft > 1) {
                selectPage(target);
              } else {
                onZoomPage?.(displayLeft);
              }
            }}
            style={[
              styles.pageContainer,
              displayLeft !== null ? styles.spageShadow : null,
              {
                left: metrics.leftX,
                top: metrics.top,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
                borderTopLeftRadius: r,
                borderBottomLeftRadius: r,
                zIndex: 25,
                opacity: displayLeft === null ? 0 : 1,
              },
            ]}
          >
            <BookPageFace
              pageNum={displayLeft}
              pageKind={pageKind}
              opened={opened}
              isRole={isRole}
              focused={flip === null && displayLeft === page}
              side="left"
              scale={s}
              app={app}
              palette={palette}
            />
          </Pressable>

          {/* 右页 */}
          <Pressable
            testID="book-page-right"
            disabled={displayRight === null}
            onLongPress={() => {
              if (displayRight !== null) handleUnsealPage(displayRight);
            }}
            onPress={() => {
              if (displayRight === null) return;
              const sealed = isRole && displayRight > opened;
              if (sealed) {
                triggerShake();
                return;
              }
              const nextSpreadLeft = (displayRight ?? 0) + 1;
              if (nextSpreadLeft <= (isRole ? opened : pageCount)) {
                selectPage(nextSpreadLeft);
              } else {
                if (page !== displayRight) selectPage(displayRight);
                onZoomPage?.(displayRight);
              }
            }}
            style={[
              styles.pageContainer,
              displayRight !== null ? styles.spageShadow : null,
              {
                left: metrics.rightX,
                top: metrics.top,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
                borderTopRightRadius: r,
                borderBottomRightRadius: r,
                zIndex: 25,
                opacity: displayRight === null ? 0 : 1,
              },
            ]}
          >
            <BookPageFace
              pageNum={displayRight}
              pageKind={pageKind}
              opened={opened}
              isRole={isRole}
              focused={flip === null && displayRight === page}
              side="right"
              scale={s}
              app={app}
              palette={palette}
            />
          </Pressable>

          {/* 双面 3D 翻页叶子 */}
          {flip ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.flipLeaf,
                {
                  left: metrics.rightX,
                  top: metrics.top,
                  width: metrics.pageWidth,
                  height: metrics.pageHeight,
                },
                leafContainerStyle,
              ]}
            >
              <Animated.View style={[styles.leafFace, frontFaceStyle]}>
                <BookPageFace
                  pageNum={flip.frontPage}
                  pageKind={pageKind}
                  opened={opened}
                  isRole={isRole}
                  focused={false}
                  side="right"
                  scale={s}
                  app={app}
                  palette={palette}
                />
                <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, frontShadeStyle]}>
                  <LinearGradient
                    start={{ x: 0, y: 0.5 }}
                    end={{ x: 1, y: 0.5 }}
                    colors={[designAlpha(APP_COLORS.black, 0.22), designAlpha(APP_COLORS.black, 0.85)]}
                    style={StyleSheet.absoluteFill}
                  />
                </Animated.View>
              </Animated.View>
              <Animated.View style={[styles.leafFace, backFaceStyle]}>
                <BookPageFace
                  pageNum={flip.backPage}
                  pageKind={pageKind}
                  opened={opened}
                  isRole={isRole}
                  focused={false}
                  side="left"
                  scale={s}
                  app={app}
                  palette={palette}
                />
                <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, backShadeStyle]}>
                  <LinearGradient
                    start={{ x: 1, y: 0.5 }}
                    end={{ x: 0, y: 0.5 }}
                    colors={[designAlpha(APP_COLORS.black, 0.22), designAlpha(APP_COLORS.black, 0.85)]}
                    style={StyleSheet.absoluteFill}
                  />
                </Animated.View>
              </Animated.View>
            </Animated.View>
          ) : null}
        </Animated.View>
      </GestureDetector>

      {/* 右上「退出书页」退出按钮 */}
      <Pressable
        testID="book-exit-btn"
        onPress={onExit}
        style={[styles.closeBtnWrap, { top: closeTop }]}
        accessibilityLabel="退出书页"
      >
        <GlassSurface borderRadius={19} style={styles.closeBtnPill}>
          <Text style={[styles.closeBtnText, { color: palette.ink2 }]}>退出书页</Text>
        </GlassSurface>
      </Pressable>

      {/* 底部 600x52 液态玻璃页点拖拽条 + 悬浮页码 #tip */}
      <GestureDetector gesture={dotsGesture}>
        <View
          style={{
            position: 'absolute',
            left: metrics.barX,
            top: metrics.barTop,
            width: metrics.barWidth,
            height: metrics.barHeight,
            zIndex: 45,
          }}
        >
          <BookDotBarVisual
            metrics={metrics}
            page={page}
            pageCount={pageCount}
            opened={opened}
            isRole={isRole}
            palette={palette}
            shakeX={shakeX}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tipWrap,
              {
                top: -58 * s,
                left: metrics.dotCenterX(page, pageCount) - 36,
              },
              tipStyle,
            ]}
          >
            <Text style={[styles.tipText, { color: palette.brassHi, fontSize: Math.max(20, 26 * s) }]}>
              {page}
            </Text>
          </Animated.View>
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  spageShadow: {
    ...(Platform.OS === 'web'
      ? ({ boxShadow: `0 28px 60px -24px ${designAlpha(APP_COLORS.black, 0.86)}` } as unknown as Record<string, unknown>)
      : {
          shadowColor: APP_COLORS.black,
          shadowOpacity: 0.55,
          shadowRadius: 22,
          shadowOffset: { width: 0, height: 14 },
        }),
  },
  stackSheet: {
    position: 'absolute',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: `0 6px 14px -8px ${designAlpha(APP_COLORS.black, 0.55)}` } as unknown as Record<string, unknown>)
      : {
          shadowColor: APP_COLORS.black,
          shadowOpacity: 0.4,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
        }),
  },
  pageContainer: {
    position: 'absolute',
  },
  faceClip: {
    overflow: 'hidden',
  },
  innerSpineShadow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
  },
  sealedScrim: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealedBigNum: {
    fontWeight: '200',
    lineHeight: 72,
  },
  pnoBadge: {
    position: 'absolute',
  },
  pnoText: {
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
  },
  flipLeaf: {
    position: 'absolute',
    zIndex: 35,
    transformOrigin: 'left center',
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.45,
    shadowRadius: 15,
    shadowOffset: { width: 0, height: 10 },
  },
  leafFace: {
    ...StyleSheet.absoluteFill,
    backfaceVisibility: 'hidden',
  },
  closeBtnWrap: {
    position: 'absolute',
    right: 36,
    zIndex: 50,
  },
  closeBtnPill: {
    height: 38,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 0,
  },
  tipWrap: {
    position: 'absolute',
    width: 72,
    alignItems: 'center',
  },
  tipText: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textShadowColor: designAlpha(APP_COLORS.black, 0.65),
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
});
