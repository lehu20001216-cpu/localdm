import { BlurView } from 'expo-blur';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation, interpolate, runOnJS, useAnimatedProps, useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { AndroidLiquidGlass } from '../components/AndroidLiquidGlass';
import { useAndroidBack } from '../components/androidSystemUi';
import { CardActionBar, type CardMoreMenuItem } from '../components/CardActionBar';
import { CardRelatedRecordsSheet, getRelatedDrawerWidth } from '../components/CardRelatedRecordsSheet';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { WEB_NON_FOCUSABLE_PROPS, toggleButtonA11y } from '../components/webAria';
import type { CardRelatedMessage } from '../data/appState';
import type { ClueCard, Role } from '../data/models';
import type { NotebookEntry } from '../data/readerNotes';
import { rubberPosition, swipeSpring, swipeTarget, usePagedPosition } from '../utils/pagedPosition';
import { ClueFace, faceRatio, faceSide, type ClueImage, type V2Clue } from './ClueCard';
import { Capsule, IconButton, Rise, TextButton } from './kit';
import { MOTION } from './motion';
import { SHADOW, SONG, useV2 } from './theme';

export interface Box { x: number; y: number; w: number; h: number }

export interface ClueZoomCardActions {
  resolveCard: (cardId: string) => ClueCard | undefined;
  isRecalled: (cardId: string) => boolean;
  otherRoles: readonly Role[];
  relatedMessagesForCard: (cardId: string) => readonly CardRelatedMessage[];
  relatedNotesForCard: (cardId: string) => readonly NotebookEntry[];
  notesRevision?: number;
  onAskHost: (cardId: string) => void;
  onAttachToTalkDraft?: (cardId: string) => void;
  onShareToRole: (card: ClueCard, role: Role) => Promise<{ ok: boolean; message: string }>;
  onJumpToChannel: (channel: 'talk' | 'whisper', sequence?: number) => void;
  onAddCardNote: (cardId: string, text: string) => boolean;
}
interface Shared {
  image: ClueImage;
  groupName: (group: string) => string;
  onFlip: (id: string) => void;
  onToggleSeen: (id: string) => void;
  onToggleBookmark?: (id: string) => void;
  onClose: () => void;
  /** 图面真的露出来后调一次，对应 app.inspectCard */
  onShown: (id: string) => void;
}
const flipLabel = (clue: V2Clue) => clue.showBack ? (clue.hasBack ? '看正面' : '合上卡背') : '翻面';
const seenLabel = (clue: V2Clue) => clue.seen ? '取消已看过' : '标为已看过';
const bookmarkLabel = (clue: V2Clue) => clue.bookmarked ? '取消收藏' : '收藏线索';
const ZOOM_MIN = 1;
const ZOOM_MAX = 4;
const ZOOM_STEP = 0.5;

function clampZoom(v: number) {
  return Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v)) * 100) / 100;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const tag = (target as { tagName?: string } | null)?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

const AnimatedBlur = Animated.createAnimatedComponent(BlurView);
function Veil({ p }: { p?: SharedValue<number> }) {
  const { c, dark, glass, reduced } = useV2();
  const fade = useAnimatedStyle(() => ({ opacity: p ? p.value : 1 }));
  // 模糊层的父级不能带透明度，否则系统不画模糊；渐入改强度
  const blur = useAnimatedProps(() => ({ intensity: 60 * (p ? p.value : 1) }));
  if (Platform.OS === 'android') {
    return (
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, fade]}>
        <AndroidLiquidGlass
          dark={dark}
          variant={glass}
          role="veil"
          baseColor={c.bg}
          solidColor={c.bg}
          veilOpacity={0.9}
          reduced={reduced}
          showRim={false}
        />
      </Animated.View>
    );
  }
  if (glass === 'solid') {
    return (
      <Animated.View
        testID="clue-zoom-veil-solid"
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }, fade]}
      />
    );
  }
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {Platform.OS === 'web'
        ? <View style={[StyleSheet.absoluteFill, { backdropFilter: 'blur(24px)' } as object]} />
        : <AnimatedBlur animatedProps={blur} tint={dark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />}
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(${c.veil},.9)` }, fade]} />
    </View>
  );
}

/** 能翻面的大卡。单面卡翻开后再点，只偷看一眼卡背就转回来，不会误合上。 */
function FlipCard({ clue, w, h, peek, groupName, image, onShown, active, onRetryInteract }: Pick<Shared, 'image' | 'onShown'> & {
  clue: V2Clue; w: number; h: number; peek: boolean; groupName: string; active: boolean; onRetryInteract?: () => void;
}) {
  const { reduced } = useV2();
  const turned = clue.showBack !== peek;
  const p = useSharedValue(clue.showBack ? 1 : 0);
  useEffect(() => { p.value = reduced ? Number(turned) : withTiming(turned ? 1 : 0, MOTION.flip); }, [turned, p, reduced]);
  useEffect(() => {
    if (!active || peek || faceSide(clue, clue.showBack) === 'cover') return;
    const id = setTimeout(() => onShown(clue.id), reduced ? 0 : MOTION.flip.duration);
    return () => clearTimeout(id);
  }, [active, peek, clue, onShown, reduced]);
  const front = useAnimatedStyle(() => ({ opacity: p.value < 0.5 ? 1 : 0, transform: [{ perspective: 1600 }, { rotateY: `${p.value * 180}deg` }] }));
  const back = useAnimatedStyle(() => ({ opacity: p.value < 0.5 ? 0 : 1, transform: [{ perspective: 1600 }, { rotateY: `${p.value * 180 - 180}deg` }] }));
  const face = { image, size: 'full' as const, height: h, radius: 16, groupName, onRetryInteract };
  const shadow: ViewStyle = { borderRadius: 16, boxShadow: SHADOW.zoom };
  return (
    <View style={{ width: w, height: h }}>
      <Animated.View style={[StyleSheet.absoluteFill, clue.hasBack && shadow, front]}><ClueFace clue={clue} side={faceSide(clue, false)} {...face} /></Animated.View>
      {/* 没翻开前不挂正面图，避免提前请求 */}
      <Animated.View style={[StyleSheet.absoluteFill, shadow, back]}>
        {(turned || clue.showBack) && <ClueFace clue={clue} side={faceSide(clue, true)} {...face} />}
      </Animated.View>
    </View>
  );
}

function usePeek() {
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    if (!peek) return;
    const id = setTimeout(() => setPeek(false), 1500);
    return () => clearTimeout(id);
  }, [peek]);
  return [peek, setPeek] as const;
}

/** 放大看一张。左右滑换张，双指缩放，点卡翻面，点空白或上下拖走关闭。 */
export function ClueZoom({ album, index, from, total, positionOf, onStep, onCompare, onToGroup, cardActions, ...p }: Shared & {
  /** 打开那一刻的卡片次序；标已看过后次序不变 */
  album: readonly V2Clue[];
  index: number;
  /** 从哪张小卡飞过来；没有就从下方浮起 */
  from: Box | null;
  total: number;
  positionOf: (clue: V2Clue) => number;
  onStep: (index: number) => void;
  onCompare?: () => void;
  /** 从别的页打开时，用「去线索页」代替并排 */
  onToGroup?: () => void;
  /** 真实运行态卡片操作栏与相关记录绑定（问主持人 · 给某某看 · 相关记录 · 已收回态） */
  cardActions?: ClueZoomCardActions;
}) {
  const { c, w, h, s, tall, dt, db, reduced } = useV2();
  const clue = album[index];
  const [peek, setPeek] = usePeek();
  const [zoomLevel, setZoomLevel] = useState(ZOOM_MIN);
  const [relatedOpen, setRelatedOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [rotateDeg, setRotateDeg] = useState(0);
  const targetZoomRef = useRef(ZOOM_MIN);
  const isRecalled = Boolean(clue && cardActions?.isRecalled(clue.id));
  const boxFor = useCallback((item: V2Clue) => {
    const r = faceRatio(item);
    const height = Math.min((tall ? 860 : 600) * s, ((tall ? 760 : 820) * s) / r);
    return { w: height * r, h: height };
  }, [tall, s]);
  const cy = (h - 56) / 2 + dt / 2;
  const box = clue ? boxFor(clue) : { w: 0, h: 0 };
  const slot = w * 0.9;

  const p0 = useSharedValue(0);
  const { position, settle } = usePagedPosition(index, 'v2-zoom', reduced);
  const start = useSharedValue(index);
  const axis = useSharedValue<0 | 1 | 2>(0);
  const multi = useSharedValue(false);
  const pinchActive = useSharedValue(false);
  const scale = useSharedValue(1);
  const saved = useSharedValue({ s: 1, x: 0, y: 0 });
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const rotateSV = useSharedValue(0);
  const last = album.length - 1;
  const closing = useRef(false);
  const suppressTapUntil = useRef(0);
  const onRetryInteract = useCallback(() => { suppressTapUntil.current = Date.now() + 400; }, []);
  useEffect(() => { p0.value = reduced ? 1 : withTiming(1, MOTION.zoomIn); }, [p0, reduced]);
  useEffect(() => {
    setPeek(false);
    setRelatedOpen(false);
    setShareOpen(false);
    setMoreOpen(false);
    setRotateDeg(0);
    rotateSV.value = 0;
    targetZoomRef.current = ZOOM_MIN;
    setZoomLevel(ZOOM_MIN);
    scale.value = 1; tx.value = 0; ty.value = 0;
  }, [clue?.id, scale, tx, ty, rotateSV, setPeek]);

  useEffect(() => {
    rotateSV.value = reduced ? rotateDeg : withTiming(rotateDeg, { duration: 220 });
  }, [rotateDeg, rotateSV, reduced]);

  const syncZoomFromGesture = useCallback((next: number) => {
    const clamped = clampZoom(next);
    targetZoomRef.current = clamped;
    setZoomLevel(clamped);
  }, []);

  const applyZoom = useCallback((next: number) => {
    const clamped = clampZoom(next);
    targetZoomRef.current = clamped;
    setZoomLevel(clamped);
    scale.value = reduced ? clamped : withTiming(clamped);
    if (clamped <= 1.02) {
      tx.value = reduced ? 0 : withTiming(0);
      ty.value = reduced ? 0 : withTiming(0);
    }
  }, [reduced, scale, tx, ty]);

  const zoomIn = useCallback(() => applyZoom(targetZoomRef.current + ZOOM_STEP), [applyZoom]);
  const zoomOut = useCallback(() => applyZoom(targetZoomRef.current - ZOOM_STEP), [applyZoom]);
  const resetZoom = useCallback(() => applyZoom(ZOOM_MIN), [applyZoom]);

  const close = () => {
    if (Date.now() < suppressTapUntil.current) return;
    if (closing.current) return;
    closing.current = true;
    if (reduced) return p.onClose();
    scale.value = withTiming(1); tx.value = withTiming(0); ty.value = withTiming(0);
    p0.value = withTiming(0, MOTION.zoomOut, () => { runOnJS(p.onClose)(); });
  };
  const flip = () => {
    if (Date.now() < suppressTapUntil.current) return;
    if (relatedOpen || shareOpen || moreOpen) {
      setRelatedOpen(false);
      setShareOpen(false);
      setMoreOpen(false);
      return;
    }
    if (!clue || isRecalled) return;
    setPeek(false);
    p.onFlip(clue.id);
  };
  const go = (target: number) => {
    if (target < 0 || target > last || target === index) return;
    onStep(target);
  };
  const dismissOverlaysOrClose = () => {
    if (relatedOpen || shareOpen || moreOpen) {
      setRelatedOpen(false);
      setShareOpen(false);
      setMoreOpen(false);
      return;
    }
    close();
  };
  const toggleDoubleTapZoom = useCallback(() => {
    if (targetZoomRef.current > 1.05) {
      applyZoom(ZOOM_MIN);
    } else {
      applyZoom(2);
    }
  }, [applyZoom]);
  const latest = useRef({ close: dismissOverlaysOrClose, flip, go, zoomIn, zoomOut, resetZoom, applyZoom, index });
  latest.current = { close: dismissOverlaysOrClose, flip, go, zoomIn, zoomOut, resetZoom, applyZoom, index };
  const callClose = useCallback(() => latest.current.close(), []);
  const callFlip = useCallback(() => latest.current.flip(), []);
  const callDoubleTapZoom = useCallback(() => toggleDoubleTapZoom(), [toggleDoubleTapZoom]);
  // 手势松手时位置已经在滑了；点按钮换张则由 position 跟过去
  const callGo = useCallback((target: number) => { settle(target); latest.current.go(target); }, [settle]);
  useAndroidBack(85, true, () => { dismissOverlaysOrClose(); return true; });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        latest.current.close();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        latest.current.zoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        latest.current.zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        latest.current.resetZoom();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        latest.current.go(latest.current.index - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        latest.current.go(latest.current.index + 1);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      latest.current.applyZoom(targetZoomRef.current + delta);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, []);

  const bw = box.w; const bh = box.h;
  const gesture = useMemo(() => {
    const home = () => {
      'worklet';
      scale.value = withSpring(1); tx.value = withSpring(0); ty.value = withSpring(0);
      runOnJS(syncZoomFromGesture)(ZOOM_MIN);
    };
    const pinch = Gesture.Pinch()
      .onStart(() => {
        multi.value = true;
        pinchActive.value = true;
        saved.value = { s: scale.value, x: tx.value, y: ty.value };
      })
      .onUpdate(e => { scale.value = Math.min(4, Math.max(0.8, saved.value.s * e.scale)); })
      .onEnd(() => {
        if (scale.value <= 1.02) home();
        else runOnJS(syncZoomFromGesture)(scale.value);
      })
      .onFinalize(() => {
        if (!pinchActive.value) return;
        pinchActive.value = false;
        if (scale.value <= 1.02) runOnJS(syncZoomFromGesture)(ZOOM_MIN);
        else runOnJS(syncZoomFromGesture)(scale.value);
      });
    const choose = (e: { translationX: number; translationY: number }) => {
      'worklet';
      axis.value = Math.abs(e.translationY) > Math.abs(e.translationX) ? 2 : 1;
      start.value = position.value;
    };
    const pan = Gesture.Pan().maxPointers(1).minDistance(7)
      .onTouchesDown(e => { if (e.numberOfTouches > 1) multi.value = true; })
      .onStart(() => { multi.value = false; axis.value = 0; saved.value = { s: scale.value, x: tx.value, y: ty.value }; })
      .onUpdate(e => {
        if (multi.value) return;
        if (scale.value > 1.02) {
          const ex = (bw * scale.value) / 2; const ey = (bh * scale.value) / 2;
          tx.value = Math.max(-ex, Math.min(ex, saved.value.x + e.translationX));
          ty.value = Math.max(-ey, Math.min(ey, saved.value.y + e.translationY));
          return;
        }
        if (axis.value === 0) {
          // 头一下位移可能是 0，等真动了再定方向
          if (Math.abs(e.translationX) + Math.abs(e.translationY) < 3) return;
          choose(e);
        }
        if (axis.value === 2) ty.value = e.translationY;
        else position.value = rubberPosition(start.value - e.translationX / slot, 0, last);
      })
      .onEnd(e => {
        if (multi.value || scale.value > 1.02) return;
        if (axis.value === 0) choose(e); // 快速一甩，中间没来得及更新
        if (axis.value === 2) {
          if (Math.abs(e.translationY) > 120 || Math.abs(e.velocityY) > 850) runOnJS(callClose)();
          else ty.value = withSpring(0);
          return;
        }
        const target = swipeTarget(Math.round(start.value), e.translationX, e.velocityX, slot / 5, 0, last);
        position.value = withSpring(target, swipeSpring(-e.velocityX / slot));
        runOnJS(callGo)(target);
      })
      .onFinalize((_e, ok) => {
        if (!ok && axis.value === 1) position.value = withSpring(index, swipeSpring());
        if (!ok && axis.value === 2) ty.value = withSpring(0);
        axis.value = 0;
      });
    const doubleTap = Gesture.Tap().numberOfTaps(2).maxDuration(300).maxDistance(16).onEnd((e, ok) => {
      if (!ok) return;
      if (Math.abs(e.x - w / 2) <= bw / 2 && Math.abs(e.y - cy) <= bh / 2) {
        runOnJS(callDoubleTapZoom)();
      }
    });
    const tap = Gesture.Tap().maxDuration(260).maxDistance(7).onEnd((e, ok) => {
      if (!ok) return;
      if (scale.value > 1.02) { home(); return; }
      if (Math.abs(e.x - w / 2) <= bw / 2 && Math.abs(e.y - cy) <= bh / 2) runOnJS(callFlip)();
      else runOnJS(callClose)();
    });
    return Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, tap));
  }, [axis, bh, bw, callClose, callDoubleTapZoom, callFlip, callGo, cy, index, last, multi, pinchActive, position, saved, scale, slot, start, syncZoomFromGesture, tx, ty, w]);

  const fx = from ? from.x + from.w / 2 - w / 2 : 0;
  const fy = from ? from.y + from.h / 2 - cy : 22;
  const fs = from && bw ? from.w / bw : 1;
  const fly = useAnimatedStyle(() => ({
    opacity: from ? interpolate(p0.value, [0, 0.15], [0, 1], Extrapolation.CLAMP) : p0.value,
    transform: [{ translateX: (1 - p0.value) * fx }, { translateY: (1 - p0.value) * fy }, { scale: interpolate(p0.value, [0, 1], [fs, 1]) }],
  }));
  const chrome = useAnimatedStyle(() => ({ opacity: p0.value * interpolate(scale.value, [1.05, 1.2], [1, 0], Extrapolation.CLAMP) }));
  const barOpacity = useAnimatedStyle(() => ({ opacity: p0.value }));
  const { groupName } = p;
  const resolvedCard = useMemo<ClueCard | undefined>(() => {
    if (!clue || !cardActions) return undefined;
    return cardActions.resolveCard(clue.id) ?? {
      cardId: clue.id,
      displayName: `${groupName(clue.group)} ${clue.order}`,
      groupName: clue.group,
      sourceOrder: clue.order,
      hasBack: clue.hasBack,
      isAvailable: !isRecalled,
    };
  }, [clue, cardActions, isRecalled, groupName]);
  const relatedMessages = useMemo(
    () => (clue && cardActions ? cardActions.relatedMessagesForCard(clue.id) : []),
    [clue, cardActions],
  );
  const relatedNotes = useMemo(
    () => (clue && cardActions ? cardActions.relatedNotesForCard(clue.id) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clue, cardActions, cardActions?.notesRevision],
  );
  const relatedCount = relatedMessages.length + relatedNotes.length;
  const moreMenuItems: CardMoreMenuItem[] = [];
  if (clue && cardActions) {
    moreMenuItems.push({
      key: 'related',
      testID: 'card-action-related',
      label: '相关记录',
      active: relatedOpen,
      onPress: () => {
        setShareOpen(false);
        setMoreOpen(false);
        setRelatedOpen((prev) => !prev);
      },
    });
  }
  if (onToGroup) {
    moreMenuItems.push({
      key: 'toGroup',
      testID: 'clue-zoom-to-group',
      label: '去线索页',
      onPress: () => {
        setMoreOpen(false);
        onToGroup();
      },
    });
  } else if (onCompare) {
    moreMenuItems.push({
      key: 'compare',
      testID: 'clue-zoom-compare',
      label: '并排',
      onPress: () => {
        setMoreOpen(false);
        onCompare();
      },
    });
  }
  if (clue && p.onToggleBookmark) {
    moreMenuItems.push({
      key: 'bookmark',
      testID: 'cards-focus-bookmark-btn',
      label: bookmarkLabel(clue),
      active: Boolean(clue.bookmarked),
      onPress: () => p.onToggleBookmark?.(clue.id),
    });
  }
  moreMenuItems.push({
    key: 'rotate',
    testID: 'clue-zoom-rotate',
    label: '旋转',
    onPress: () => setRotateDeg((deg) => (deg + 90) % 360),
  });
  if (!clue) return null;
  const activeCardLabel = p.groupName(clue.group);
  const ownerRoleId = resolvedCard?.recipientRoleId ?? clue.recipientRoleId ?? null;
  const hasOwner = typeof ownerRoleId === 'string' && ownerRoleId.trim().length > 0;
  const barRightOffset = relatedOpen && cardActions && resolvedCard ? getRelatedDrawerWidth(w) : 0;
  return (
    <WebDialogContainer
      visible
      onClose={dismissOverlaysOrClose}
      accessibilityLabel={`${activeCardLabel} 编号 ${clue.order}${isRecalled ? ' 已收回' : ''}`}
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { zIndex: 50 }]}
    >
      <Veil p={p0} />
      <GestureDetector gesture={gesture}>
        <Animated.View collapsable={false} style={[StyleSheet.absoluteFill, fly]}>
          {[index - 1, index, index + 1].map(i => {
            const item = album[i];
            if (!item) return null;
            const b = boxFor(item);
            const itemRecalled = cardActions?.isRecalled(item.id) ?? false;
            return (
              <ZoomSlot key={item.id} i={i} position={position} slot={slot} scale={scale} tx={tx} ty={ty} rotate={rotateSV}
                style={{ left: (w - b.w) / 2, top: cy - b.h / 2, width: b.w, height: b.h }}>
                {itemRecalled ? (
                  <View
                    testID={i === index ? 'viewer-recalled-state' : undefined}
                    style={[
                      styles.recalledCard,
                      {
                        width: b.w,
                        height: b.h,
                        backgroundColor: c.pop,
                        borderColor: c.hair,
                      },
                    ]}
                  >
                    <Text style={[styles.recalledBadge, { color: c.acc }]}>已收回</Text>
                    <Text style={[styles.recalledHint, { color: c.ink2 }]}>
                      主持人已收回这张线索卡，仍可在下方查看相关记录
                    </Text>
                  </View>
                ) : (
                  <FlipCard clue={item} w={b.w} h={b.h} peek={peek && i === index} active={i === index}
                    groupName={p.groupName(item.group)} image={p.image} onShown={p.onShown} onRetryInteract={onRetryInteract} />
                )}
              </ZoomSlot>
            );
          })}
        </Animated.View>
      </GestureDetector>
      <Animated.View pointerEvents="none" style={[styles.title, { top: 26 + dt }, chrome]}>
        <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 20, color: c.ink2 }}>
          {activeCardLabel}　编号 {clue.order}　{positionOf(clue)} / {total}
          {hasOwner && <Text testID={`focus-owner-badge-${clue.id}`} style={{ color: c.acc }}>　专属线索</Text>}
          {isRecalled && '　已收回'}
          {clue.seen && !clue.fresh && <Text testID={`focus-seen-mark-${clue.id}`}>　已看</Text>}
        </Text>
      </Animated.View>
      <Animated.View testID="clue-zoom-bar" pointerEvents="box-none" style={[styles.bar, { bottom: 24 + db, right: barRightOffset }, barOpacity]}>
        {cardActions && resolvedCard ? (
          <View pointerEvents={zoomLevel > 1.05 ? 'none' : 'box-none'} style={styles.actionsStack}>
            <CardActionBar
              card={resolvedCard}
              seen={clue.seen}
              seenTestID="cards-focus-seen-btn"
              isRecalled={isRecalled}
              otherRoles={cardActions.otherRoles}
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
              onPrev={() => go(index - 1)}
              canPrev={index > 0}
              prevTestID="clue-zoom-prev"
              onFlip={() => { if (!isRecalled) { setPeek(false); p.onFlip(clue.id); } }}
              flipLabel={flipLabel(clue)}
              flipDisabled={isRecalled}
              flipTestID="clue-zoom-flip"
              onNext={() => go(index + 1)}
              canNext={index < last}
              nextTestID="clue-zoom-next"
              onToggleSeen={() => p.onToggleSeen(clue.id)}
              onAskHost={() => {
                setShareOpen(false);
                setMoreOpen(false);
                setRelatedOpen(false);
                p.onClose();
                cardActions.onAskHost(clue.id);
              }}
              onAttachToTalkDraft={cardActions.onAttachToTalkDraft ? () => {
                setShareOpen(false);
                setMoreOpen(false);
                setRelatedOpen(false);
                p.onClose();
                cardActions.onAttachToTalkDraft?.(clue.id);
              } : undefined}
              onShareToRole={(role) => cardActions.onShareToRole(resolvedCard, role)}
              onToggleRelated={() => {
                setShareOpen(false);
                setMoreOpen(false);
                setRelatedOpen((prev) => !prev);
              }}
            />
          </View>
        ) : (
          <View pointerEvents={zoomLevel > 1.05 ? 'none' : 'box-none'} style={styles.actionsStack}>
            {moreOpen ? (
              <View testID="card-more-menu" style={[styles.fallbackMoreMenu, { backgroundColor: c.pop, borderColor: c.hair }]}>
                {moreMenuItems.map((item) => (
                  <Pressable
                    key={item.key}
                    testID={item.testID ?? `card-more-${item.key}`}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    onPress={() => {
                      setMoreOpen(false);
                      item.onPress();
                    }}
                    style={styles.fallbackMoreItem}
                  >
                    <Text style={{ fontFamily: SONG, fontSize: 16, fontWeight: '600', color: item.active ? c.acc : c.ink }}>
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Capsule style={styles.zoomBarCapsule}>
              <IconButton testID="clue-zoom-prev" icon="prv" label="上一张" disabled={index === 0} onPress={() => go(index - 1)} />
              <IconButton testID="clue-zoom-flip" icon="flip" label={flipLabel(clue)} disabled={isRecalled} onPress={() => { if (!isRecalled) { setPeek(false); p.onFlip(clue.id); } }} />
              <TextButton testID="cards-focus-seen-btn" text={seenLabel(clue)} on={clue.seen} {...toggleButtonA11y(clue.seen)}
                onPress={() => p.onToggleSeen(clue.id)} style={{ paddingHorizontal: 14 }} />
              <IconButton testID="card-action-more" icon="more" label="更多" on={moreOpen} onPress={() => setMoreOpen((prev) => !prev)} />
              <IconButton testID="clue-zoom-next" icon="nxt" label="下一张" disabled={index === last} onPress={() => go(index + 1)} />
            </Capsule>
          </View>
        )}
      </Animated.View>
      {relatedOpen && cardActions && resolvedCard ? (
        <View style={[StyleSheet.absoluteFill, styles.relatedDrawerOverlay]} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭相关记录"
            onPress={() => setRelatedOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <CardRelatedRecordsSheet
            cardTitle={`${activeCardLabel}　编号 ${clue.order}`}
            messages={relatedMessages}
            notes={relatedNotes}
            onJumpToChannel={(channel, sequence) => {
              setRelatedOpen(false);
              p.onClose();
              cardActions.onJumpToChannel(channel, sequence);
            }}
            onAddNote={(text) => cardActions.onAddCardNote(clue.id, text)}
            onClose={() => setRelatedOpen(false)}
          />
        </View>
      ) : null}
    </WebDialogContainer>
  );
}

function ZoomSlot({ i, position, slot, scale, tx, ty, rotate, style, children }: {
  i: number; position: SharedValue<number>; slot: number; scale: SharedValue<number>; tx: SharedValue<number>; ty: SharedValue<number>;
  rotate: SharedValue<number>; style: ViewStyle; children: React.ReactNode;
}) {
  const move = useAnimatedStyle(() => {
    const d = i - position.value;
    const center = Math.max(0, 1 - Math.abs(d));
    return {
      opacity: interpolate(Math.abs(d), [0.75, 1], [1, 0], Extrapolation.CLAMP),
      transform: [
        { translateX: d * slot + tx.value * center },
        { translateY: ty.value * center },
        { scale: 1 + (scale.value - 1) * center },
        { rotate: `${rotate.value * center}deg` },
      ],
    };
  });
  return <Animated.View style={[styles.slot, style, move]}>{children}</Animated.View>;
}

/** 两张并排。每张自己翻面、缩放、标已看过。 */
export function ClueCompare({ first, second, onSwap, ...p }: Shared & { first: V2Clue; second: V2Clue; onSwap: () => void }) {
  const { tall, db } = useV2();
  const [activePane, setActivePane] = useState<0 | 1>(0);
  const [zoomLevels, setZoomLevels] = useState<[number, number]>([ZOOM_MIN, ZOOM_MIN]);
  useAndroidBack(85, true, () => { p.onClose(); return true; });

  useEffect(() => {
    setZoomLevels([ZOOM_MIN, ZOOM_MIN]);
  }, [first.id, second.id]);

  const setPaneZoom = useCallback((paneIdx: 0 | 1, next: number) => {
    const clamped = clampZoom(next);
    setZoomLevels(prev => (paneIdx === 0 ? [clamped, prev[1]] : [prev[0], clamped]));
  }, []);

  const latest = useRef({ onClose: p.onClose, activePane, zoomLevels, setPaneZoom });
  latest.current = { onClose: p.onClose, activePane, zoomLevels, setPaneZoom };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const cur = latest.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        cur.onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setActivePane(0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setActivePane(1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        cur.setPaneZoom(cur.activePane, cur.zoomLevels[cur.activePane] + ZOOM_STEP);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        cur.setPaneZoom(cur.activePane, cur.zoomLevels[cur.activePane] - ZOOM_STEP);
      } else if (e.key === '0') {
        e.preventDefault();
        cur.setPaneZoom(cur.activePane, ZOOM_MIN);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const stack = tall && Math.max(first.ratio, second.ratio) > 1;
  return (
    <WebDialogContainer
      visible
      onClose={p.onClose}
      accessibilityLabel="并排查看线索卡"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { zIndex: 50 }]}
    >
      <Veil />
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="关闭并排查看" {...WEB_NON_FOCUSABLE_PROPS} onPress={p.onClose} />
      <View testID="comparison-panes" pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.center, { flexDirection: stack ? 'column' : 'row', gap: stack ? 8 : 40, paddingBottom: 56 + db }]}>
        {[first, second].map((clue, i) => {
          const paneIdx = (i === 0 ? 0 : 1) as 0 | 1;
          return (
            <Pane
              key={clue.id}
              paneIndex={paneIdx}
              clue={clue}
              name={i ? '第二张' : '第一张'}
              stack={stack}
              zoomLevel={zoomLevels[paneIdx]}
              onZoomChange={next => {
                setActivePane(paneIdx);
                setPaneZoom(paneIdx, next);
              }}
              {...p}
            />
          );
        })}
      </View>
      <View pointerEvents="box-none" style={[styles.bar, { bottom: 24 + db }]}>
        <Capsule>
          <TextButton text="换一张" onPress={onSwap} style={{ paddingHorizontal: 14 }} />
          <TextButton text="不并排了" onPress={p.onClose} style={{ paddingHorizontal: 14 }} />
          <IconButton testID="clue-compare-close" icon="x" label="关闭" onPress={p.onClose} />
        </Capsule>
      </View>
    </WebDialogContainer>
  );
}

function Pane({
  paneIndex,
  clue,
  name,
  stack,
  zoomLevel,
  onZoomChange,
  ...p
}: Shared & {
  paneIndex: 0 | 1;
  clue: V2Clue;
  name: string;
  stack: boolean;
  zoomLevel: number;
  onZoomChange: (next: number) => void;
}) {
  const { c, w, h, s, tall, reduced } = useV2();
  const [peek, setPeek] = usePeek();
  const r = faceRatio(clue);
  // 设计稿：横屏竖卡宽 424、横卡宽 540；竖屏 370、640
  const wanted = (clue.ratio > 1 ? (tall ? 640 : 540) : tall ? 370 : 424) * s;
  const room = (stack ? h / 2 : h) - 230;
  const width = Math.min(wanted, stack ? w - 60 : (w - 100) / 2, room * r);
  const height = width / r;
  const scale = useSharedValue(zoomLevel);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const saved = useSharedValue({ s: 1, x: 0, y: 0 });
  const multi = useSharedValue(false);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const prevShowBackRef = useRef(clue.showBack);
  useEffect(() => {
    scale.value = reduced ? zoomLevel : withTiming(zoomLevel);
    if (zoomLevel <= 1.02) {
      x.value = reduced ? 0 : withTiming(0);
      y.value = reduced ? 0 : withTiming(0);
    }
  }, [zoomLevel, reduced, scale, x, y]);
  useEffect(() => {
    if (prevShowBackRef.current === clue.showBack) return;
    prevShowBackRef.current = clue.showBack;
    onZoomChangeRef.current(ZOOM_MIN);
    scale.value = 1; x.value = 0; y.value = 0;
  }, [clue.showBack, scale, x, y]);
  const suppressTapUntil = useRef(0);
  const onRetryInteract = useCallback(() => { suppressTapUntil.current = Date.now() + 400; }, []);
  const tapped = useRef(() => {});
  tapped.current = () => {
    if (Date.now() < suppressTapUntil.current) return;
    setPeek(false);
    p.onFlip(clue.id);
  };
  const callTap = useCallback(() => tapped.current(), []);
  const syncZoom = useCallback((next: number) => onZoomChangeRef.current(next), []);
  const gesture = useMemo(() => {
    const bound = (value: number, length: number) => {
      'worklet';
      const edge = (length * (scale.value - 1)) / 2;
      return Math.max(-edge, Math.min(edge, value));
    };
    const pinch = Gesture.Pinch()
      .onStart(() => { multi.value = true; saved.value = { s: scale.value, x: x.value, y: y.value }; })
      .onUpdate(e => {
        scale.value = Math.max(1, Math.min(4, saved.value.s * e.scale));
        x.value = bound(saved.value.x, width); y.value = bound(saved.value.y, height);
      })
      .onFinalize(() => {
        if (!multi.value) return;
        multi.value = false;
        runOnJS(syncZoom)(scale.value);
      });
    const pan = Gesture.Pan().maxPointers(1).minDistance(7)
      .onStart(() => { saved.value = { s: scale.value, x: x.value, y: y.value }; })
      .onUpdate(e => {
        if (multi.value || scale.value <= 1) return;
        x.value = bound(saved.value.x + e.translationX, width); y.value = bound(saved.value.y + e.translationY, height);
      });
    const tap = Gesture.Tap().maxDuration(260).maxDistance(7).onEnd((_e, ok) => {
      if (!ok || multi.value) return;
      if (scale.value > 1) {
        scale.value = withTiming(1); x.value = withTiming(0); y.value = withTiming(0);
        runOnJS(syncZoom)(1);
      } else {
        runOnJS(callTap)();
      }
    });
    return Gesture.Simultaneous(pinch, pan, tap);
  }, [callTap, height, multi, saved, scale, syncZoom, width, x, y]);
  const zoom = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));
  return (
    <Rise from={22} duration={350} style={{ alignItems: 'center', gap: 10 }}>
      <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink2 }}>{p.groupName(clue.group)}　编号 {clue.order}</Text>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={{ width, height }}>
          <Animated.View style={zoom}>
            <FlipCard clue={clue} w={width} h={height} peek={peek} active groupName={p.groupName(clue.group)} image={p.image} onShown={p.onShown} onRetryInteract={onRetryInteract} />
          </Animated.View>
        </View>
      </GestureDetector>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
        <IconButton icon="flip" size={20} label={`${name}，${flipLabel(clue)}`} onPress={() => { setPeek(false); p.onFlip(clue.id); }} />
        {p.onToggleBookmark && (
          <IconButton testID={`compare-bookmark-btn-${clue.id}`} icon={clue.bookmarked ? 'starFill' : 'star'} size={20}
            label={`${name}，${bookmarkLabel(clue)}`} on={!!clue.bookmarked} {...toggleButtonA11y(!!clue.bookmarked)}
            onPress={() => p.onToggleBookmark?.(clue.id)} />
        )}
        <TextButton text={seenLabel(clue)} label={`${seenLabel(clue)}，${name}`} on={clue.seen} {...toggleButtonA11y(clue.seen)}
          onPress={() => p.onToggleSeen(clue.id)} textStyle={{ fontSize: 17 }} />
        <IconButton
          testID={`clue-compare-pane-${paneIndex}-zoom-out`}
          icon="zoomOut"
          size={20}
          label={`${name}，缩小`}
          disabled={zoomLevel <= ZOOM_MIN}
          onPress={() => onZoomChange(zoomLevel - ZOOM_STEP)}
        />
        <IconButton
          testID={`clue-compare-pane-${paneIndex}-zoom-reset`}
          icon="re"
          size={20}
          label={`${name}，重置缩放`}
          disabled={zoomLevel <= ZOOM_MIN}
          onPress={() => onZoomChange(ZOOM_MIN)}
        />
        <IconButton
          testID={`clue-compare-pane-${paneIndex}-zoom-in`}
          icon="zoomIn"
          size={20}
          label={`${name}，放大`}
          disabled={zoomLevel >= ZOOM_MAX}
          onPress={() => onZoomChange(zoomLevel + ZOOM_STEP)}
        />
      </View>
    </Rise>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  slot: { position: 'absolute' },
  title: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  bar: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 12, gap: 8 },
  actionsStack: { width: '100%', alignItems: 'center', gap: 8 },
  relatedDrawerOverlay: { zIndex: 62 },
  fallbackMoreMenu: {
    minWidth: 164,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  fallbackMoreItem: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
  },
  recalledCard: {
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 10,
  },
  recalledBadge: {
    fontFamily: SONG,
    fontSize: 24,
    fontWeight: '700',
  },
  recalledHint: {
    fontFamily: SONG,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  zoomBarCapsule: { flexWrap: 'wrap', justifyContent: 'center', maxWidth: '100%' },
});
