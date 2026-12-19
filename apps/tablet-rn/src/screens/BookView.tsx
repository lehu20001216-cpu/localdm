import { ActionPressable } from '../components/ActionPressable';
import { toggleButtonA11y } from '../components/webAria';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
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
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { AppIcon } from '../components/AppIcon';
import { GlassSurface } from '../components/GlassSurface';
import { HoldButton } from '../components/HoldButton';
import { NativePencilCanvas } from '../components/NativePencilCanvas';
import { NightFilterImage } from '../components/NightFilterImage';
import { FallbackInkPad, PensBar } from '../components/PensBar';
import { RoleCoverFace } from '../components/RoleCoverFace';
import { useAppState } from '../data/AppStateContext';
import {
  bookLayersWithCover,
  bookPair,
  bookPairWithCover,
  type BookStageMetrics,
  computeBookStage,
  darkenHex,
  limitBookPage,
  limitBookPageWithCover,
  stepBookSpreadWithCover,
} from '../data/bookLayout';
import { readerPaging } from '../data/readerPaging';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { resolveImageSource } from '../data/fakeAssets';
import { roleIntroImageSource, pageImageSource, pageImageUri, prefetchAdjacentPages } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { FONT, type Palette } from '../theme/tokens';
import { AppState } from '../data/appState';
import { playSfx } from '../utils/sfx';
import { SPACE, TYPE_SCALE, alpha as designAlpha } from '../theme/design';
import { DESIGN_TRANSITION_EXTRA, EASE } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation, designRuleFor, designTransition } from '../theme/designAnimation';
import { designDropShadowGlowAnimation } from '../theme/designEquivalents';
import { MotionView } from '../theme/cssMotion';
import { useAppReducedMotion } from '../theme/motion';

const FLIP_EASING = EASE.slide;
const STYLUS_POINTER_TYPE = (PointerType as unknown as { STYLUS?: number } | undefined)?.STYLUS ?? 1;

function attachStylusGuard<T>(gesture: T, maxTouches?: number): T {
  const candidate = gesture as T & {
    onTouchesDown?: (cb: (e: { pointerType?: number; numberOfTouches?: number }, mgr: { fail: () => void }) => void) => T;
  };
  if (typeof candidate.onTouchesDown === 'function') {
    candidate.onTouchesDown((e, mgr) => {
      'worklet';
      if (e.pointerType === STYLUS_POINTER_TYPE || (maxTouches && (e.numberOfTouches ?? 1) > maxTouches)) {
        mgr.fail();
      }
    });
  }
  return gesture;
}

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
  interactive?: boolean;
  penDrawing?: boolean;
  eraseProgress?: number;
  pageWidth?: number;
  pageHeight?: number;
  onPagePress?: () => void;
  onPencilTouch?: () => void;
  onStrokeActivity?: (pageNum: number) => void;
}

/**
 * 书本单页内容层（对照 reader-book-anim.html）：
 * 已拆封直接渲染真实页图（角色本同时叠加 PencilKit / SVG 手写批注，interactive=false 时为轻量预览）；
 * 未拆封保留真实页图并叠加高斯模糊与 0.68 压暗蒙版。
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
  interactive = false,
  penDrawing = false,
  eraseProgress = 0,
  pageWidth = 460,
  pageHeight = 640,
  onPagePress,
  onPencilTouch,
  onStrokeActivity,
}: BookFaceProps) {
  const radius = Math.max(2, Math.round(5 * scale));
  const cornerStyle =
    side === 'left'
      ? { borderTopLeftRadius: radius, borderBottomLeftRadius: radius }
      : { borderTopRightRadius: radius, borderBottomRightRadius: radius };

  const physical = readerPaging(app, pageKind).sourcePage(pageNum ?? 0);
  const isCover = isRole && pageNum === 0;
  const sealed = pageNum !== null && pageNum >= 1 && isRole && pageNum > opened;
  const src = pageNum !== null && pageNum >= 1 && (!sealed || pageNum === opened + 1 || !app.api)
    ? resolveImageSource(pageImageSource(app, pageKind, physical))
    : null;
  const paperBg = isCover
    ? palette.deep
    : pageKind === 'truth'
      ? mixHex(palette.paper, palette.ink, 0.04)
      : palette.paper;
  const cnumColor = mixHex(palette.paperInk, palette.paper, 0.52);
  const paperTone = app.paperTone ?? 'orig';
  const resolvedNight = paperTone === 'dark' ? 'invert' : paperTone === 'eye' ? 'off' : app.night;
  const coverRole = isCover ? (app.myRole ?? app.catalog?.roles?.find((r) => r.roleId === app.myRoleId) ?? null) : null;
  const cover = coverRole?.publicImageUrl
    ? resolveImageSource(roleIntroImageSource(app, coverRole.roleId, coverRole.publicImageUrl))
    : null;
  const pageUrl = pageNum !== null && pageNum >= 1 && !sealed ? pageImageUri(app, pageKind, physical) : null;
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
        {isCover ? (
          <RoleCoverFace
            reader={app}
            source={cover}
            roleName={coverRole?.displayName}
            storyTitle={app.catalog?.storyTitle}
            online={app.online}
            scale={scale}
            palette={palette}
          />
        ) : pageNum !== null && src ? (
          sealed ? (
            <NightFilterImage
              source={src}
              nightMode={app.night}
              paperTone={paperTone}
              contentFit={isRole ? 'cover' : 'contain'}
              blurRadius={Platform.OS === 'ios' ? 12 : 7}
              style={StyleSheet.absoluteFill}
            />
          ) : isRole ? (
            <NativePencilCanvas
              sessionKey={app.pencilSessionKey ?? 'default'}
              roleId={app.pencilRoleKey ?? 'default'}
              pageKey={`${pageKind}_${physical}`}
              imageUrl={pageUrl}
              deviceHeader={app.api?.device}
              secretHeader={app.api?.secret}
              nightMode={resolvedNight}
              paperTone={paperTone}
              eraseProgress={eraseProgress}
              zoomEnabled={false}
              tapEnabled={interactive && !penDrawing}
              interactive={interactive}
              contentFit="cover"
              placeholderSource={src}
              fallbackStrokes={app.readerNotes?.strokesFor?.(physical) ?? []}
              inkNotes={app.readerNotes}
              inkPage={physical}
              onTap={onPagePress}
              onPencilTouch={() => {
                onStrokeActivity?.(pageNum);
                onPencilTouch?.();
              }}
            />
          ) : (
            <NightFilterImage
              source={src}
              nightMode={app.night}
              paperTone={paperTone}
              contentFit="contain"
              style={StyleSheet.absoluteFill}
            />
          )
        ) : null}

        {!isCover && isRole && !sealed && pageNum !== null && interactive && ((Platform.OS !== 'web' && !isNativePencilKitAvailable()) || (Platform.OS === 'web' && penDrawing)) ? (
          <FallbackInkPad
            pageNum={physical}
            width={pageWidth}
            height={pageHeight}
            onStrokeActivity={() => onStrokeActivity?.(pageNum)}
            onPencilTouch={onPencilTouch}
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
                backgroundColor: designAlpha(palette.deep, 0.56),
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
                  fontSize: Math.max(TYPE_SCALE.display, Math.round(96 * scale)),
                  lineHeight: Math.max(48, Math.round(112 * scale)),
                  color: palette.ink2,
                },
                FONT.tabularNums,
              ]}
            >
              {pageNum}
            </Text>
          </View>
        ) : null}

        {pageNum !== null && !isCover ? (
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
                  fontSize: Math.max(TYPE_SCALE.meta, TYPE_SCALE.meta * scale),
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
  hasCover = false,
  palette,
  spineProgress,
}: {
  metrics: BookStageMetrics;
  pair: { left: number | null; right: number | null };
  pageCount: number;
  opened: number;
  isRole: boolean;
  hasCover?: boolean;
  palette?: Palette;
  spineProgress?: SharedValue<number>;
}) {
  const ctxPalette = useTheme();
  const activePalette = palette ?? ctxPalette;
  const layers = bookLayersWithCover(pair.left ?? pair.right ?? (hasCover ? 0 : 1), pageCount, hasCover);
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
  hasCover = false,
  palette,
  shakeX,
}: {
  metrics: BookStageMetrics;
  page: number;
  pageCount: number;
  opened: number;
  isRole: boolean;
  hasCover?: boolean;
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
  const minDotPage = hasCover ? 0 : 1;
  const pair = bookPairWithCover(page, pageCount, hasCover);
  const capL = pair.left ?? pair.right ?? page;
  const capR = pair.right ?? pair.left ?? page;
  const x1 = metrics.dotCenterX(capL, pageCount, minDotPage);
  const x2 = metrics.dotCenterX(capR, pageCount, minDotPage);
  const cy = metrics.barHeight / 2;
  const capH = SPACE[3] * s;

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
              left: x1 - capH / 2,
              top: cy - capH / 2,
              width: x2 - x1 + capH,
              height: capH,
              borderRadius: capH / 2,
              backgroundColor: palette.brass,
              zIndex: 1,
            },
            Platform.OS === 'web'
              ? ({
                  boxShadow: `0 2px 6px ${designAlpha(palette.brass, 0.22)}`,
                } as unknown as Record<string, unknown>)
              : {
                  shadowColor: palette.brass,
                  shadowOpacity: 0.22,
                  shadowRadius: SPACE[1],
                  shadowOffset: { width: 0, height: 2 },
                },
            capsuleTransition,
          ]}
        />

        {Array.from({ length: pageCount - minDotPage + 1 }, (_, i) => {
          const n = minDotPage + i;
          const cx = metrics.dotCenterX(n, pageCount, minDotPage);
          const inCap = n === capL || n === capR;
          const next = n >= 1 && isRole && n === opened + 1;
          const locked = n >= 1 && isRole && n > opened + 1;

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

          const dotSize = SPACE[2] * s;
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
                backgroundColor: locked ? 'transparent' : palette.ink,
                opacity: locked ? 0.22 : 0.46,
                borderWidth: locked ? 1 : 0,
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
  hasCover = false,
  showingCover = false,
  onSetShowingCover,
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
  hasCover?: boolean;
  showingCover?: boolean;
  onSetShowingCover?: (showing: boolean) => void;
  morphProgressSV?: SharedValue<number>;
  onLivePinchStart?: () => void;
  onLivePinchEnd?: (shouldExit: boolean) => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const closeTop = Math.max(36, insets.top > 0 ? insets.top : 36);
  const { sourcePage } = readerPaging(app, pageKind);
  const effectiveHasCover = Boolean(isRole && hasCover);
  const effectivePage = effectiveHasCover && showingCover ? 0 : page;
  const minDotPage = effectiveHasCover ? 0 : 1;

  const stageUnsealInfo = isRole ? app.currentStageUnsealInfo : null;
  const stageUnsealCompleted = Boolean(stageUnsealInfo?.completed);
  const stageUnsealEndPage = stageUnsealInfo?.displayEndPage ?? null;
  const [completedBannerVisible, setCompletedBannerVisible] = useState(false);
  const completedOpacity = useSharedValue(1);
  const completedHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completedFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (completedHideTimerRef.current !== null) {
      clearTimeout(completedHideTimerRef.current);
      completedHideTimerRef.current = null;
    }
    if (completedFadeTimerRef.current !== null) {
      clearTimeout(completedFadeTimerRef.current);
      completedFadeTimerRef.current = null;
    }
    if (!stageUnsealInfo) {
      setCompletedBannerVisible(false);
      completedOpacity.value = 0;
      return;
    }
    if (!stageUnsealCompleted) {
      setCompletedBannerVisible(false);
      completedOpacity.value = 1;
      return;
    }
    setCompletedBannerVisible(true);
    completedOpacity.value = 1;
    completedHideTimerRef.current = setTimeout(() => {
      completedHideTimerRef.current = null;
      if (reducedMotion) {
        completedOpacity.value = 0;
        setCompletedBannerVisible(false);
        return;
      }
      completedOpacity.value = withTiming(0, { duration: 300 }, (finished) => {
        if (finished) runOnJS(setCompletedBannerVisible)(false);
      });
      completedFadeTimerRef.current = setTimeout(() => {
        completedFadeTimerRef.current = null;
        setCompletedBannerVisible(false);
      }, 320);
    }, 2000);
    return () => {
      if (completedHideTimerRef.current !== null) {
        clearTimeout(completedHideTimerRef.current);
        completedHideTimerRef.current = null;
      }
      if (completedFadeTimerRef.current !== null) {
        clearTimeout(completedFadeTimerRef.current);
        completedFadeTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(stageUnsealInfo), stageUnsealCompleted, stageUnsealEndPage, reducedMotion]);

  const completedBannerStyle = useAnimatedStyle(() => ({
    opacity: completedOpacity.value,
  }));

  const hasStageUnsealBar = Boolean(
    stageUnsealInfo && (!stageUnsealInfo.completed || completedBannerVisible),
  );
  const metrics = computeBookStage(
    width,
    height,
    insets.top,
    insets.bottom,
    insets.left,
    insets.right,
    { hasStageUnsealBar },
  );
  const s = metrics.scale;
  const r = Math.max(2, Math.round(4 * s));

  const [flip, setFlip] = useState<FlipState | null>(null);
  const [activeInkPage, setActiveInkPage] = useState<number>(page);
  const [eraseProgress, setEraseProgress] = useState(0);
  const [clearedTick, setClearedTick] = useState<Record<number, number>>({});
  const nativePencilAvailable = isNativePencilKitAvailable();
  const penBarOpen = nativePencilAvailable ? app.pencilToolPickerVisible : Boolean(app.readerPenOpen);
  const activeTool = app.readerNotes?.tool ?? 'off';
  const penDrawingActive = Platform.OS !== 'ios' && isRole && effectivePage >= 1 && penBarOpen && activeTool !== 'off';
  const penDrawingSV = useSharedValue(penDrawingActive ? 1 : 0);
  useEffect(() => {
    penDrawingSV.value = penDrawingActive ? 1 : 0;
  }, [penDrawingActive, penDrawingSV]);

  const leafDeg = useSharedValue(0);
  const bookDragX = useSharedValue(0);
  const spreadScale = useSharedValue(1);
  const savedSpreadScale = useSharedValue(1);
  const spreadTx = useSharedValue(0);
  const spreadTy = useSharedValue(0);
  const savedSpreadTx = useSharedValue(0);
  const savedSpreadTy = useSharedValue(0);
  const isSpreadZoomedSV = useSharedValue(0);
  /** 手指正带着翻的方向：1 往后，-1 往前，0 没在翻 */
  const leafDir = useSharedValue(0);
  const shakeX = useSharedValue(0);
  const tipOpacity = useSharedValue(0);
  const dragActive = useSharedValue(0);
  const scrubPageSV = useSharedValue(-1);
  const prevRenderedPage = useRef(effectivePage);
  const prevPair = useRef(bookPairWithCover(effectivePage, pageCount, effectiveHasCover));

  type Spread = ReturnType<typeof bookPairWithCover>;
  const flipBetween = (prev: Spread, next: Spread, forward: boolean) => setFlip(forward
    ? { frontPage: prev.right, backPage: next.left, baseLeft: prev.left, baseRight: next.right }
    : { frontPage: next.right, backPage: prev.left, baseLeft: next.left, baseRight: prev.right });

  // 翻跨不同对开时触发真实双面叶子 320ms 翻页动画（手指带着翻完的不重播）
  useEffect(() => {
    const prev = prevPair.current;
    const next = bookPairWithCover(effectivePage, pageCount, effectiveHasCover);
    if (prev.left !== next.left || prev.right !== next.right) {
      const forward = (next.left ?? next.right ?? minDotPage) > (prev.left ?? prev.right ?? minDotPage);
      flipBetween(prev, next, forward);
      leafDeg.value = forward ? 0 : -180;
      leafDeg.value = withTiming(forward ? -180 : 0, APP_MOTION.drawerSettle, (done) => {
        if (done) runOnJS(setFlip)(null);
      });
      playSfx('tap');
    }
    prevRenderedPage.current = effectivePage;
    prevPair.current = next;
  }, [effectivePage, effectiveHasCover, minDotPage, pageCount, leafDeg]);

  // 预加载当前对开及相邻页（page - 1 / +1 / +2）和原生笔迹，消除翻页白屏与加载延迟
  useEffect(() => {
    if (typeof prefetchAdjacentPages !== 'function') return;
    const pairNow = bookPairWithCover(effectivePage, pageCount, effectiveHasCover);
    const basePage = Math.max(1, effectivePage);
    const prefetchNums = Array.from(new Set([
      basePage - 1,
      basePage + 1,
      basePage + 2,
      (pairNow.left ?? basePage) - 2,
      (pairNow.left ?? basePage) - 1,
      (pairNow.right ?? basePage) + 1,
      (pairNow.right ?? basePage) + 2,
    ])).filter((n) => n >= 1 && n <= pageCount && (!isRole || n <= opened));
    if (isRole) {
      const drawingPages = Array.from(new Set([
        basePage,
        ...(pairNow.left && pairNow.left >= 1 ? [pairNow.left] : []),
        ...(pairNow.right && pairNow.right >= 1 ? [pairNow.right] : []),
        ...prefetchNums,
      ]))
        .filter((n) => n >= 1 && n <= pageCount && n <= opened)
        .map((n) => `${pageKind}_${sourcePage(n)}`);
      if (drawingPages.length > 0) {
        void PencilKitBridge.preloadDrawings(
          app.pencilSessionKey ?? 'default',
          app.pencilRoleKey ?? 'default',
          drawingPages,
        );
      }
    }
    return prefetchAdjacentPages(app, pageKind, prefetchNums.map(sourcePage), { scope: `book:${pageKind}` });
  }, [app, app.online, app.networkImageVersion, effectiveHasCover, effectivePage, pageKind, pageCount, isRole, opened, sourcePage]);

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
    if (effectiveHasCover && requested <= 0) {
      onSetShowingCover?.(true);
      if (page !== 1) setPage(1);
      return;
    }
    if (showingCover) {
      onSetShowingCover?.(false);
    }
    const allowCoverToFirst = effectiveHasCover && effectivePage === 0 && requested === 1;
    if (isRole && requested > opened && !allowCoverToFirst) {
      triggerShake();
    }
    const clamped = limitBookPageWithCover(requested, opened, isRole, effectiveHasCover);
    if (clamped !== page) {
      setPage(clamped);
    }
  };

  const stepSpread = (forward: boolean) => {
    const nextTarget = stepBookSpreadWithCover(effectivePage, forward, pageCount, effectiveHasCover);
    selectPage(nextTarget);
  };

  // 跨页整张缩放与拖动：两页当一整张一起缩放、一起拖动，捏合张开不得退出跨页（R-02 / K-03 / SH-03）
  const clampSpreadOffset = (rawX: number, rawY: number, curScale: number) => {
    'worklet';
    const maxX = Math.max(0, (width * curScale - width) / 2);
    const maxY = Math.max(0, (height * curScale - height) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, rawX)),
      y: Math.max(-maxY, Math.min(maxY, rawY)),
    };
  };
  const pinch = attachStylusGuard(
    Gesture.Pinch()
      .onUpdate((e) => {
        'worklet';
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        const nextScale = Math.min(4, Math.max(1, savedSpreadScale.value * e.scale));
        spreadScale.value = nextScale;
        const clamped = clampSpreadOffset(spreadTx.value, spreadTy.value, nextScale);
        spreadTx.value = clamped.x;
        spreadTy.value = clamped.y;
        isSpreadZoomedSV.value = nextScale > 1.05 ? 1 : 0;
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          spreadScale.value = savedSpreadScale.value;
          spreadTx.value = savedSpreadTx.value;
          spreadTy.value = savedSpreadTy.value;
          isSpreadZoomedSV.value = savedSpreadScale.value > 1.05 ? 1 : 0;
          return;
        }
        if (e.pointerType === STYLUS_POINTER_TYPE) return;
        if (spreadScale.value <= 1.05) {
          spreadScale.value = withSpring(1);
          savedSpreadScale.value = 1;
          spreadTx.value = withSpring(0);
          spreadTy.value = withSpring(0);
          savedSpreadTx.value = 0;
          savedSpreadTy.value = 0;
          isSpreadZoomedSV.value = 0;
        } else {
          savedSpreadScale.value = spreadScale.value;
          savedSpreadTx.value = spreadTx.value;
          savedSpreadTy.value = spreadTy.value;
          isSpreadZoomedSV.value = 1;
        }
      }),
  );
  const spreadDoubleTap = attachStylusGuard(
    Gesture.Tap()
      .numberOfTaps(2)
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false || e.pointerType === STYLUS_POINTER_TYPE) return;
        if (spreadScale.value > 1.05) {
          spreadScale.value = withSpring(1);
          savedSpreadScale.value = 1;
          spreadTx.value = withSpring(0);
          spreadTy.value = withSpring(0);
          savedSpreadTx.value = 0;
          savedSpreadTy.value = 0;
          isSpreadZoomedSV.value = 0;
        } else {
          spreadScale.value = withSpring(2.5);
          savedSpreadScale.value = 2.5;
          isSpreadZoomedSV.value = 1;
        }
      }),
  );

  // 这个方向能翻到的对开；被封住或到头时为 null，松手走原来的抖动提示
  const spreadToward = (forward: boolean) => {
    const requested = stepBookSpreadWithCover(effectivePage, forward, pageCount, effectiveHasCover);
    const coverToFirst = effectiveHasCover && effectivePage === 0 && requested === 1;
    if (flip || (isRole && requested > opened && !coverToFirst)) return null;
    const target = effectiveHasCover && requested <= 0
      ? 0
      : limitBookPageWithCover(requested, opened, isRole, effectiveHasCover);
    const next = bookPairWithCover(target, pageCount, effectiveHasCover);
    const now = bookPairWithCover(effectivePage, pageCount, effectiveHasCover);
    return next.left === now.left && next.right === now.right ? null : { target, now, next };
  };
  const canTurnForward = spreadToward(true) !== null;
  const canTurnBack = spreadToward(false) !== null;
  const turning = useRef<ReturnType<typeof spreadToward>>(null);
  const beginTurn = (forward: boolean) => {
    const turn = spreadToward(forward);
    turning.current = turn;
    if (turn) flipBetween(turn.now, turn.next, forward);
  };
  const endTurn = (done: boolean) => {
    const turn = turning.current;
    turning.current = null;
    leafDir.value = 0;
    setFlip(null);
    if (!turn || !done) return;
    prevPair.current = turn.next;
    playSfx('tap');
    selectPage(turn.target);
  };
  const leafWidth = Math.max(1, metrics.pageWidth);
  const settleTurn = (dir: number, done: boolean) => {
    'worklet';
    leafDeg.value = withTiming((dir > 0) === done ? -180 : 0, APP_MOTION.drawerSettle, () => {
      runOnJS(endTurn)(done);
    });
  };

  const swipe = attachStylusGuard(
    Gesture.Pan()
      .activeOffsetX([-7, 7])
      .failOffsetY([-18, 18])
      .onUpdate((e) => {
        'worklet';
        if (penDrawingSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        if (isSpreadZoomedSV.value === 1) {
          const clamped = clampSpreadOffset(
            savedSpreadTx.value + e.translationX,
            savedSpreadTy.value + e.translationY,
            spreadScale.value,
          );
          spreadTx.value = clamped.x;
          spreadTy.value = clamped.y;
          return;
        }
        if (leafDir.value === 0) {
          const dir = e.translationX < 0 ? 1 : -1;
          if (dir > 0 ? !canTurnForward : !canTurnBack) {
            bookDragX.value = Math.max(-36, Math.min(36, e.translationX * 0.3));
            return;
          }
          leafDir.value = dir;
          runOnJS(beginTurn)(dir > 0);
        }
        // 书页外沿正好跟着指尖：外沿横向走过 0 到两个页宽，对应转过 0 到 180 度
        const moved = Math.max(0, Math.min(2 * leafWidth, -leafDir.value * e.translationX));
        const deg = (Math.acos(1 - moved / leafWidth) * 180) / Math.PI;
        leafDeg.value = leafDir.value > 0 ? -deg : deg - 180;
      })
      .onEnd((e, ok) => {
        'worklet';
        if (ok === false) {
          if (isSpreadZoomedSV.value === 1) {
            spreadTx.value = savedSpreadTx.value;
            spreadTy.value = savedSpreadTy.value;
          } else {
            bookDragX.value = withTiming(0, APP_MOTION.dragSettle);
          }
          return;
        }
        if (penDrawingSV.value === 1 || e.pointerType === STYLUS_POINTER_TYPE) return;
        if (isSpreadZoomedSV.value === 1) {
          const clamped = clampSpreadOffset(
            savedSpreadTx.value + e.translationX,
            savedSpreadTy.value + e.translationY,
            spreadScale.value,
          );
          spreadTx.value = clamped.x;
          spreadTy.value = clamped.y;
          savedSpreadTx.value = clamped.x;
          savedSpreadTy.value = clamped.y;
          return;
        }
        const dir = leafDir.value;
        if (dir === 0) {
          bookDragX.value = withTiming(0, APP_MOTION.dragSettle);
          if (Math.abs(e.translationX) > 48 || Math.abs(e.velocityX) > 420) {
            runOnJS(stepSpread)(e.translationX < 0);
          }
          return;
        }
        const along = -dir * e.translationX;
        const speed = -dir * e.velocityX;
        settleTurn(dir, speed > 420 || (along > 48 && speed > -420));
      })
      .onFinalize((_, ok) => {
        'worklet';
        if (ok) return;
        bookDragX.value = withTiming(0, APP_MOTION.dragSettle);
        if (leafDir.value !== 0) settleTurn(leafDir.value, false);
      }),
    1,
  );

  const handleUnsealPage = (pageNum: number) => {
    if (!isRole || pageNum < 1 || pageNum !== opened + 1) return;
    app.openPage(
      pageNum,
      () => {
        onSetShowingCover?.(false);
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
  const dotSpan = Math.max(0, pageCount - minDotPage);

  const commitScrub = (nextPage: number, hitSealed: boolean) => {
    if (hitSealed) {
      triggerShake();
    }
    if (effectiveHasCover && nextPage <= 0) {
      onSetShowingCover?.(true);
      if (page !== 1) setPage(1);
      return;
    }
    if (showingCover) onSetShowingCover?.(false);
    if (nextPage !== page) {
      setPage(nextPage);
    }
  };

  useAnimatedReaction(
    () => scrubPageSV.value,
    (next, prev) => {
      if (next >= minDotPage && next !== prev) {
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
      const raw = dotSpan <= 0 ? minDotPage : Math.round(ratio * dotSpan) + minDotPage;
      if (isRole && raw > maxAllowed) {
        shakeX.value = withSequence(
          withTiming(-4, APP_MOTION.tiltMid),
          withTiming(4, APP_MOTION.tiltLarge),
          withTiming(-3, APP_MOTION.tiltMid),
          withTiming(0, APP_MOTION.tiltSmall),
        );
      }
      scrubPageSV.value = Math.max(minDotPage, Math.min(maxAllowed, raw));
    })
    .onUpdate((e) => {
      'worklet';
      const ratio = Math.max(0, Math.min(1, (e.x - padX) / trackW));
      const raw = dotSpan <= 0 ? minDotPage : Math.round(ratio * dotSpan) + minDotPage;
      const clamped = Math.max(minDotPage, Math.min(maxAllowed, raw));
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
      { translateX: isSpreadZoomedSV.value === 1 ? spreadTx.value : bookDragX.value },
      { translateY: isSpreadZoomedSV.value === 1 ? spreadTy.value : 0 },
      {
        scale:
          isSpreadZoomedSV.value === 1
            ? spreadScale.value
            : 1 - Math.min(0.03, Math.abs(bookDragX.value) / 2400),
      },
    ],
  }));

  const pair = bookPairWithCover(effectivePage, pageCount, effectiveHasCover);
  const displayLeft = flip ? flip.baseLeft : pair.left;
  const displayRight = flip ? flip.baseRight : pair.right;
  const leftOpened = displayLeft !== null && displayLeft >= 1 && (!isRole || displayLeft <= opened);
  const rightOpened = displayRight !== null && displayRight >= 1 && (!isRole || displayRight <= opened);
  const resolvedInkPage =
    activeInkPage === displayLeft && leftOpened && displayLeft !== null
      ? displayLeft
      : activeInkPage === displayRight && rightOpened && displayRight !== null
        ? displayRight
        : rightOpened && displayRight !== null
          ? displayRight
          : leftOpened && displayLeft !== null
            ? displayLeft
            : limitBookPage(page, opened, isRole);
  const physicalInkPage = sourcePage(resolvedInkPage);
  const resolvedInkKey = `${pageKind}_${physicalInkPage}`;
  const pageIsCleared =
    (clearedTick[resolvedInkPage] ?? 0) > 0 &&
    (app.readerNotes?.strokesFor?.(physicalInkPage)?.length ?? 0) === 0 &&
    eraseProgress === 0;

  const handleLeftPress = () => {
    if (displayLeft === null || penDrawingActive) return;
    if (displayLeft === 0) {
      selectPage(0);
      return;
    }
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
  };

  const handleRightPress = () => {
    if (displayRight === null || penDrawingActive) return;
    if (displayRight === 0) {
      selectPage(1);
      return;
    }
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
  };

  const handlePencilActivate = (touchedPage: number) => {
    setActiveInkPage(touchedPage);
    if (nativePencilAvailable) {
      app.setPencilToolPickerVisible?.(true);
    } else if (isRole && Platform.OS !== 'ios' && !penBarOpen) {
      app.setReaderPenOpen?.(true);
    }
  };

  const handleClearActivePage = () => {
    setEraseProgress(0);
    setClearedTick((prev) => ({ ...prev, [resolvedInkPage]: (prev[resolvedInkPage] ?? 0) + 1 }));
    app.readerNotes?.clearPageStrokes?.(physicalInkPage);
    void PencilKitBridge.clearPage(
      app.pencilSessionKey ?? 'default',
      app.pencilRoleKey ?? 'default',
      resolvedInkKey,
    );
  };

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
      <GestureDetector gesture={Gesture.Simultaneous(pinch, swipe, spreadDoubleTap)}>
        <Animated.View style={[StyleSheet.absoluteFill, stageDragStyle]}>
          {/* 余页堆与中缝渐变 */}
          <BookStacksAndSpine
            metrics={metrics}
            pair={{ left: displayLeft, right: displayRight }}
            pageCount={pageCount}
            opened={opened}
            isRole={isRole}
            hasCover={effectiveHasCover}
            palette={palette}
          />

          {/* 左页（奇数对开左页为偶数页，page 1 时左边为合页空白底板） */}
          <Pressable
            testID="book-page-left"
            accessibilityRole="button"
            accessibilityLabel={displayLeft === null ? '空白左页' : displayLeft === 0 ? '封面' : `第 ${displayLeft} 页`}
            disabled={displayLeft === null}
            delayLongPress={250}
            onLongPress={() => {
              if (displayLeft !== null && displayLeft >= 1) handleUnsealPage(displayLeft);
            }}
            onPress={handleLeftPress}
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
              interactive={flip === null}
              penDrawing={penDrawingActive}
              eraseProgress={displayLeft === resolvedInkPage ? eraseProgress : 0}
              pageWidth={metrics.pageWidth}
              pageHeight={metrics.pageHeight}
              onPagePress={handleLeftPress}
              onPencilTouch={() => {
                if (displayLeft !== null) handlePencilActivate(displayLeft);
              }}
              onStrokeActivity={(pNum) => setActiveInkPage(pNum)}
            />
          </Pressable>

          {/* 右页 */}
          <Pressable
            testID="book-page-right"
            accessibilityRole="button"
            accessibilityLabel={displayRight === null ? '空白右页' : displayRight === 0 ? '封面' : `第 ${displayRight} 页`}
            disabled={displayRight === null}
            delayLongPress={250}
            onLongPress={() => {
              if (displayRight !== null && displayRight >= 1) handleUnsealPage(displayRight);
            }}
            onPress={handleRightPress}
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
              interactive={flip === null}
              penDrawing={penDrawingActive}
              eraseProgress={displayRight === resolvedInkPage ? eraseProgress : 0}
              pageWidth={metrics.pageWidth}
              pageHeight={metrics.pageHeight}
              onPagePress={handleRightPress}
              onPencilTouch={() => {
                if (displayRight !== null) handlePencilActivate(displayRight);
              }}
              onStrokeActivity={(pNum) => setActiveInkPage(pNum)}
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

      {/* 右上角控制区：角色本含手写笔、全屏放大与退出书页 */}
      <View testID="book-top-right-bar" style={[styles.topRightBar, { top: closeTop, right: 36 + insets.right }]}>
        {isRole ? (
          <>
            {effectivePage >= 1 && (Platform.OS !== 'ios' || nativePencilAvailable) ? <ActionPressable
              testID="book-pen-btn"
              {...toggleButtonA11y(penBarOpen)}
              accessibilityLabel={penBarOpen ? '收起手写笔工具' : '打开手写笔工具'}
              hitSlop={6}
              onPress={() => {
                playSfx('tap');
                const next = !penBarOpen;
                if (!nativePencilAvailable) app.setReaderPenOpen?.(next);
                if (nativePencilAvailable) {
                  app.setPencilToolPickerVisible?.(next);
                } else if (next && (app.readerNotes?.tool ?? 'off') === 'off') {
                  app.readerNotes?.selectTool?.('pen');
                }
              }}
            >
              <GlassSurface
                borderRadius={20}
                tintColor={penBarOpen ? designAlpha(palette.brass, 0.22) : undefined}
                style={[
                  styles.toolIconPill,
                  penBarOpen ? { borderColor: designAlpha(palette.brass, 0.55), borderWidth: 1 } : null,
                ]}
              >
                <AppIcon name="pen" size={16} color={penBarOpen ? palette.brass : palette.ink2} />
              </GlassSurface>
            </ActionPressable> : null}
            {effectivePage >= 1 && onZoomPage ? (
              <ActionPressable
                testID="book-zoom-btn"
                accessibilityRole="button"
                accessibilityLabel={`全屏放大第 ${resolvedInkPage} 页`}
                hitSlop={6}
                onPress={() => {
                  playSfx('tap');
                  onZoomPage(resolvedInkPage);
                }}
              >
                <GlassSurface borderRadius={20} style={styles.toolIconPill}>
                  <AppIcon name="full" size={16} color={palette.ink2} />
                </GlassSurface>
              </ActionPressable>
            ) : null}
          </>
        ) : null}
        <ActionPressable
          testID="book-exit-btn"
          accessibilityRole="button"
          accessibilityLabel="退出书页"
          hitSlop={6}
          onPress={onExit}
        >
          <GlassSurface borderRadius={20} style={styles.closeBtnPill}>
            <Text style={[styles.closeBtnText, { color: palette.ink2 }]}>退出书页</Text>
          </GlassSurface>
        </ActionPressable>
      </View>

      {/* 书本模式手写辅助栏（原生端提供撤销/重做/长按清空；非原生端提供完整 PensBar） */}
      {isRole && effectivePage >= 1 && penBarOpen && Platform.OS !== 'ios' ? (
        nativePencilAvailable ? (
          <View style={[styles.bookNativeBarWrap, { top: closeTop, left: 36 + insets.left }]}>
            <GlassSurface borderRadius={20} style={styles.bookNativeBarGlass}>
              <View style={styles.bookNativeBarInner}>
                {leftOpened && rightOpened && displayLeft !== null && displayRight !== null ? (
                  <ActionPressable
                    testID="book-ink-target-btn"
                    accessibilityRole="button"
                    accessibilityLabel={`当前撤销与清空目标为第 ${resolvedInkPage} 页，点击切换左右页`}
                    hitSlop={8}
                    onPress={() => {
                      playSfx('tap');
                      setActiveInkPage(resolvedInkPage === displayLeft ? displayRight : displayLeft);
                    }}
                    style={[styles.bookPageBadge, { borderColor: palette.line }]}
                  >
                    <Text style={[styles.bookPageBadgeText, { color: palette.brass }, FONT.tabularNums]}>
                      第 {resolvedInkPage} 页
                    </Text>
                  </ActionPressable>
                ) : (
                  <Text style={[styles.bookPageBadgeText, { color: palette.ink3 }, FONT.tabularNums]}>
                    第 {resolvedInkPage} 页
                  </Text>
                )}
                <ActionPressable
                  testID="book-native-undo"
                  accessibilityRole="button"
                  accessibilityLabel={`撤销第 ${resolvedInkPage} 页笔画`}
                  hitSlop={8}
                  onPress={() => {
                    playSfx('tap');
                    void PencilKitBridge.undo(resolvedInkKey);
                  }}
                  style={styles.bookMiniIconHit}
                >
                  <AppIcon name="undo" size={16} color={palette.ink2} />
                </ActionPressable>
                <ActionPressable
                  testID="book-native-redo"
                  accessibilityRole="button"
                  accessibilityLabel={`重做第 ${resolvedInkPage} 页笔画`}
                  hitSlop={8}
                  onPress={() => {
                    playSfx('tap');
                    void PencilKitBridge.redo(resolvedInkKey);
                  }}
                  style={styles.bookMiniIconHit}
                >
                  <AppIcon name="redo" size={16} color={palette.ink2} />
                </ActionPressable>
                <HoldButton
                  testID="book-clear-ink-hold"
                  variant="warn"
                  durationMs={1100}
                  height={32}
                  borderRadius={16}
                  label="清空本页"
                  doneLabel="已清空"
                  doneFillHidden
                  isDone={pageIsCleared}
                  onProgress={setEraseProgress}
                  onComplete={handleClearActivePage}
                  hitSlop={6}
                  style={{ paddingLeft: 12, paddingRight: 12 }}
                  textStyle={{ fontSize: 12 }}
                />
              </View>
            </GlassSurface>
          </View>
        ) : (
          <View style={[styles.bookPensWrap, { top: closeTop + 12, left: 24 + insets.left }]}>
            <PensBar
              pageNum={resolvedInkPage}
              inkPage={physicalInkPage}
              pageKey={resolvedInkKey}
              testIdPrefix="book-pen"
              onStartDrawing={() =>
                setClearedTick((prev) => ({ ...prev, [resolvedInkPage]: 0 }))
              }
            />
            <View style={styles.bookClearWrap}>
              <HoldButton
                testID="book-clear-ink-hold"
                variant="warn"
                durationMs={1200}
                height={40}
                borderRadius={999}
                label={`清空第 ${resolvedInkPage} 页`}
                doneLabel="已清空"
                doneFillHidden
                isDone={pageIsCleared}
                onProgress={setEraseProgress}
                onComplete={handleClearActivePage}
                leading={<AppIcon name="trash" size={14} color={pageIsCleared ? palette.ink3 : palette.warn} />}
                style={{ paddingLeft: 12, paddingRight: SPACE[4] }}
                textStyle={{ fontSize: 12 }}
              />
            </View>
          </View>
        )
      ) : null}

      {/* 角色本阶段一键批量拆封入口（位于书页底部与页点条之间的预留带内，不越过停读边界） */}
      {hasStageUnsealBar && stageUnsealInfo ? (
        <View
          testID="book-stage-unseal-row"
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            left: metrics.barX,
            top: metrics.stageUnsealTop,
            width: metrics.barWidth,
            height: metrics.stageUnsealHeight,
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 46,
          }}
        >
          {!stageUnsealInfo.completed ? (
            <ActionPressable
              testID="book-stage-unseal-btn"
              accessibilityRole="button"
              accessibilityLabel={`一键拆封本阶段（至第 ${stageUnsealInfo.displayEndPage} 页）`}
              onPress={() => {
                playSfx('tap');
                void app.openCurrentStage();
              }}
              style={{
                paddingVertical: 9,
                paddingHorizontal: 20,
                borderRadius: 999,
                backgroundColor: palette.brass,
              }}
            >
              <Text style={{ fontFamily: FONT.serif, fontWeight: '600', fontSize: 15, color: palette.deep }}>
                {`一键拆封本阶段（至第 ${stageUnsealInfo.displayEndPage} 页）`}
              </Text>
            </ActionPressable>
          ) : (
            <Animated.View
              testID="book-stage-completed-badge"
              pointerEvents="none"
              style={[
                {
                  paddingVertical: 6,
                  paddingHorizontal: 14,
                  borderRadius: 999,
                  backgroundColor: designAlpha(palette.deep, 0.82),
                  borderWidth: 1,
                  borderColor: designAlpha(palette.brass, 0.35),
                },
                completedBannerStyle,
              ]}
            >
              <Text style={{ fontFamily: FONT.serif, fontSize: 13, color: palette.ink2 }}>
                本阶段已拆完
              </Text>
            </Animated.View>
          )}
        </View>
      ) : null}

      {/* 底部 600x52 液态玻璃页点拖拽条 + 悬浮页码 #tip */}
      <GestureDetector gesture={dotsGesture}>
        <View
          testID="book-dot-bar"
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
            page={effectivePage}
            pageCount={pageCount}
            opened={opened}
            isRole={isRole}
            hasCover={effectiveHasCover}
            palette={palette}
            shakeX={shakeX}
          />
          <Animated.View
            testID="book-scrub-tip"
            pointerEvents="none"
            style={[
              styles.tipWrap,
              {
                top: metrics.tipTopOffset,
                left: metrics.dotCenterX(effectivePage, pageCount, minDotPage) - 36,
              },
              tipStyle,
            ]}
          >
            <Text style={[styles.tipText, { color: palette.brassHi, fontSize: effectivePage === 0 ? Math.max(15, 18 * s) : Math.max(20, 26 * s) }]}>
              {effectivePage === 0 ? '封面' : effectivePage}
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
    gap: 12,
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
  topRightBar: {
    position: 'absolute',
    right: 36,
    zIndex: 50,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolIconPill: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnPill: {
    height: 40,
    paddingHorizontal: SPACE[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '500',
    flexShrink: 0,
  },
  bookNativeBarWrap: {
    position: 'absolute',
    zIndex: 50,
  },
  bookNativeBarGlass: {
    height: 40,
    paddingHorizontal: SPACE[2],
    justifyContent: 'center',
  },
  bookNativeBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bookPageBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  bookPageBadgeText: {
    fontSize: 12,
    fontWeight: '500',
  },
  bookMiniIconHit: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookPensWrap: {
    position: 'absolute',
    zIndex: 50,
    alignItems: 'flex-start',
  },
  bookClearWrap: {
    marginTop: SPACE[2],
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
