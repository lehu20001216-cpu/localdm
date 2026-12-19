import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDecay,
  withDelay,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { ClueThumb, type CardNode, type ClueImage, type V2Clue } from '../v2/ClueCard';
import { FAN_STATIC_MAX, slidingFan, slidingSlot, staticFan, type FanSlot } from '../v2/fanLayout';
import { IconButton, Tabs } from '../v2/kit';
import { MOTION } from '../v2/motion';
import { SONG, useV2 } from '../v2/theme';
import { BackdropBlur } from './kitExtra';

const SIDE_TABS = [
  ['front', '正面'],
  ['back', '反面'],
] as const;

/** 对话页点击多张线索堆叠打开的「公开线索画廊」（对照 .ga）。 */
export function ClueFanGallery({
  visible,
  clues,
  image,
  groupName,
  side,
  onChangeSide,
  onOpenCard,
  onClose,
}: {
  visible: boolean;
  clues: readonly V2Clue[];
  image: ClueImage;
  groupName: (group: string) => string;
  side: 'front' | 'back';
  onChangeSide: (side: 'front' | 'back') => void;
  onOpenCard: (clue: V2Clue, node: CardNode | null) => void;
  onClose: () => void;
}) {
  const { c, w, h, s, tall, dt, db } = useV2();
  const [internalSide, setInternalSide] = useState<'front' | 'back'>('front');
  const activeSide = side ?? internalSide;
  const handleSide = (next: 'front' | 'back') => {
    setInternalSide(next);
    onChangeSide?.(next);
  };

  useAndroidBack(70, visible, () => {
    onClose();
    return true;
  });

  // 切到反面时：双面卡翻到背面，单面卡盖回卡背；切到正面时展示正面（公开画廊不标未读圆点）
  const shownClues = useMemo(
    () =>
      clues.map(clue => ({
        ...clue,
        showBack: clue.hasBack ? activeSide === 'back' : activeSide === 'front',
        seen: true,
        fresh: false,
      })),
    [clues, activeSide],
  );

  if (!visible || !clues.length) return null;

  const top = 90 + dt;
  const bottom = 40 + db;
  const fanH = h - top - bottom;
  const useSliding = shownClues.length > FAN_STATIC_MAX;

  return (
    <WebDialogContainer
      visible={visible}
      onClose={onClose}
      accessibilityLabel="公开线索"
      accessibilityViewIsModal
      testID="chat-fan-gallery"
      style={[StyleSheet.absoluteFill, { zIndex: 48 }]}
    >
      <BackdropBlur opacity={0.93} blurPx={26} onPress={onClose} label="关闭线索画廊" />
      <View style={[styles.hd, { top: 16 + dt }]}>
        <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 26, color: c.ink }}>公开线索</Text>
        <View style={{ flex: 1 }}>
          <Tabs testID="gallery-side" items={SIDE_TABS} value={activeSide} onChange={handleSide} />
        </View>
        <IconButton testID="gallery-close-btn" icon="x" label="关闭线索画廊" onPress={onClose} />
      </View>

      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top, bottom }}>
        {useSliding ? (
          <SlidingGallery clues={shownClues} image={image} groupName={groupName} onOpen={onOpenCard} onBlank={onClose} w={w} h={fanH} s={s} tall={tall} />
        ) : (
          <StaticGallery clues={shownClues} image={image} groupName={groupName} onOpen={onOpenCard} onBlank={onClose} w={w} h={fanH} s={s} tall={tall} />
        )}
      </View>
    </WebDialogContainer>
  );
}

function useDealProgress(k: number) {
  const { reduced } = useV2();
  const p = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    const delayMs = Math.min(k, 8) * APP_MOTION.stagger.duration;
    p.value = reduced ? 1 : withDelay(delayMs, withTiming(1, MOTION.deal));
  }, [p, reduced, k]);
  return p;
}

function GalleryCard({ k, slot, cw, ch, children }: { k: number; slot: FanSlot; cw: number; ch: number; children: React.ReactNode }) {
  const p = useDealProgress(k);
  const style = useAnimatedStyle(() => ({
    opacity: p.value,
    transform: [
      { translateX: slot.x * p.value },
      { translateY: 90 + (slot.y - 90) * p.value },
      { rotate: `${slot.rotate * p.value}deg` },
    ],
  }));
  return <Animated.View style={[styles.card, { marginLeft: -cw / 2, marginTop: -ch / 2 }, style]}>{children}</Animated.View>;
}

function StaticGallery({
  clues,
  image,
  groupName,
  onOpen,
  onBlank,
  w,
  h,
  s,
  tall,
}: {
  clues: readonly V2Clue[];
  image: ClueImage;
  groupName: (g: string) => string;
  onOpen: (clue: V2Clue, node: CardNode | null) => void;
  onBlank: () => void;
  w: number;
  h: number;
  s: number;
  tall: boolean;
}) {
  const ratios = clues.map(c => (c.hasBack && c.showBack ? c.backRatio : c.ratio));
  const { cardHeight, slots } = staticFan(ratios, {
    width: w - (tall ? 64 : 144),
    height: h - (tall ? 40 : 20),
    maxCard: (tall ? 470 : 430) * s,
  });
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable accessibilityRole="button" accessibilityLabel="关闭线索画廊" onPress={onBlank} style={StyleSheet.absoluteFill} />
      {clues.map((clue, k) => (
        <GalleryCard key={clue.id} k={k} slot={slots[k]!} cw={cardHeight * ratios[k]!} ch={cardHeight}>
          <ClueThumb clue={clue} height={cardHeight} radius={12} shadow image={image} groupName={groupName(clue.group)} onOpen={onOpen} />
        </GalleryCard>
      ))}
    </View>
  );
}

function SlidingCard({
  k,
  center,
  offset,
  width,
  cw,
  ch,
  children,
}: {
  k: number;
  center: number;
  offset: SharedValue<number>;
  width: number;
  cw: number;
  ch: number;
  children: React.ReactNode;
}) {
  const p = useDealProgress(k);
  const style = useAnimatedStyle(() => {
    const slot = slidingSlot(center, offset.value, width);
    return {
      opacity: p.value,
      transform: [
        { translateX: slot.x },
        { translateY: 90 + (slot.y - 90) * p.value },
        { rotate: `${slot.rotate * p.value}deg` },
      ],
    };
  });
  return <Animated.View style={[styles.card, { marginLeft: -cw / 2, marginTop: -ch / 2 }, style]}>{children}</Animated.View>;
}

function SlidingGallery({
  clues,
  image,
  groupName,
  onOpen,
  onBlank,
  w,
  h,
  s,
  tall,
}: {
  clues: readonly V2Clue[];
  image: ClueImage;
  groupName: (g: string) => string;
  onOpen: (clue: V2Clue, node: CardNode | null) => void;
  onBlank: () => void;
  w: number;
  h: number;
  s: number;
  tall: boolean;
}) {
  const cardHeight = Math.min((tall ? 430 : 330) * s, h * 0.8);
  const width = w - (tall ? 64 : 124);
  const { centers, max } = slidingFan(
    clues.map(c => (c.hasBack && c.showBack ? c.backRatio : c.ratio)),
    cardHeight,
    width,
  );
  const offset = useSharedValue(0);
  const start = useSharedValue(0);
  useEffect(() => {
    offset.value = Math.min(offset.value, max);
  }, [max, offset]);
  const swipe = Gesture.Pan()
    .activeOffsetX([-10, 10])
    .failOffsetY([-30, 30])
    .onStart(() => {
      start.value = offset.value;
    })
    .onUpdate(e => {
      const raw = start.value - e.translationX;
      offset.value = raw < 0 ? raw * 0.4 : raw > max ? max + (raw - max) * 0.4 : raw;
    })
    .onEnd(e => {
      const raw = start.value - e.translationX;
      if (raw < 0 || raw > max) offset.value = withTiming(raw < 0 ? 0 : max, MOTION.deal);
      else offset.value = withDecay({ velocity: -e.velocityX, clamp: [0, max] });
    });
  return (
    <GestureDetector gesture={swipe}>
      <View collapsable={false} style={StyleSheet.absoluteFill}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭线索画廊" onPress={onBlank} style={StyleSheet.absoluteFill} />
        {clues.map((clue, k) => {
          const cw = cardHeight * (clue.hasBack && clue.showBack ? clue.backRatio : clue.ratio);
          return (
            <SlidingCard key={clue.id} k={k} center={centers[k]!} offset={offset} width={width} cw={cw} ch={cardHeight}>
              <ClueThumb clue={clue} height={cardHeight} radius={12} shadow image={image} groupName={groupName(clue.group)} onOpen={onOpen} />
            </SlidingCard>
          );
        })}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  hd: {
    position: 'absolute',
    left: 48,
    right: 26,
    height: 52,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 30,
  },
  card: {
    position: 'absolute',
    left: '50%',
    top: '50%',
  },
});
