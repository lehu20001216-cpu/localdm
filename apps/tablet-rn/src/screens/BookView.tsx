import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { GlassSurface } from '../components/GlassSurface';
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
import { pageImageSource } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import type { Palette } from '../theme/tokens';
import { AppState } from '../data/appState';

const FLIP_EASING = Easing.bezier(0.45, 0.05, 0.35, 1);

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
}

/**
 * 书本单页内容层（对照 reader-book-anim.html）：
 * 已拆封直接渲染真实页图；未拆封保留真实页图并叠加高斯模糊与 0.68 压暗蒙版；
 * 当前聚焦页外侧画出 #E8CC99 3px（外扩 3px）边框。
 */
export function BookPageFace({
  pageNum,
  pageKind,
  opened,
  isRole,
  focused,
  side,
  scale,
  app,
  palette,
}: BookFaceProps) {
  const radius = Math.max(2, Math.round(4 * scale));
  const cornerStyle =
    side === 'left'
      ? { borderTopLeftRadius: radius, borderBottomLeftRadius: radius }
      : { borderTopRightRadius: radius, borderBottomRightRadius: radius };

  const src = pageNum !== null ? resolveImageSource(pageImageSource(app, pageKind, pageNum)) : null;
  const sealed = pageNum !== null && isRole && pageNum > opened;
  const isNext = pageNum !== null && isRole && pageNum === opened + 1;

  return (
    <View style={StyleSheet.absoluteFill}>
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.faceClip,
          cornerStyle,
          { backgroundColor: '#241418' },
        ]}
      >
        {pageNum !== null && src ? (
          <Image
            source={src}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            blurRadius={sealed ? (Platform.OS === 'ios' ? 12 : 6) : 0}
          />
        ) : null}

        {sealed ? (
          <View style={[StyleSheet.absoluteFill, styles.sealedScrim]}>
            {isNext ? (
              <View style={styles.sealedTag}>
                <Text style={styles.sealedTagText}>长按拆封</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {pageNum !== null ? (
          <View
            pointerEvents="none"
            style={[
              styles.pnoBadge,
              side === 'left' ? { left: 10 * scale } : { right: 10 * scale },
              { bottom: 8 * scale },
            ]}
          >
            <Text style={[styles.pnoText, { color: sealed ? 'rgba(232,204,153,0.5)' : 'rgba(130,112,96,0.9)', fontSize: Math.max(10, 11 * scale) }]}>
              {pageNum}
            </Text>
          </View>
        ) : null}
      </View>

      {focused ? (
        <View
          pointerEvents="none"
          style={[
            styles.focusOutline,
            cornerStyle,
            {
              top: -6 * scale,
              left: -6 * scale,
              right: -6 * scale,
              bottom: -6 * scale,
              borderWidth: Math.max(2, 3 * scale),
              borderColor: palette.brassHi,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

/**
 * 左右余页整张页叠（#lst / #rst）与中缝阴影（#spine）。
 * 每层为整张 PW x PH 纸页，向左右各错开 4*k、向下错开 2*k，颜色逐层变深。
 */
export function BookStacksAndSpine({
  metrics,
  pair,
  pageCount,
  opened,
  isRole,
}: {
  metrics: BookStageMetrics;
  pair: { left: number | null; right: number | null };
  pageCount: number;
  opened: number;
  isRole: boolean;
}) {
  const layers = bookLayers(pair.left ?? pair.right ?? 1, pageCount);
  const s = metrics.scale;
  const r = Math.max(2, Math.round(4 * s));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {/* 左侧余页堆（1..layers.left，每张整页 PW x PH） */}
      {Array.from({ length: layers.left }, (_, idx) => {
        const k = idx + 1;
        return (
          <View
            key={`l-${k}`}
            style={[
              styles.stackSheet,
              {
                left: metrics.leftX - 4 * s * k,
                top: metrics.top + 2 * s * k,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
                borderTopLeftRadius: r,
                borderBottomLeftRadius: r,
                backgroundColor: darkenHex('#cfc2ab', 1 - 0.05 * k),
                zIndex: 20 - k,
              },
            ]}
          />
        );
      })}

      {/* 右侧余页堆（1..layers.right，未拆封余页使用 #3b2629 深褐暗色） */}
      {Array.from({ length: layers.right }, (_, idx) => {
        const k = idx + 1;
        const afterRight = (pair.right ?? pageCount) + k;
        const unsealed = isRole && afterRight > opened;
        return (
          <View
            key={`r-${k}`}
            style={[
              styles.stackSheet,
              {
                left: metrics.rightX + 4 * s * k,
                top: metrics.top + 2 * s * k,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
                borderTopRightRadius: r,
                borderBottomRightRadius: r,
                backgroundColor: darkenHex(unsealed ? '#3b2629' : '#cfc2ab', 1 - 0.05 * k),
                zIndex: 20 - k,
              },
            ]}
          />
        );
      })}

      {/* 中缝垂直阴影 */}
      <View
        style={{
          position: 'absolute',
          left: metrics.spineX,
          top: metrics.top,
          width: metrics.spineWidth,
          height: metrics.pageHeight,
          zIndex: 40,
        }}
      >
        <LinearGradient
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          colors={[
            'transparent',
            'rgba(0,0,0,0.32)',
            'rgba(0,0,0,0.5)',
            'rgba(0,0,0,0.32)',
            'transparent',
          ]}
          locations={[0, 0.45, 0.5, 0.55, 1]}
          style={StyleSheet.absoluteFill}
        />
      </View>
    </View>
  );
}

/**
 * 书本底部页点条静态视觉层（Transition 与 BookView 共用）。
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
  const shakeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeX ? shakeX.value : 0 }],
  }));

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
        {Array.from({ length: pageCount }, (_, i) => {
          const n = i + 1;
          const cx = metrics.dotCenterX(n, pageCount);
          const cy = metrics.barHeight / 2;
          const current = n === page;
          const next = isRole && n === opened + 1;
          const locked = isRole && n > opened + 1;

          if (current) {
            const size = 22 * s;
            const ring = 32 * s;
            return (
              <View
                key={n}
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: cx - ring / 2,
                  top: cy - ring / 2,
                  width: ring,
                  height: ring,
                  borderRadius: ring / 2,
                  backgroundColor: 'rgba(232,204,153,0.22)',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <View
                  style={{
                    width: size,
                    height: size,
                    borderRadius: size / 2,
                    backgroundColor: palette.brassHi,
                  }}
                />
              </View>
            );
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
                  },
                  shakeStyle,
                ]}
              >
                <Svg width={size} height={size} viewBox="0 0 14 14">
                  <Defs>
                    <RadialGradient id="waxDot" cx="38%" cy="35%" r="65%">
                      <Stop offset="0%" stopColor="#c4453f" />
                      <Stop offset="55%" stopColor="#9E2A2B" />
                      <Stop offset="100%" stopColor="#5c1414" />
                    </RadialGradient>
                  </Defs>
                  <Circle cx={7} cy={7} r={7} fill="url(#waxDot)" />
                </Svg>
              </Animated.View>
            );
          }

          const size = 12 * s;
          return (
            <View
              key={n}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: cx - size / 2,
                top: cy - size / 2,
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: locked ? 'transparent' : palette.brass,
                opacity: locked ? 0.5 : 0.7,
                borderWidth: locked ? 1.5 : 0,
                borderColor: palette.ink3,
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
}) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const topPad = insets.top > 0 ? insets.top : 24;

  const metrics = computeBookStage(width, height, topPad);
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
          { duration: 320, easing: FLIP_EASING },
          (done) => {
            if (done) runOnJS(setFlip)(null);
          },
        );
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
          { duration: 320, easing: FLIP_EASING },
          (done) => {
            if (done) runOnJS(setFlip)(null);
          },
        );
      }
    }
    prevRenderedPage.current = page;
    prevPair.current = next;
  }, [page, pageCount, leafDeg]);

  // 预加载当前对开前后各一组页面
  useEffect(() => {
    const pairNow = bookPair(page, pageCount);
    const prefetchNums = [
      (pairNow.left ?? page) - 2,
      (pairNow.left ?? page) - 1,
      (pairNow.right ?? page) + 1,
      (pairNow.right ?? page) + 2,
    ].filter((n) => n >= 1 && n <= pageCount && (!isRole || n <= opened));

    prefetchNums.forEach((n) => {
      const src = resolveImageSource(pageImageSource(app, pageKind, n));
      if (src && typeof src === 'object' && 'uri' in src && typeof src.uri === 'string') {
        void Image.prefetch(src.uri).catch(() => {});
      }
    });
  }, [app, pageKind, page, pageCount, isRole, opened]);

  const triggerShake = () => {
    shakeX.value = withSequence(
      withTiming(-4, { duration: 70 }),
      withTiming(4, { duration: 90 }),
      withTiming(-3, { duration: 70 }),
      withTiming(3, { duration: 60 }),
      withTiming(0, { duration: 60 }),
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

  const pinch = Gesture.Pinch().onEnd((e) => {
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
      bookDragX.value = withTiming(0, { duration: 220, easing: FLIP_EASING });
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
  const padX = 30 * s;
  const trackW = Math.max(1, 540 * s);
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
          withTiming(-4, { duration: 70 }),
          withTiming(4, { duration: 90 }),
          withTiming(-3, { duration: 70 }),
          withTiming(0, { duration: 60 }),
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
          withTiming(-4, { duration: 70 }),
          withTiming(4, { duration: 90 }),
          withTiming(0, { duration: 70 }),
        );
      }
      scrubPageSV.value = clamped;
    })
    .onFinalize(() => {
      'worklet';
      dragActive.value = 0;
      tipOpacity.value = withTiming(0, { duration: 200 });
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
      <GestureDetector gesture={Gesture.Simultaneous(pinch, swipe)}>
        <Animated.View style={[StyleSheet.absoluteFill, stageDragStyle]}>
          {/* 书本外接圆角阴影底层 */}
          <View
            pointerEvents="none"
            style={[
              styles.spreadShadow,
              {
                left: displayLeft !== null ? metrics.leftX : metrics.rightX,
                top: metrics.top,
                width:
                  displayLeft !== null && displayRight !== null
                    ? metrics.pageWidth * 2
                    : metrics.pageWidth,
                height: metrics.pageHeight,
                borderRadius: r,
              },
            ]}
          />

          {/* 余页堆与中缝渐变 */}
          <BookStacksAndSpine
            metrics={metrics}
            pair={{ left: displayLeft, right: displayRight }}
            pageCount={pageCount}
            opened={opened}
            isRole={isRole}
          />

          {/* 左页（奇数对开左页为偶数页，page 1 时左边为合页空白底板） */}
          <Pressable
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
              if (page !== displayLeft) selectPage(displayLeft);
              onZoomPage?.(displayLeft);
            }}
            style={[
              styles.pageContainer,
              {
                left: metrics.leftX,
                top: metrics.top,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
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
              if (page !== displayRight) selectPage(displayRight);
              onZoomPage?.(displayRight);
            }}
            style={[
              styles.pageContainer,
              {
                left: metrics.rightX,
                top: metrics.top,
                width: metrics.pageWidth,
                height: metrics.pageHeight,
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
              </Animated.View>
            </Animated.View>
          ) : null}
        </Animated.View>
      </GestureDetector>

      {/* 右上「退出书页」退出按钮 */}
      <Pressable
        onPress={onExit}
        style={[styles.closeBtnWrap, { top: topPad + 16 }]}
        accessibilityLabel="退出书页"
      >
        <GlassSurface borderRadius={18} style={styles.closeBtnPill}>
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
  spreadShadow: {
    position: 'absolute',
    backgroundColor: 'transparent',
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 14 },
  },
  stackSheet: {
    position: 'absolute',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  pageContainer: {
    position: 'absolute',
  },
  faceClip: {
    overflow: 'hidden',
  },
  sealedScrim: {
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealedTag: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(158,42,43,0.85)',
  },
  sealedTagText: {
    color: '#F5EFE6',
    fontSize: 11,
    fontWeight: '600',
  },
  focusOutline: {
    position: 'absolute',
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
    shadowColor: '#000',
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
    right: 20,
    zIndex: 50,
  },
  closeBtnPill: {
    height: 36,
    paddingHorizontal: 16,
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
    textShadowColor: 'rgba(0,0,0,0.65)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
});
