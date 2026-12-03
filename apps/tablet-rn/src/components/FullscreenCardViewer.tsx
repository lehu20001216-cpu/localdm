import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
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
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { NightFilterImage } from './NightFilterImage';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAndroidBack } from './androidSystemUi';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import type { ClueCard } from '../data/models';
import { cardImageSource, isCardFaceVisible } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';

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
 * 共用全屏线索看图器：支持缩放、平移、长按/按键翻面、夜间滤镜、Android 返回键关闭，
 * 以及多张线索卡左右连看与看卡回执上报。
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
  const { width: winW } = useWindowDimensions();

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

  useEffect(() => {
    setIndex(clampIndex(initialIndex, gallery.length));
  }, [initialIndex, gallery.length, card?.cardId]);

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const presentation = useSharedValue(0);
  const closingRef = useRef(false);

  const onCardViewedRef = useRef(onCardViewed);
  onCardViewedRef.current = onCardViewed;

  useEffect(() => {
    presentation.value = withTiming(1, { duration: 260, easing: MOTION.easeIos });
  }, [presentation]);

  useEffect(() => {
    app.toggleImmersive(true);
    return () => app.toggleImmersive(false);
  }, [app]);

  useEffect(() => {
    scale.value = 1;
    savedScale.value = 1;
    tx.value = 0;
    ty.value = 0;
    if (activeCard) {
      onCardViewedRef.current?.(activeCard.cardId);
    }
  }, [activeCard?.cardId, scale, savedScale, tx, ty]);

  const closeViewer = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    presentation.value = withTiming(0, { duration: 190, easing: MOTION.easeIos }, (finished) => {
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
    transform: [{ scale: 0.94 + presentation.value * 0.06 }],
  }));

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
      } else if (hasMultiple && Math.abs(e.translationX) > Math.abs(e.translationY)) {
        tx.value = e.translationX * 0.45;
        ty.value = 0;
      } else {
        ty.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (scale.value > 1.05) return;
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
    .onEnd((_event, success) => {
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

  if (!activeCard) return null;

  const isSingleSideCover = Boolean(!isCardFaceVisible(activeCard, showBack));
  const src = isSingleSideCover
    ? null
    : resolveImageSource(
        cardImageSource(app, activeCard.cardId, activeCard.hasBack && showBack ? 'back' : 'front'),
      );
  const topOffset = Math.max(20, insets.top + 12);

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={closeViewer}
    >
      <GestureHandlerRootView style={styles.modalRoot}>
        <Animated.View style={[styles.viewerRoot, presentationStyle]}>
      <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(longPress, tap))}>
        <Animated.View style={[styles.viewerStage, imgStyle]}>
          {isSingleSideCover ? (
            <View style={{ width: '78%', aspectRatio: 0.68, maxHeight: '76%' }}>
              <SingleSideCardCover card={activeCard} />
            </View>
          ) : (
            <NightFilterImage
              source={src}
              nightMode={app.night}
              contentFit="contain"
              style={styles.viewerImg}
            />
          )}
        </Animated.View>
      </GestureDetector>

      <Animated.View style={[styles.topBar, { top: topOffset }, closeStyle]}>
        <View style={styles.topLeft}>
          <GlassSurface borderRadius={18} style={styles.titlePill}>
            <Text style={[styles.titleText, { color: palette.ink }]} numberOfLines={1}>
              {activeCard.displayName}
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
              accessibilityLabel={`去线索页 ${activeCard.displayName}`}
              onPress={() => onJumpToCard(activeCard.cardId)}
            >
              <GlassSurface borderRadius={18} style={styles.viewerCloseGlass}>
                <AppIcon name="cards" size={17} color={palette.ink} />
              </GlassSurface>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              !activeCard.hasBack
                ? (showBack ? '合上卡背' : '翻面')
                : showBack
                  ? '看正面'
                  : '翻面'
            }
            onPress={triggerFlip}
          >
            <GlassSurface borderRadius={18} style={styles.flipBtn}>
              <AppIcon name="flip" size={16} color={palette.ink} />
              <Text style={[styles.flipText, { color: palette.ink }]}>
                {!activeCard.hasBack
                  ? (showBack ? '合上卡背' : '翻面')
                  : showBack
                    ? '正面'
                    : '背面'}
              </Text>
            </GlassSurface>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭看图"
            onPress={closeViewer}
          >
            <GlassSurface borderRadius={18} style={styles.viewerCloseGlass}>
              <AppIcon name="x" size={18} color={palette.ink} />
            </GlassSurface>
          </Pressable>
        </View>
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
    backgroundColor: 'rgba(10, 4, 6, 0.96)',
    zIndex: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerStage: {
    width: '90%',
    height: '84%',
  },
  viewerImg: {
    width: '100%',
    height: '100%',
  },
  topBar: {
    position: 'absolute',
    left: 20,
    right: 20,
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
    height: 36,
    paddingHorizontal: 14,
    justifyContent: 'center',
    maxWidth: 260,
  },
  titleText: {
    fontSize: 13,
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
  topRight: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  flipBtn: {
    height: 36,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  flipText: {
    fontSize: 13,
    fontWeight: '500',
  },
  viewerCloseGlass: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
