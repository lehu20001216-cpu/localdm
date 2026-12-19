import { ActionPressable } from './ActionPressable';
import { hitArea } from '../theme/touch';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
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
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AbstractClueFace } from './AbstractClueFace';
import { AppIcon } from './AppIcon';
import { CardActionBar, type CardMoreMenuItem } from './CardActionBar';
import { CardRelatedRecordsSheet, getRelatedDrawerWidth } from './CardRelatedRecordsSheet';
import { ClueSeenMark } from './ClueSeenMark';
import { GlassSurface } from './GlassSurface';
import { WebDialogContainer } from './WebDialogContainer';
import { NightFilterImage } from './NightFilterImage';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAndroidBack } from './androidSystemUi';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import type { ClueCard } from '../data/models';
import { cardFaceAspectRatio } from '../data/models';
import { usePresentedCard } from './usePresentedCard';
import { formatCardDisplayTitle, clueCardBorderRadius } from '../utils/cardsLayout';
import { cardImageSource, isCardFaceVisible, prefetchCardImages } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { FONT, MOTION } from '../theme/tokens';
import { rubberPosition, swipeSpring, swipeTarget, usePagedPosition } from '../utils/pagedPosition';
import { playSfx } from '../utils/sfx';
import { SPACE, alpha as designAlpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';
import { mix, resolveV2Colors, V2Provider } from '../v2/theme';

export interface FullscreenCardViewerProps {
  card?: ClueCard;
  cards?: readonly ClueCard[];
  initialIndex?: number;
  initialSides?: ReadonlyMap<string, 'front' | 'back'>;
  onFlip?: (card: ClueCard) => void;
  onClose: () => void;
  onJumpToCard?: (cardId: string) => void;
  onCardViewed?: (cardId: string) => void;
  freshCardIds?: ReadonlySet<string>;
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
  freshCardIds,
}: FullscreenCardViewerProps) {
  const app = useAppState();
  const palette = useTheme();
  const v2 = resolveV2Colors(palette.isDark, palette);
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
  const lastIdx = gallery.length - 1;
  const canNext = activeIdx < lastIdx;

  const [pinching, setPinching] = useState(false);
  const [barsDisabled, setBarsDisabled] = useState(false);
  const [peekSingleBack, setPeekSingleBack] = useState(false);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [rotateDeg, setRotateDeg] = useState(0);
  const [actionBarHeight, setActionBarHeight] = useState(48);
  const [, setNotesRev] = useState(0);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const catalog = app.catalog;
  const catalogCards = catalog?.cards;
  const catalogLoaded = Boolean(
    catalog &&
      Array.isArray(catalogCards) &&
      (catalogCards.length > 0 ||
        app.online ||
        catalog.storyState === 'Ready' ||
        catalog.storyTitle ||
        catalog.sessionId ||
        (typeof catalog.generation === 'number' && catalog.generation > 0) ||
        (catalog.roles?.length ?? 0) > 0),
  );
  const latestCard = activeCard
    ? catalogCards && catalogCards.length > 0
      ? catalogCards.find((c) => c.cardId === activeCard.cardId) ?? activeCard
      : activeCard
    : undefined;
  const isRecalled = Boolean(
    activeCard &&
      (!activeCard.isAvailable ||
        (catalogLoaded &&
          catalogCards &&
          !catalogCards.some((c) => c.cardId === activeCard.cardId && c.isAvailable))),
  );

  useEffect(() => {
    const notes = app.readerNotes;
    if (!notes || typeof notes.subscribe !== 'function') return;
    return notes.subscribe(() => setNotesRev((n) => n + 1));
  }, [app.readerNotes]);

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
  const rotateSV = useSharedValue(0);
  const zoomedSV = useSharedValue(false);
  const hit = useSharedValue({ l: 0, t: 0, w: 0, h: 0 });
  const presentation = useSharedValue(0);
  const { position, settle } = usePagedPosition(activeIdx, card?.cardId ?? '');
  const swipeStart = useSharedValue(activeIdx);
  /** 0 没动，1 左右换卡，2 上下拖走 */
  const dragAxis = useSharedValue(0);
  const flipTarget = activeCard && !activeCard.hasBack
    ? peekSingleBack ? 1 : 0
    : showBack ? 1 : 0;
  const closingRef = useRef(false);

  useEffect(() => {
    presentation.value = withTiming(1, APP_MOTION.drawerSettle);
  }, [presentation]);

  useEffect(() => {
    scale.value = 1;
    savedScale.value = 1;
    tx.value = 0;
    ty.value = 0;
    savedTx.value = 0;
    savedTy.value = 0;
    zoomedSV.value = false;
    setBarsDisabled(false);
    setPeekSingleBack(false);
    setRelatedOpen(false);
    setShareOpen(false);
    setMoreOpen(false);
    setRotateDeg(0);
    rotateSV.value = 0;
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
  }, [activeCard?.cardId, scale, savedScale, tx, ty, savedTx, savedTy, rotateSV]);

  useEffect(() => {
    rotateSV.value = withTiming(rotateDeg, { duration: 220 });
  }, [rotateDeg, rotateSV]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const next = Math.min(4, Math.max(1, scale.value + (e.deltaY < 0 ? 0.25 : -0.25)));
      scale.value = next;
      savedScale.value = next;
      const nextDisabled = next > 1.05;
      zoomedSV.value = nextDisabled;
      setBarsDisabled(nextDisabled);
      if (next <= 1.02) {
        tx.value = 0;
        ty.value = 0;
        savedTx.value = 0;
        savedTy.value = 0;
      }
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [scale, savedScale, tx, ty, savedTx, savedTy, zoomedSV]);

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

  const resetClosing = () => {
    closingRef.current = false;
  };

  const closeViewer = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    zoomedSV.value = false;
    setBarsDisabled(false);
    playSfx('tap');
    presentation.value = withTiming(0, timing('common.settle200'), (finished) => {
      if (finished) runOnJS(onClose)();
      else runOnJS(resetClosing)();
    });
  };

  useAndroidBack(90, true, () => {
    if (relatedOpen || shareOpen || moreOpen) {
      setRelatedOpen(false);
      setShareOpen(false);
      setMoreOpen(false);
      return true;
    }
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
    if (!activeCard || isRecalled) return;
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
  }));

  const presentationStyle = useAnimatedStyle(() => ({
    opacity: presentation.value,
    transform: [{ scale: 0.92 + presentation.value * 0.08 }],
  }));

  const activeIdxRef = useRef(activeIdx);
  activeIdxRef.current = activeIdx;
  const stepCardRef = useRef(stepCard);
  stepCardRef.current = stepCard;
  const triggerFlipRef = useRef(triggerFlip);
  triggerFlipRef.current = triggerFlip;
  const closeViewerRef = useRef(closeViewer);
  closeViewerRef.current = closeViewer;
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = relatedOpen || shareOpen || moreOpen;
  const callStepTo = useRef((target: number) => {
    if (target === activeIdxRef.current) return;
    settle(target);
    stepCardRef.current(target - activeIdxRef.current);
  }).current;
  const callTriggerFlip = useRef(() => {
    if (overlayOpenRef.current) {
      setRelatedOpen(false);
      setShareOpen(false);
      setMoreOpen(false);
      return;
    }
    triggerFlipRef.current();
  }).current;
  const callCloseViewer = useRef(() => {
    if (overlayOpenRef.current) {
      setRelatedOpen(false);
      setShareOpen(false);
      setMoreOpen(false);
      return;
    }
    closeViewerRef.current();
  }).current;

  const viewerGesture = useMemo(() => {
    const pinch = Gesture.Pinch()
      .onStart(() => {
        runOnJS(setPinching)(true);
      })
      .onUpdate((e) => {
        const nextScale = Math.min(4, Math.max(1, savedScale.value * e.scale));
        scale.value = nextScale;
        const nextDisabled = nextScale > 1.05;
        if (nextDisabled !== zoomedSV.value) {
          zoomedSV.value = nextDisabled;
          runOnJS(setBarsDisabled)(nextDisabled);
        }
      })
      .onEnd(() => {
        runOnJS(setPinching)(false);
        savedScale.value = scale.value;
        if (scale.value <= 1.02) {
          scale.value = withTiming(1, APP_MOTION.revealSettle);
          savedScale.value = 1;
          tx.value = withTiming(0, APP_MOTION.revealSettle);
          ty.value = withTiming(0, APP_MOTION.revealSettle);
          savedTx.value = 0;
          savedTy.value = 0;
          if (zoomedSV.value) {
            zoomedSV.value = false;
            runOnJS(setBarsDisabled)(false);
          }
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
          return;
        }
        if (dragAxis.value === 0) {
          dragAxis.value = hasMultiple && Math.abs(e.translationX) > Math.abs(e.translationY) ? 1 : 2;
          swipeStart.value = position.value;
        }
        if (dragAxis.value === 1) position.value = rubberPosition(swipeStart.value - e.translationX / winW, 0, lastIdx);
        else ty.value = e.translationY;
      })
      .onEnd((e, success) => {
        if (success === false) return;
        if (scale.value > 1.05) {
          savedTx.value = tx.value;
          savedTy.value = ty.value;
          return;
        }
        if (dragAxis.value === 1) {
          const target = swipeTarget(Math.round(swipeStart.value), e.translationX, e.velocityX, winW / 5, 0, lastIdx);
          position.value = withSpring(target, swipeSpring(-e.velocityX / winW));
          runOnJS(callStepTo)(target);
          return;
        }
        if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) {
          runOnJS(callCloseViewer)();
          return;
        }
        ty.value = withSpring(0);
      })
      .onFinalize((_, ok) => {
        if (!ok && dragAxis.value === 1) {
          position.value = withSpring(Math.max(0, Math.min(lastIdx, Math.round(swipeStart.value))), swipeSpring());
        } else if (!ok && dragAxis.value === 2) ty.value = withSpring(0);
        dragAxis.value = 0;
      });

    const longPress = Gesture.LongPress()
      .minDuration(420)
      .onStart(() => {
        runOnJS(callTriggerFlip)();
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
          if (zoomedSV.value) {
            zoomedSV.value = false;
            runOnJS(setBarsDisabled)(false);
          }
          return;
        }
        const h = hit.value;
        if (
          event.x >= h.l &&
          event.x <= h.l + h.w &&
          event.y >= h.t &&
          event.y <= h.t + h.h
        ) {
          runOnJS(callTriggerFlip)();
        } else {
          runOnJS(callCloseViewer)();
        }
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDuration(300)
      .maxDistance(16)
      .onEnd((event, success) => {
        if (!success) return;
        const h = hit.value;
        if (event.x >= h.l && event.x <= h.l + h.w && event.y >= h.t && event.y <= h.t + h.h) {
          if (scale.value > 1.05) {
            savedScale.value = 1;
            savedTx.value = 0;
            savedTy.value = 0;
            scale.value = withTiming(1, APP_MOTION.revealSettle);
            tx.value = withTiming(0, APP_MOTION.revealSettle);
            ty.value = withTiming(0, APP_MOTION.revealSettle);
            if (zoomedSV.value) {
              zoomedSV.value = false;
              runOnJS(setBarsDisabled)(false);
            }
          } else {
            savedScale.value = 2;
            scale.value = withTiming(2, APP_MOTION.revealSettle);
            if (!zoomedSV.value) {
              zoomedSV.value = true;
              runOnJS(setBarsDisabled)(true);
            }
          }
        }
      });

    return Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(longPress, doubleTap, tap));
  }, [
    dragAxis,
    hasMultiple,
    hit,
    lastIdx,
    position,
    swipeStart,
    savedScale,
    savedTx,
    savedTy,
    scale,
    tx,
    ty,
    winW,
    zoomedSV,
    callCloseViewer,
    callStepTo,
    callTriggerFlip,
  ]);

  const imgStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
      { rotate: `${rotateSV.value}deg` },
    ],
  }));

  // 卡片排在一条长带上，只移动长带：换卡时各张原地不动
  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -position.value * winW }],
  }));

  const topOffset = Math.max(32, insets.top + 16);
  const bottomOffset = Math.max(28, insets.bottom + 18);
  const topReserve = topOffset + 40 + 12;
  const bottomReserve = bottomOffset + Math.max(40, actionBarHeight) + 16;
  const maxStageW = Math.max(200, winW - 48);
  const maxStageH = Math.max(180, winH - 2 * Math.max(topReserve, bottomReserve));
  const fit = (c: ClueCard, back: boolean) => {
    const r = cardFaceAspectRatio(c, back);
    const w = Math.round(Math.min(maxStageW, maxStageH * r));
    return { w, h: Math.round(w / r) };
  };
  const displayActiveCard = latestCard ?? activeCard;
  const { w: cardW, h: cardH } = displayActiveCard ? fit(displayActiveCard, showBack) : { w: 0, h: 0 };

  useEffect(() => {
    hit.value = {
      l: (winW - cardW) / 2,
      t: (winH - cardH) / 2,
      w: cardW,
      h: cardH,
    };
  }, [winW, winH, cardW, cardH, hit]);

  const myRoleId = app.catalog?.mine ?? app.myRoleId ?? null;
  const otherRoles = useMemo(
    () => (app.catalog?.roles ?? []).filter((r) => r.roleId !== myRoleId),
    [app.catalog?.roles, myRoleId],
  );

  if (!activeCard) return null;

  const activeSeen = app.cardView(activeCard.cardId).seen;
  const activeCardLabel = formatCardDisplayTitle(latestCard ?? activeCard);
  const relatedMessages = app.relatedMessagesForCard?.(activeCard.cardId) ?? [];
  const relatedNotes = app.readerNotes?.entriesForCard?.(activeCard.cardId) ?? [];
  const relatedCount = relatedMessages.length + relatedNotes.length;

  const handleAskHost = () => {
    if (isRecalled) return;
    setRelatedOpen(false);
    setShareOpen(false);
    app.askHostWithCard?.(activeCard.cardId);
    onClose();
  };

  const handleShareToRole = async (role: (typeof otherRoles)[number]) => {
    if (isRecalled) {
      return { ok: false, message: '这张线索卡已收回，无法出示' };
    }
    if (typeof app.shareCardViaWhisper === 'function') {
      return app.shareCardViaWhisper(latestCard ?? activeCard, role);
    }
    return { ok: false, message: '当前暂不可发送私聊' };
  };

  const handleJumpToChannel = (channel: 'talk' | 'whisper', sequence?: number) => {
    setRelatedOpen(false);
    setShareOpen(false);
    if (typeof app.jumpToMessage === 'function') {
      app.jumpToMessage(channel, sequence);
    } else {
      app.select?.(channel);
    }
    onClose();
  };

  const handleAddCardNote = (text: string): boolean => {
    const entry = app.readerNotes?.addCardNote?.(activeCard.cardId, text, {
      phaseTitle: app.ui?.phaseTitle ?? null,
    });
    return Boolean(entry);
  };

  const flipAccessibilityLabel = !activeCard.hasBack
    ? showBack
      ? '合上卡背'
      : '翻面'
    : showBack
      ? '看正面'
      : '翻面';

  const moreMenuItems: CardMoreMenuItem[] = [
    {
      key: 'related',
      testID: 'card-action-related',
      label: '相关记录',
      active: relatedOpen,
      onPress: () => {
        setShareOpen(false);
        setMoreOpen(false);
        setRelatedOpen((prev) => !prev);
      },
    },
  ];
  if (onJumpToCard) {
    moreMenuItems.push({
      key: 'toGroup',
      testID: 'viewer-jump-to-card',
      label: '去线索页',
      onPress: () => onJumpToCard(activeCard.cardId),
    });
  }
  moreMenuItems.push({
    key: 'rotate',
    testID: 'viewer-rotate',
    label: '旋转',
    onPress: () => setRotateDeg((deg) => (deg + 90) % 360),
  });

  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS}
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={closeViewer}
    >
      <V2Provider dark={palette.isDark} glass={app.glassStyle ?? 'regular'} reduced={false}>
      <GestureHandlerRootView style={styles.modalRoot}>
        <WebDialogContainer
          visible
          onClose={closeViewer}
          accessibilityLabel="线索卡大图"
          style={styles.modalRoot}
        >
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

          <GestureDetector gesture={viewerGesture}>
            <View style={styles.viewerStage} collapsable={false}>
              <Animated.View style={[styles.strip, { width: gallery.length * winW }, stripStyle]}>
                {[activeIdx - 1, activeIdx, activeIdx + 1].map((i) => {
                  const c = gallery[i];
                  if (!c) return null;
                  const current = i === activeIdx;
                  const resolvedCard = current
                    ? (latestCard ?? c)
                    : (catalogCards && catalogCards.length > 0
                        ? catalogCards.find((item) => item.cardId === c.cardId) ?? c
                        : c);
                  const side = sideOverrides?.get(c.cardId);
                  const back = current ? showBack : side ? side === 'back' : app.cardView(c.cardId).showBack;
                  const size = fit(resolvedCard, back);
                  const cardRecalled = current
                    ? isRecalled
                    : !resolvedCard.isAvailable ||
                      Boolean(
                        catalogCards &&
                          catalogCards.length > 0 &&
                          !catalogCards.some((item) => item.cardId === c.cardId && item.isAvailable),
                      );
                  return (
                    <View
                      key={c.cardId}
                      pointerEvents={current ? 'auto' : 'none'}
                      style={[styles.stripCell, { left: i * winW, width: winW }]}
                      accessibilityElementsHidden={!current}
                      importantForAccessibility={current ? 'auto' : 'no-hide-descendants'}
                    >
                      <Animated.View style={current ? imgStyle : null}>
                        <ViewerCard
                          card={resolvedCard}
                          width={size.w}
                          height={size.h}
                          showBack={back}
                          presentation={presentation}
                          position={position}
                          slot={i}
                          onPresented={current ? onCardViewed : undefined}
                          flipTarget={current ? flipTarget : resolvedCard.hasBack && back ? 1 : 0}
                          seen={app.cardView(c.cardId).seen && !freshCardIds?.has(c.cardId)}
                          seenTestID={current ? 'viewer-seen-mark' : undefined}
                          recalled={cardRecalled}
                        />
                      </Animated.View>
                    </View>
                  );
                })}
              </Animated.View>

              {pinching ? (
                <View pointerEvents="none" style={styles.pinchRingsOverlay}>
                  <View
                    style={[
                      styles.pinchRing,
                      { left: -42, top: -32, borderColor: mix(v2.acc, 0.54), backgroundColor: mix(v2.acc, 0.14) },
                    ]}
                  />
                  <View
                    style={[
                      styles.pinchRing,
                      { left: 32, top: 24, borderColor: mix(v2.acc, 0.54), backgroundColor: mix(v2.acc, 0.14) },
                    ]}
                  />
                </View>
              ) : null}
            </View>
          </GestureDetector>

          <Animated.View
            pointerEvents={barsDisabled ? 'none' : 'box-none'}
            style={[styles.topBar, { top: topOffset }, closeStyle]}
          >
            <View style={styles.topCenter}>
              <Text style={[styles.titleText, { color: v2.ink2, fontFamily: FONT.serif }]} numberOfLines={1}>
                {activeCardLabel}　编号 {activeCard.sourceOrder}　{activeIdx + 1} / {gallery.length}
                {isRecalled ? '　已收回' : ''}
              </Text>
            </View>
          </Animated.View>

          <Animated.View
            pointerEvents={barsDisabled ? 'none' : 'box-none'}
            style={[
              styles.bottomBar,
              {
                bottom: bottomOffset,
                right: relatedOpen ? getRelatedDrawerWidth(winW) + SPACE[4] : SPACE[4],
              },
              closeStyle,
            ]}
          >
            <CardActionBar
              card={latestCard ?? activeCard}
              seen={activeSeen}
              isRecalled={isRecalled}
              otherRoles={otherRoles}
              relatedCount={relatedCount}
              relatedOpen={relatedOpen}
              shareOpen={shareOpen}
              onShareOpenChange={(next) => {
                setShareOpen(next);
                if (next) {
                  setRelatedOpen(false);
                  setMoreOpen(false);
                }
              }}
              moreOpen={moreOpen}
              onMoreOpenChange={(next) => {
                setMoreOpen(next);
                if (next) setShareOpen(false);
              }}
              moreItems={moreMenuItems}
              onPrev={hasMultiple ? () => stepCard(-1) : undefined}
              canPrev={canPrev}
              onNext={hasMultiple ? () => stepCard(1) : undefined}
              canNext={canNext}
              onFlip={triggerFlip}
              flipLabel={flipAccessibilityLabel}
              flipDisabled={isRecalled}
              onBarHeightChange={(h) => setActionBarHeight((prev) => (prev === h ? prev : h))}
              onToggleSeen={() => {
                void app.toggleCardSeen(activeCard.cardId);
              }}
              onAskHost={handleAskHost}
              onShareToRole={handleShareToRole}
              onToggleRelated={() => {
                setShareOpen(false);
                setMoreOpen(false);
                setRelatedOpen((prev) => !prev);
              }}
            />
          </Animated.View>
          {relatedOpen ? (
            <View style={[StyleSheet.absoluteFill, styles.relatedDrawerOverlay]} pointerEvents="box-none">
              <ActionPressable
                accessibilityRole="button"
                accessibilityLabel="关闭相关记录"
                onPress={() => setRelatedOpen(false)}
                style={StyleSheet.absoluteFill}
              />
              <CardRelatedRecordsSheet
                cardTitle={`${activeCardLabel}　编号 ${activeCard.sourceOrder}`}
                messages={relatedMessages}
                notes={relatedNotes}
                onJumpToChannel={handleJumpToChannel}
                onAddNote={handleAddCardNote}
                onClose={() => setRelatedOpen(false)}
              />
            </View>
          ) : null}
        </Animated.View>
        </WebDialogContainer>
      </GestureHandlerRootView>
      </V2Provider>
    </Modal>
  );
}

function ViewerCard({ card, width, height, showBack, flipTarget, seen, seenTestID, onPresented, presentation, position, slot, recalled = false }: {
  presentation: SharedValue<number>;
  position: SharedValue<number>;
  slot: number;
  onPresented?: (id: string) => void;
  card: ClueCard;
  width: number;
  height: number;
  showBack: boolean;
  flipTarget: number;
  seen: boolean;
  seenTestID?: string;
  recalled?: boolean;
}) {
  const app = useAppState();
  const palette = useTheme();
  const v2 = resolveV2Colors(palette.isDark, palette);
  const flipVal = useSharedValue(flipTarget);
  useEffect(() => {
    flipVal.value = withTiming(flipTarget, APP_MOTION.flipSettle);
  }, [flipTarget, flipVal]);
  const faceEvents = usePresentedCard(
    card.cardId, !!onPresented && showBack && (card.hasBack || flipTarget === 0),
    onPresented, presentation, flipVal, card.hasBack ? 1 : 0, position, slot,
  );
  const frontFlipStyle = useAnimatedStyle(() => ({
    opacity: flipVal.value < 0.5 ? 1 : 0,
    zIndex: flipVal.value < 0.5 ? 2 : 1,
    transform: [{ perspective: 1400 }, { rotateY: `${interpolate(flipVal.value, [0, 1], [0, 180])}deg` }],
    backfaceVisibility: 'hidden',
  }));
  const backFlipStyle = useAnimatedStyle(() => ({
    opacity: flipVal.value >= 0.5 ? 1 : 0,
    zIndex: flipVal.value >= 0.5 ? 2 : 1,
    transform: [{ perspective: 1400 }, { rotateY: `${interpolate(flipVal.value, [0, 1], [180, 360])}deg` }],
    backfaceVisibility: 'hidden',
  }));
  const radius = clueCardBorderRadius(width);
  const box = [
    styles.faceBox,
    { borderRadius: radius },
    Platform.OS === 'web'
      ? ({ boxShadow: `0 36px 80px -28px ${designAlpha(APP_COLORS.black, 0.85)}` } as unknown as Record<string, unknown>)
      : null,
  ];
  const face = (side: 'front' | 'back') => {
    const source = resolveImageSource(cardImageSource(app, card.cardId, side));
    return source ? (
      <NightFilterImage source={source} {...(side === (card.hasBack ? 'back' : 'front') ? faceEvents : {})} nightMode={app.night} contentFit="contain" style={StyleSheet.absoluteFill} />
    ) : side === 'front' ? (
      <AbstractClueFace card={card} back={false} fullscreen />
    ) : (
      <AbstractClueFace card={card} back />
    );
  };
  return (
    <View style={{ width, height, position: 'relative' }}>
      {recalled ? (
        <View
          testID="viewer-recalled-state"
          style={[
            styles.recalledCard,
            {
              width,
              height,
              borderRadius: radius,
              backgroundColor: mix(v2.pop, 0.94),
              borderColor: mix(v2.acc, 0.34),
            },
          ]}
        >
          <Text style={[styles.recalledBadge, { color: v2.acc, fontFamily: FONT.serif }]}>
            已收回
          </Text>
          <Text style={[styles.recalledSub, { color: v2.ink2, fontFamily: FONT.serif }]}>
            这张线索卡已被收回，暂无法查看卡面
          </Text>
        </View>
      ) : !isCardFaceVisible(card, showBack) ? (
        <View style={{ width, height, borderRadius: radius, overflow: 'hidden' }}>
          <SingleSideCardCover card={card} />
        </View>
      ) : (
        <View style={{ width, height, position: 'relative' }}>
          <Animated.View style={[...box, frontFlipStyle]}>{face('front')}</Animated.View>
          <Animated.View style={[...box, backFlipStyle]}>
            {card.hasBack ? face('back') : <AbstractClueFace card={card} back singleSideBack />}
          </Animated.View>
        </View>
      )}
      <ClueSeenMark variant="wall" visible={seen} testID={seenTestID} />
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  stripCell: { position: 'absolute', top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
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
    width: 32,
    height: 32,
    borderRadius: 15,
    borderWidth: 1.5,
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
    height: 40,
    paddingHorizontal: SPACE[4],
    justifyContent: 'center',
    maxWidth: 260,
  },
  topCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleText: {
    fontSize: 20,
    fontWeight: '500',
  },
  relatedDrawerOverlay: {
    zIndex: 62,
  },
  pagerPill: {
    height: 40,
    paddingHorizontal: SPACE[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pagerBtn: {
    width: 32,
    height: 32,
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
    paddingHorizontal: SPACE[2],
  },
  bottomBar: {
    position: 'absolute',
    left: SPACE[4],
    right: SPACE[4],
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[3],
  },
  relatedSheetWrap: {
    width: '100%',
    alignItems: 'center',
  },
  recalledCard: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    paddingHorizontal: SPACE[6],
    gap: SPACE[2],
  },
  recalledBadge: {
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: 2,
  },
  recalledSub: {
    fontSize: 14,
    textAlign: 'center',
  },
  seenBtn: {
    height: 40,
    paddingHorizontal: SPACE[4],
    alignItems: 'center',
    justifyContent: 'center',
  },
  seenBtnActive: {
    borderRadius: 20,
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
    height: 40,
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
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
