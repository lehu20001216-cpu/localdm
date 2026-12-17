import { ActionPressable } from './ActionPressable';
import { hitArea } from '../theme/touch';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import React, { useEffect, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from './AppIcon';
import { mixHex, withAlpha } from './chatPalette';
import { GlassSurface } from './GlassSurface';
import { WebDialogContainer } from './WebDialogContainer';
import { NightFilterImage } from './NightFilterImage';
import { usePresentedCard } from './usePresentedCard';
import { SegmentedControl } from './SegmentedControl';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import type { ClueCard } from '../data/models';
import { cardThumbImageSource, isCardFaceVisible } from '../data/pageImages';
import { safeWithDelay, useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';
import { playSfx } from '../utils/sfx';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

export interface ChatFanGalleryOverlayProps {
  visible: boolean;
  cards: readonly ClueCard[];
  initialSides?: ReadonlyMap<string, 'front' | 'back'>;
  /** 可选受控正反面状态（用于展示自动翻面时序）。 */
  side?: 'front' | 'back';
  onChangeSide?: (side: 'front' | 'back') => void;
  title?: string;
  onClose: () => void;
}

const EASE_GALLERY_FLIP = EASE.flip3d;

function GalleryCard({
  card,
  index,
  side,
  width,
  height,
  onToggleSide,
  visible,
  presentation,
}: {
  visible: boolean;
  presentation: SharedValue<number>;
  card: ClueCard;
  index: number;
  side: 'front' | 'back';
  width: number;
  height: number;
  onToggleSide: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const flipDeg = useSharedValue(side === 'back' ? 180 : 0);

  useEffect(() => {
    const target = side === 'back' ? 180 : 0;
    if (reducedMotion) {
      flipDeg.value = target;
      return;
    }
    const anim = withTiming(target, timing('common.flip3d720'));
    flipDeg.value = index > 0 ? safeWithDelay(index * APP_MOTION.stagger.duration, anim) : anim;
  }, [flipDeg, index, reducedMotion, side]);

  const frontStyle = useAnimatedStyle(() => {
    const opacity = interpolate(flipDeg.value, [88, 92], [1, 0], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ perspective: 1600 }, { rotateY: `${flipDeg.value}deg` }],
    };
  });

  const backStyle = useAnimatedStyle(() => {
    const opacity = interpolate(flipDeg.value, [88, 92], [0, 1], Extrapolation.CLAMP);
    return {
      opacity,
      transform: [{ perspective: 1600 }, { rotateY: `${flipDeg.value + 180}deg` }],
    };
  });

  const frontImg = resolveImageSource(cardThumbImageSource(app, card.cardId, 'front'));
  const backImg = card.hasBack ? resolveImageSource(cardThumbImageSource(app, card.cardId, 'back')) : frontImg;
  const faceEvents = usePresentedCard(card.cardId, visible && side === 'back',
    id => void app.inspectCard(id, 'chat'), presentation, flipDeg, 180);
  const numStr = String(index + 1).padStart(2, '0');
  const lineWidths: readonly number[] = [0.78, 0.92, 0.84, 0.62];

  const renderAbstractFace = (face: 'front' | 'back') => {
    const isBack = face === 'back';
    const ink = isBack ? COLORS.night.ink : palette.paperInk;
    return (
      <View
        style={[
          styles.innerFrame,
          {
            borderWidth: isBack ? 1 : 1.5,
            borderColor: isBack ? designAlpha(COLORS.night.brass, 0.30) : withAlpha(palette.paperInk, 0.48),
          },
        ]}
      >
        <Text
          style={[
            styles.gnum,
            { color: ink, fontFamily: FONT.serif },
            FONT.tabularNums,
          ]}
        >
          {numStr}
        </Text>
        <View style={styles.glines}>
          <View
            style={[
              styles.glineHead,
              {
                backgroundColor: isBack ? designAlpha(COLORS.night.brass, 0.42) : withAlpha(palette.paperInk, 0.46),
              },
            ]}
          />
          {lineWidths.map((ratio, idx) => (
            <View
              key={idx}
              style={[
                styles.glineBody,
                {
                  width: `${Math.round(ratio * 100)}%`,
                  backgroundColor: isBack ? designAlpha(COLORS.night.ink, 0.16) : withAlpha(palette.paperInk, 0.20),
                },
              ]}
            />
          ))}
        </View>
        <Text style={[styles.gtag, { color: ink, fontFamily: FONT.sans }]}>
          {card.displayName} · {isBack ? '反面' : '正面'}
        </Text>
      </View>
    );
  };

  const renderRealOrAbstract = (face: 'front' | 'back', imgSrc: ReturnType<typeof resolveImageSource>) => {
    if (!imgSrc) return renderAbstractFace(face);
    if (face === 'front' && !isCardFaceVisible(card, false)) {
      return <SingleSideCardCover card={card} />;
    }
    if (face === 'back' && !isCardFaceVisible(card, true)) {
      return <SingleSideCardCover card={card} />;
    }
    return (
      <View style={[styles.innerFrame, { borderWidth: 1, borderColor: face === 'back' ? designAlpha(COLORS.night.brass, 0.30) : withAlpha(palette.paperInk, 0.35), padding: 0, overflow: 'hidden' }]}>
        <NightFilterImage {...(face === 'back' ? faceEvents : {})} source={imgSrc} nightMode={app.night} contentFit="contain" style={StyleSheet.absoluteFill} />
      </View>
    );
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`翻看 ${card.displayName}`}
      onPress={onToggleSide}
      style={[styles.gcardWrap, { width, height }]}
    >
      <Animated.View
        pointerEvents={side === 'front' ? 'auto' : 'none'}
        style={[
          styles.gface,
          {
            backgroundColor: palette.paper,
            borderColor: withAlpha(palette.paperInk, 0.22),
          },
          Platform.OS === 'web'
            ? ({ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' } as unknown as ViewStyle)
            : null,
          frontStyle,
        ]}
      >
        {renderRealOrAbstract('front', frontImg)}
      </Animated.View>

      <Animated.View
        pointerEvents={side === 'back' ? 'auto' : 'none'}
        style={[
          styles.gface,
          {
            backgroundColor: APP_COLORS.nightPanel,
            borderColor: designAlpha(COLORS.night.brass, 0.42),
          },
          Platform.OS === 'web'
            ? ({
                backgroundImage: `linear-gradient(160deg, ${APP_COLORS.nightHigh}, ${APP_COLORS.nightBg})`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
              } as unknown as ViewStyle)
            : null,
          backStyle,
        ]}
      >
        {renderRealOrAbstract('back', backImg)}
      </Animated.View>
    </Pressable>
  );
}

export function ChatFanGalleryOverlay({
  visible,
  cards,
  side: controlledSide,
  onChangeSide,
  title,
  onClose,
}: ChatFanGalleryOverlayProps) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width, height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const [internalSide, setInternalSide] = useState<'front' | 'back'>('front');
  const [pageIndex, setPageIndex] = useState(0);

  const openProg = useSharedValue(visible ? 1 : 0);
  const bgOpacity = useSharedValue(visible ? 1 : 0);

  const activeSide = controlledSide ?? internalSide;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      setPageIndex(0);
      if (!controlledSide) setInternalSide('front');
      if (reducedMotion) {
        openProg.value = 1;
        bgOpacity.value = 1;
      } else {
        openProg.value = withTiming(1, timing('common.tab550'));
        bgOpacity.value = withTiming(1, timing('common.settle450'));
      }
    } else if (mounted) {
      if (reducedMotion) {
        openProg.value = 0;
        bgOpacity.value = 0;
        setMounted(false);
        return;
      }
      openProg.value = withTiming(0, APP_MOTION.chromeFade);
      bgOpacity.value = withTiming(0, APP_MOTION.chromeFade);
      const timer = setTimeout(() => setMounted(false), 380);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [app, bgOpacity, cards, controlledSide, mounted, openProg, reducedMotion, visible]);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: bgOpacity.value,
  }));

  const rowStyle = useAnimatedStyle(() => {
    const ty = interpolate(openProg.value, [0, 1], [28, 0], Extrapolation.CLAMP);
    const sc = interpolate(openProg.value, [0, 1], [0.86, 1], Extrapolation.CLAMP);
    return {
      opacity: bgOpacity.value,
      transform: [{ translateY: ty }, { scale: sc }],
    };
  });

  if (!mounted || cards.length === 0) return null;

  const pageCount = Math.max(1, Math.ceil(cards.length / 3));
  const safePage = Math.min(pageIndex, pageCount - 1);
  const pageCards = cards.slice(safePage * 3, safePage * 3 + 3);
  const gap = width >= 900 ? 30 : 14;
  const sideInset = width >= 900 ? 44 : 20;
  const maxCardW = (width - sideInset * 2 - gap * Math.max(0, pageCards.length - 1)) / Math.max(1, pageCards.length);
  const cardW = Math.min(270, Math.floor(maxCardW));
  const cardH = Math.min(380, Math.round((cardW / 270) * 380));

  const setSide = (next: 'front' | 'back') => {
    playSfx('tap');
    if (onChangeSide) onChangeSide(next);
    else setInternalSide(next);
  };

  const handleClose = () => {
    playSfx('tap');
    onClose();
  };

  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS}
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <WebDialogContainer
        visible={mounted}
        onClose={handleClose}
        accessibilityLabel={title ?? `公开线索 · ${cards.length} 张`}
        style={styles.root}
        pointerEvents="box-none"
      >
        <Animated.View
          pointerEvents="auto"
          style={[
            StyleSheet.absoluteFill,
            styles.backdrop,
            { backgroundColor: mixHex(palette.deep, 0.82, palette.bg) },
            Platform.OS === 'web'
              ? ({
                  backgroundColor: withAlpha(palette.deep, 0.82),
                  backdropFilter: 'blur(22px)',
                  WebkitBackdropFilter: 'blur(22px)',
                } as unknown as ViewStyle)
              : { backgroundColor: withAlpha(palette.deep, 0.88) },
            backdropStyle,
          ]}
        />

        <Animated.View
          pointerEvents="box-none"
          style={[styles.gtop, { left: sideInset, right: sideInset }, backdropStyle]}
        >
          <GlassSurface borderRadius={999} style={styles.gpill}>
            <View style={styles.gpillInner}>
              <Text style={[styles.gpillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                {title ?? `公开线索 · ${cards.length} 张`}
              </Text>
              {pageCount > 1 ? (
                <Text style={[styles.gpillPage, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
                  {`${safePage + 1}/${pageCount}`}
                </Text>
              ) : null}
            </View>
          </GlassSurface>

          <View style={styles.centerSeg}>
            <SegmentedControl<'front' | 'back'>
              options={[
                { value: 'front', label: '正面' },
                { value: 'back', label: '反面' },
              ]}
              value={activeSide}
              onChange={setSide}
              testIdPrefix="t6s4-face"
            />
          </View>

          <ActionPressable
            hitSlop={hitArea(40)}
            accessibilityRole="button"
            accessibilityLabel="关闭线索画廊"
            testID="t6s4-close"
            onPress={handleClose}
          >
            <GlassSurface borderRadius={20} style={styles.gclose}>
              <View style={styles.gcloseInner}>
                <AppIcon name="x" size={16} strokeWidth={1.7} color={palette.ink2} />
              </View>
            </GlassSurface>
          </ActionPressable>
        </Animated.View>

        <View style={[styles.centerStage, { minHeight: height }]} pointerEvents="box-none">
          <Animated.View style={[styles.grow, { gap }, rowStyle]}>
            {pageCards.map((card, i) => (
              <GalleryCard
                key={card.cardId}
                card={card}
                index={i}
                side={activeSide}
                visible={visible}
                presentation={openProg}
                width={cardW}
                height={cardH}
                onToggleSide={() => setSide(activeSide === 'back' ? 'front' : 'back')}
              />
            ))}
          </Animated.View>
        </View>
      </WebDialogContainer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  backdrop: {
    position: 'absolute',
  },
  gtop: {
    position: 'absolute',
    top: 36,
    zIndex: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gpill: {
    height: 40,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  gpillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  gpillText: {
    fontSize: 13,
  },
  gpillPage: {
    fontSize: 12,
  },
  centerSeg: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gclose: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gcloseInner: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gcardWrap: {
    position: 'relative',
  },
  gface: {
    position: 'absolute',
    inset: 0,
    borderRadius: 16,
    borderWidth: 1,
    padding: SPACE[6],
    shadowColor: APP_COLORS.black,
    shadowOffset: { width: 0, height: 28 },
    shadowOpacity: 0.78,
    shadowRadius: 27,
    elevation: 16,
  },
  innerFrame: {
    flex: 1,
    borderRadius: 8,
    padding: 20,
    flexDirection: 'column',
  },
  gnum: {
    fontSize: 28,
    fontWeight: '300',
    lineHeight: 28,
    opacity: 0.55,
    marginBottom: 16,
  },
  glines: {
    flexDirection: 'column',
  },
  glineHead: {
    height: 18,
    width: '48%',
    borderRadius: 4,
    marginBottom: SPACE[6],
  },
  glineBody: {
    height: 7,
    borderRadius: 4,
    marginBottom: 12,
  },
  gtag: {
    marginTop: 'auto',
    fontSize: 11,
    letterSpacing: 2.64,
    opacity: 0.6,
  },
});
