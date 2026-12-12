import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AbstractClueFace } from './AbstractClueFace';
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { NightFilterImage } from './NightFilterImage';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAndroidBack } from './androidSystemUi';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import type { ClueCard } from '../data/models';
import { cardFrontAspectRatio } from '../data/models';
import { formatCardDisplayTitle, clueCardBorderRadius } from '../utils/cardsLayout';
import { cardImageSource, isCardFaceVisible, prefetchCardImages } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { FONT, MOTION } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

export interface FullscreenCardViewerProps {
  card?: ClueCard;
  cards?: readonly ClueCard[];
  initialIndex?: number;
  initialSides?: ReadonlyMap<string, 'front' | 'back'>;
  onFlip?: (card: ClueCard) => void;
  onClose: () => void;
  onJumpToCard?: (cardId: string) => void;
  onCardViewed?: (cardId: string) => void;
}

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(length - 1, Math.max(0, Math.trunc(index)));
}

/**
 * 共用全屏线索看图器：支持缩放、平移、3D 翻面（单面卡翻出「单 面」约 1s 自动回弹）、夜间滤镜、
 * Android 返回键关闭，以及多张线索卡左右连看与看卡回执上报。
 */
export function FullscreenCardViewer({
  card,
  cards,
  initialIndex = 0,
  initialSides,
  onFlip,
  onClose,
  onJumpToCard,
  onCardViewed,
}: FullscreenCardViewerProps) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();

  const gallery = useMemo<readonly ClueCard[]>(() => {
    if (cards && cards.length > 0) return cards;
    return card ? [card] : [];
  }, [cards, card]);

  const [index, setIndex] = useState(() => clampIndex(initialIndex, gallery.length));
  const activeIdx = clampIndex(index, gallery.length);
  const activeCard = gallery[activeIdx];
  const [sideOverrides, setSideOverrides] = useState(initialSides);
  const localSide = activeCard ? sideOverrides?.get(activeCard.cardId) : undefined;
  const showBack = Boolean(activeCard && (
    localSide ? localSide === 'back' : app.cardView(activeCard.cardId).showBack
  ));
  const hasMultiple = gallery.length > 1;
  const canPrev = activeIdx > 0;
  const canNext = activeIdx < gallery.length - 1;

  const [pinching, setPinching] = useState(false);
  const [peekSingleBack, setPeekSingleBack] = useState(false);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setIndex(clampIndex(initialIndex, gallery.length));
  }, [initialIndex, gallery.length, card?.cardId]);

  useEffect(
    () => () => {
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
    },
    [],
  );

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);
  const hit = useSharedValue({ l: 0, t: 0, w: 0, h: 0 });
  const presentation = useSharedValue(0);
  const flipTarget = activeCard && !activeCard.hasBack
    ? peekSingleBack ? 1 : 0
    : showBack ? 1 : 0;
  const flipVal = useSharedValue(flipTarget);
  const closingRef = useRef(false);

  const onCardViewedRef = useRef(onCardViewed);
  onCardViewedRef.current = onCardViewed;

  useEffect(() => {
    presentation.value = withTiming(1, APP_MOTION.drawerSettle);
  }, [presentation]);

  useEffect(() => {
    flipVal.value = withTiming(flipTarget, APP_MOTION.flipSettle);
  }, [flipTarget, flipVal]);

  useEffect(() => {
    scale.value = 1;
    savedScale.value = 1;
    tx.value = 0;
    ty.value = 0;
    savedTx.value = 0;
    savedTy.value = 0;
    setPeekSingleBack(false);
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
    if (activeCard) {
      onCardViewedRef.current?.(activeCard.cardId);
    }
  }, [activeCard?.cardId, scale, savedScale, tx, ty, savedTx, savedTy]);

  useEffect(() => {
    if (!hasMultiple || typeof prefetchCardImages !== 'function') return;
    const neighbors: Array<{ cardId: string; side?: 'front' | 'back' }> = [];
    if (canPrev && gallery[activeIdx - 1]) {
      neighbors.push({ cardId: gallery[activeIdx - 1]!.cardId, side: 'front' });
    }
    if (canNext && gallery[activeIdx + 1]) {
      neighbors.push({ cardId: gallery[activeIdx + 1]!.cardId, side: 'front' });
    }
    if (neighbors.length === 0) return;
    return prefetchCardImages(app, neighbors, { scope: 'viewer:cards', priority: 'high' });
  }, [activeIdx, app, app.online, app.networkImageVersion, canNext, canPrev, gallery, hasMultiple]);

  const closeViewer = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    playSfx('tap');
    presentation.value = withTiming(0, timing('common.settle200'), (finished) => {
      if (finished) runOnJS(onClose)();
    });
  };

  useAndroidBack(90, true, () => {
    closeViewer();
    return true;
  });

  const stepCard = (delta: number) => {
    if (!hasMultiple) return;
    const next = clampIndex(activeIdx + delta, gallery.length);
    if (next !== activeIdx) {
      setIndex(next);
    }
  };

  const triggerFlip = () => {
    if (!activeCard) return;
    playSfx('tap');
    const faceVisible = isCardFaceVisible(activeCard, showBack);
    if (!activeCard.hasBack && faceVisible) {
      if (peekSingleBack) return;
      setPeekSingleBack(true);
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
      peekTimerRef.current = setTimeout(() => {
        peekTimerRef.current = null;
        setPeekSingleBack(false);
      }, 1500);
      return;
    }
    if (onFlip) {
      onFlip(activeCard);
      return;
    }
    if (sideOverrides) {
      setSideOverrides(new Map(sideOverrides).set(activeCard.cardId, showBack ? 'front' : 'back'));
    }
    void app.recordCardView(activeCard.cardId, { showBack: !showBack });
  };

  const closeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(scale.value, [1.05, 1.2], [1, 0], Extrapolation.CLAMP),
    pointerEvents: scale.value > 1.05 ? 'none' : 'auto',
  }));

  const presentationStyle = useAnimatedStyle(() => ({
    opacity: presentation.value,
    transform: [{ scale: 0.92 + presentation.value * 0.08 }],
  }));

  const pinch = Gesture.Pinch()
    .onStart(() => {
      runOnJS(setPinching)(true);
    })
    .onUpdate((e) => {
      scale.value = Math.min(4, Math.max(1, savedScale.value * e.scale));
    })
    .onEnd(() => {
      runOnJS(setPinching)(false);
      savedScale.value = scale.value;
      if (scale.value <= 1.02) {
        scale.value = withSpring(1);
        savedScale.value = 1;
        tx.value = withSpring(0);
        ty.value = withSpring(0);
        savedTx.value = 0;
        savedTy.value = 0;
      }
    });

  const pan = Gesture.Pan()
    .onStart(() => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    })
    .onUpdate((e) => {
      if (scale.value > 1.05) {
        tx.value = savedTx.value + e.translationX;
        ty.value = savedTy.value + e.translationY;
      } else if (hasMultiple && Math.abs(e.translationX) > Math.abs(e.translationY)) {
        tx.value = e.translationX * 0.45;
        ty.value = 0;
      } else {
        ty.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (scale.value > 1.05) {
        savedTx.value = tx.value;
        savedTy.value = ty.value;
        return;
      }
      if (hasMultiple && Math.abs(e.translationX) > Math.abs(e.translationY)) {
        if ((e.translationX < -winW / 5 || e.velocityX < -500) && canNext) {
          runOnJS(stepCard)(1);
        } else if ((e.translationX > winW / 5 || e.velocityX > 500) && canPrev) {
          runOnJS(stepCard)(-1);
        }
        tx.value = withSpring(0);
        ty.value = withSpring(0);
        return;
      }
      if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) {
        runOnJS(closeViewer)();
        return;
      }
      ty.value = withSpring(0);
      tx.value = withSpring(0);
    });

  const longPress = Gesture.LongPress()
    .minDuration(420)
    .onStart(() => {
      runOnJS(triggerFlip)();
    });

  const tap = Gesture.Tap()
    .maxDuration(260)
    .maxDistance(10)
    .onEnd((event, success) => {
      if (!success) return;
      if (scale.value > 1.05) {
        savedScale.value = 1;
        savedTx.value = 0;
        savedTy.value = 0;
        scale.value = withTiming(1, APP_MOTION.revealSettle);
        tx.value = withTiming(0, APP_MOTION.revealSettle);
        ty.value = withTiming(0, APP_MOTION.revealSettle);
        return;
      }
      const h = hit.value;
      if (
        event.x >= h.l &&
        event.x <= h.l + h.w &&
        event.y >= h.t &&
        event.y <= h.t + h.h
      ) {
        runOnJS(triggerFlip)();
      } else {
        runOnJS(closeViewer)();
      }
    });

  const imgStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  const frontFlipStyle = useAnimatedStyle(() => {
    const rot = interpolate(flipVal.value, [0, 1], [0, 180]);
    return {
      opacity: flipVal.value < 0.5 ? 1 : 0,
      zIndex: flipVal.value < 0.5 ? 2 : 1,
      transform: [{ perspective: 1400 }, { rotateY: `${rot}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const backFlipStyle = useAnimatedStyle(() => {
    const rot = interpolate(flipVal.value, [0, 1], [180, 360]);
    return {
      opacity: flipVal.value >= 0.5 ? 1 : 0,
      zIndex: flipVal.value >= 0.5 ? 2 : 1,
      transform: [{ perspective: 1400 }, { rotateY: `${rot}deg` }],
      backfaceVisibility: 'hidden',
    };
  });

  const topOffset = Math.max(32, insets.top + 16);
  const bottomOffset = Math.max(28, insets.bottom + 18);
  const ratio = activeCard ? (cardFrontAspectRatio(activeCard) ?? 1.5) : 1.5;
  const maxStageW = Math.max(200, winW - 48);
  const maxStageH = Math.max(200, winH - (topOffset + 38 + 12) - (bottomOffset + 40 + 12));
  const cardW = Math.round(Math.min(maxStageW, maxStageH * ratio));
  const cardH = Math.round(cardW / ratio);

  useEffect(() => {
    hit.value = {
      l: (winW - cardW) / 2,
      t: (winH - cardH) / 2,
      w: cardW,
      h: cardH,
    };
  }, [winW, winH, cardW, cardH, hit]);

  if (!activeCard) return null;

  const isSingleSidePrivacyCover = !isCardFaceVisible(activeCard, showBack);
  const frontSrc = resolveImageSource(cardImageSource(app, activeCard.cardId, 'front'));
  const backSrc = activeCard.hasBack
    ? resolveImageSource(cardImageSource(app, activeCard.cardId, 'back'))
    : null;
  const activeSeen = app.cardView(activeCard.cardId).seen;
  const activeCardLabel = formatCardDisplayTitle(activeCard);

  const flipAccessibilityLabel = !activeCard.hasBack
    ? showBack
      ? '合上卡背'
      : '翻面'
    : showBack
      ? '看正面'
      : '翻面';

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={closeViewer}
    >
      <GestureHandlerRootView style={styles.modalRoot}>
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: 'transparent',
            },
          ]}
        />
        <Animated.View
          style={[styles.viewerRoot, presentationStyle]}
          onAccessibilityEscape={closeViewer}
          accessibilityActions={[
            { name: 'escape', label: '关闭看图' },
            { name: 'activate', label: flipAccessibilityLabel },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'escape') {
              closeViewer();
            } else if (event.nativeEvent.actionName === 'activate') {
              triggerFlip();
            }
          }}
        >

          <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(longPress, tap))}>
            <View style={styles.viewerStage}>
              <Animated.View style={imgStyle}>
              {isSingleSidePrivacyCover ? (
                <View style={{ width: cardW, height: cardH, borderRadius: clueCardBorderRadius(cardW), overflow: 'hidden' }}>
                  <SingleSideCardCover card={activeCard} />
                </View>
              ) : (
                <View style={{ width: cardW, height: cardH, position: 'relative' }}>
                  <Animated.View
                    style={[
                      styles.faceBox,
                      { borderRadius: clueCardBorderRadius(cardW) },
                      Platform.OS === 'web'
                        ? ({
                            boxShadow: `0 36px 80px -28px ${designAlpha(APP_COLORS.black, 0.85)}`,
                          } as unknown as Record<string, unknown>)
                        : null,
                      frontFlipStyle,
                    ]}
                  >
                    {frontSrc ? (
                      <NightFilterImage
                        source={frontSrc}
                        nightMode={app.night}
                        contentFit="contain"
                        style={StyleSheet.absoluteFill}
                      />
                    ) : (
                      <AbstractClueFace card={activeCard} back={false} fullscreen />
                    )}
                  </Animated.View>
                  <Animated.View
                    style={[
                      styles.faceBox,
                      { borderRadius: clueCardBorderRadius(cardW) },
                      Platform.OS === 'web'
                        ? ({
                            boxShadow: `0 36px 80px -28px ${designAlpha(APP_COLORS.black, 0.85)}`,
                          } as unknown as Record<string, unknown>)
                        : null,
                      backFlipStyle,
                    ]}
                  >
                    {!activeCard.hasBack ? (
                      <AbstractClueFace card={activeCard} back singleSideBack />
                    ) : backSrc ? (
                      <NightFilterImage
                        source={backSrc}
                        nightMode={app.night}
                        contentFit="contain"
                        style={StyleSheet.absoluteFill}
                      />
                    ) : (
                      <AbstractClueFace card={activeCard} back />
                    )}
                  </Animated.View>
                </View>
              )}
              </Animated.View>

              {pinching ? (
                <View pointerEvents="none" style={styles.pinchRingsOverlay}>
                  <View
                    style={[
                      styles.pinchRing,
                      { left: -42, top: -32, borderColor: `${palette.brass}88` },
                    ]}
                  />
                  <View
                    style={[
                      styles.pinchRing,
                      { left: 32, top: 24, borderColor: `${palette.brass}88` },
                    ]}
                  />
                </View>
              ) : null}
            </View>
          </GestureDetector>

          <Animated.View style={[styles.topBar, { top: topOffset }, closeStyle]}>
            <View style={styles.topLeft}>
              <GlassSurface borderRadius={19} style={styles.titlePill}>
                <Text style={[styles.titleText, { color: palette.ink, fontFamily: FONT.sans }]} numberOfLines={1}>
                  {activeCardLabel}
                </Text>
              </GlassSurface>
            </View>

            {hasMultiple ? (
              <GlassSurface borderRadius={20} style={styles.pagerPill}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="上一张"
                  disabled={!canPrev}
                  onPress={() => stepCard(-1)}
                  style={[styles.pagerBtn, !canPrev && styles.pagerBtnDisabled]}
                >
                  <AppIcon name="chevLeft" size={16} color={palette.ink} />
                </Pressable>
                <Text style={[styles.pagerText, { color: palette.ink }]}>
                  {activeIdx + 1} / {gallery.length}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="下一张"
                  disabled={!canNext}
                  onPress={() => stepCard(1)}
                  style={[styles.pagerBtn, !canNext && styles.pagerBtnDisabled]}
                >
                  <AppIcon name="chevRight" size={16} color={palette.ink} />
                </Pressable>
              </GlassSurface>
            ) : null}

            <View style={styles.topRight}>
              {onJumpToCard ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`去线索页 ${activeCardLabel}`}
                  onPress={() => onJumpToCard(activeCard.cardId)}
                >
                  <GlassSurface borderRadius={19} style={styles.viewerCloseGlass}>
                    <AppIcon name="cards" size={17} color={palette.ink} />
                  </GlassSurface>
                </Pressable>
              ) : null}
            </View>
          </Animated.View>

          <Animated.View style={[styles.bottomBar, { bottom: bottomOffset }, closeStyle]}>
            <Pressable
              testID="viewer-seen-btn"
              accessibilityRole="button"
              accessibilityLabel={activeSeen ? '取消已看过' : '标为已看过'}
              accessibilityState={{ selected: activeSeen }}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              onPress={() => {
                playSfx('tap');
                void app.toggleCardSeen(activeCard.cardId);
              }}
            >
              <GlassSurface borderRadius={20} style={styles.seenBtn}>
                <Text
                  style={[
                    styles.seenText,
                    {
                      color: activeSeen ? palette.brass : palette.ink,
                      fontFamily: FONT.sans,
                    },
                  ]}
                >
                  {activeSeen ? '取消已看过' : '标为已看过'}
                </Text>
              </GlassSurface>
            </Pressable>
          </Animated.View>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  viewerRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerStage: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  faceBox: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: APP_COLORS.black,
    shadowOpacity: 0.48,
    shadowRadius: 34,
    shadowOffset: { width: 0, height: 18 },
  },
  pinchRingsOverlay: {
    position: 'absolute',
    left: '50%',
    top: '50%',
  },
  pinchRing: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    backgroundColor: designAlpha(COLORS.night.brass, 0.14),
  },
  topBar: {
    position: 'absolute',
    left: 36,
    right: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  topLeft: {
    flex: 1,
    alignItems: 'flex-start',
  },
  titlePill: {
    height: 38,
    paddingHorizontal: 18,
    justifyContent: 'center',
    maxWidth: 260,
  },
  titleText: {
    fontSize: 14,
    fontWeight: '500',
  },
  pagerPill: {
    height: 38,
    paddingHorizontal: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pagerBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagerBtnDisabled: {
    opacity: 0.32,
  },
  pagerText: {
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 6,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seenBtn: {
    height: 40,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seenText: {
    fontSize: 14,
    fontWeight: '500',
  },
  topRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  flipBtn: {
    height: 38,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  flipText: {
    fontSize: 13,
    fontWeight: '500',
  },
  viewerCloseGlass: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
