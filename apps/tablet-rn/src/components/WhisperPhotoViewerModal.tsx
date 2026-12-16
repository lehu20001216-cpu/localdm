import { ActionPressable } from './ActionPressable';
import { hitArea } from '../theme/touch';
import { SPACE } from '../theme/design';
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
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from './AppIcon';
import { mixHex, withAlpha } from './chatPalette';
import type { PhotoViewerOpenRequest } from './ChatMessageBlocks';
import { GlassSurface } from './GlassSurface';
import { WebDialogContainer } from './WebDialogContainer';
import { WEB_NON_FOCUSABLE_PROPS } from './webAria';
import { NightFilterImage } from './NightFilterImage';
import { usePresentedCard } from './usePresentedCard';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardImageSource, isCardFaceVisible } from '../data/pageImages';
import { safeWithDelay, useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';
import { playSfx } from '../utils/sfx';
import { EASE, timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

const EASE_FLIP_OPEN = EASE.soft;
const EASE_FLIP_CLOSE = EASE.goBack;

/**
 * `t6s6` 私聊 FLIP 看图浮层：从聊天气泡中的照片缩略图原位放大到居中 680×450 画板。
 */
export function WhisperPhotoViewerModal({
  request,
  onClose,
}: {
  request: PhotoViewerOpenRequest | null;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width, height } = useWindowDimensions();
  const [mounted, setMounted] = useState(Boolean(request));
  const [activeReq, setActiveReq] = useState<PhotoViewerOpenRequest | null>(request);

  const flipProg = useSharedValue(request ? 1 : 0);
  const bgOpacity = useSharedValue(request ? 1 : 0);
  const cardOpacity = useSharedValue(request ? 1 : 0);
  const faceEvents = usePresentedCard(activeReq?.card.cardId,
    !!request && activeReq === request && request.side === 'back',
    id => void app.inspectCard(id, 'whisper'), flipProg);

  useEffect(() => {
    if (request) {
      setActiveReq(request);
      setMounted(true);
      if (reducedMotion) {
        flipProg.value = 1;
        bgOpacity.value = 1;
        cardOpacity.value = 1;
        return;
      }
      flipProg.value = 0;
      bgOpacity.value = 0;
      cardOpacity.value = 0;
      flipProg.value = withTiming(1, timing('common.soft540'));
      bgOpacity.value = withTiming(1, timing('common.settle400'));
      cardOpacity.value = withTiming(1, timing('common.settle200'));
    } else if (mounted) {
      if (reducedMotion) {
        flipProg.value = 0;
        bgOpacity.value = 0;
        cardOpacity.value = 0;
        setMounted(false);
        return;
      }
      flipProg.value = withTiming(0, timing('common.goBack460'));
      bgOpacity.value = withTiming(0, timing('common.settle400'));
      cardOpacity.value = safeWithDelay(APP_MOTION.preFadeWait.duration, withTiming(0, APP_MOTION.keyboardInset));
      const timer = setTimeout(() => setMounted(false), 480);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [app, bgOpacity, cardOpacity, flipProg, mounted, reducedMotion, request]);

  const sideInset = width >= 900 ? 44 : 20;
  const cardW = Math.min(680, width - sideInset * 2);
  const cardH = Math.round((cardW / 680) * 450);
  const destX = Math.round((width - cardW) / 2);
  const destY = Math.round((height - cardH) / 2);

  const origin = activeReq?.originRect ?? {
    x: width >= 900 ? 160 : 40,
    y: Math.max(160, height - 340),
    width: 248,
    height: 156,
  };
  const dx = origin.x + origin.width / 2 - (destX + cardW / 2);
  const dy = origin.y + origin.height / 2 - (destY + cardH / 2);
  const sx = origin.width / Math.max(1, cardW);
  const sy = origin.height / Math.max(1, cardH);

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: bgOpacity.value,
  }));

  const topBarStyle = useAnimatedStyle(() => ({
    opacity: bgOpacity.value,
    transform: [{ translateY: interpolate(bgOpacity.value, [0, 1], [-8, 0], Extrapolation.CLAMP) }],
  }));

  const cardAnimStyle = useAnimatedStyle(() => {
    const p = flipProg.value;
    return {
      opacity: cardOpacity.value,
      transform: [
        { translateX: dx * (1 - p) },
        { translateY: dy * (1 - p) },
        { scaleX: interpolate(p, [0, 1], [sx, 1], Extrapolation.CLAMP) },
        { scaleY: interpolate(p, [0, 1], [sy, 1], Extrapolation.CLAMP) },
      ],
    };
  });

  if (!mounted || !activeReq) return null;

  const imgSrc = resolveImageSource(cardImageSource(app, activeReq.card.cardId, activeReq.card.hasBack ? activeReq.side : 'front'));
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
        accessibilityLabel={activeReq.label}
        style={styles.root}
        pointerEvents="box-none"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭看图"
          {...WEB_NON_FOCUSABLE_PROPS}
          onPress={handleClose}
          style={StyleSheet.absoluteFill}
        >
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: mixHex(palette.deep, 0.84, palette.bg) },
              Platform.OS === 'web'
                ? ({
                    backgroundColor: withAlpha(palette.deep, 0.84),
                    backdropFilter: 'blur(22px)',
                    WebkitBackdropFilter: 'blur(22px)',
                  } as unknown as ViewStyle)
                : { backgroundColor: withAlpha(palette.deep, 0.9) },
              backdropStyle,
            ]}
          />
        </Pressable>

        <Animated.View
          pointerEvents="box-none"
          style={[styles.vBar, { left: sideInset, right: sideInset }, topBarStyle]}
        >
          <GlassSurface borderRadius={999} style={styles.vPill}>
            <View style={styles.vPillInner}>
              <Text style={[styles.vPillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                {activeReq.label}
              </Text>
            </View>
          </GlassSurface>

          <ActionPressable
            hitSlop={hitArea(40)}
            accessibilityRole="button"
            accessibilityLabel="关闭看图"
            testID="t6s6-close"
            onPress={handleClose}
          >
            <GlassSurface borderRadius={20} style={styles.vClose}>
              <View style={styles.vCloseInner}>
                <AppIcon name="x" size={16} strokeWidth={1.7} color={palette.ink2} />
              </View>
            </GlassSurface>
          </ActionPressable>
        </Animated.View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="点击收起原图"
          testID="t6s6-card"
          onPress={handleClose}
          style={{
            position: 'absolute',
            left: destX,
            top: destY,
            width: cardW,
            height: cardH,
          }}
        >
          <Animated.View
            style={[
              styles.vCard,
              {
                width: cardW,
                height: cardH,
                backgroundColor: palette.paper,
                borderColor: withAlpha(palette.paperInk, 0.24),
              },
              cardAnimStyle,
            ]}
          >
            <View
              style={[
                styles.inFr,
                { borderColor: withAlpha(palette.paperInk, 0.46) },
              ]}
            >
              {imgSrc ? (
                !isCardFaceVisible(activeReq.card, activeReq.side === 'back') ? (
                  <SingleSideCardCover card={activeReq.card} />
                ) : (
                  <NightFilterImage
                    key={activeReq.card.cardId + activeReq.side}
                    {...(activeReq.side === 'back' ? faceEvents : {})}
                    source={imgSrc}
                    nightMode={app.night}
                    contentFit="contain"
                    style={StyleSheet.absoluteFill}
                  />
                )
              ) : (
                <>
                  <View
                    style={[
                      styles.lineHead,
                      { backgroundColor: withAlpha(palette.paperInk, 0.48) },
                    ]}
                  />
                  <View style={[styles.lineBody, { width: '100%', backgroundColor: withAlpha(palette.paperInk, 0.2) }]} />
                  <View style={[styles.lineBody, { width: '100%', backgroundColor: withAlpha(palette.paperInk, 0.2) }]} />
                  <View style={[styles.lineBody, { width: '100%', backgroundColor: withAlpha(palette.paperInk, 0.2) }]} />
                  <View style={[styles.lineBody, { width: '62%', backgroundColor: withAlpha(palette.paperInk, 0.2) }]} />
                  <Text style={[styles.vLabel, { color: palette.paperInk, fontFamily: FONT.sans }]}>
                    {`${activeReq.label}线索原图`}
                  </Text>
                </>
              )}
            </View>
          </Animated.View>
        </Pressable>
      </WebDialogContainer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  vBar: {
    position: 'absolute',
    top: 36,
    zIndex: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  vPill: {
    height: 40,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  vPillInner: {
    justifyContent: 'center',
  },
  vPillText: {
    fontSize: 13,
  },
  vClose: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vCloseInner: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 28,
    shadowColor: APP_COLORS.black,
    shadowOffset: { width: 0, height: 40 },
    shadowOpacity: 0.85,
    shadowRadius: 40,
    elevation: 20,
  },
  inFr: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1.5,
    padding: SPACE[8],
    flexDirection: 'column',
    overflow: 'hidden',
  },
  lineHead: {
    height: 22,
    width: '34%',
    borderRadius: 4,
    marginBottom: 28,
  },
  lineBody: {
    height: 9,
    borderRadius: 4,
    marginBottom: 16,
  },
  vLabel: {
    marginTop: 'auto',
    fontSize: 13,
    opacity: 0.65,
    letterSpacing: 2.08,
  },
});
