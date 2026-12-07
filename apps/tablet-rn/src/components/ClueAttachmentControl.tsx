import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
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
import { withAlpha } from './chatPalette';
import { GlassSurface } from './GlassSurface';
import { NightFilterImage } from './NightFilterImage';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import type { ClueCard } from '../data/models';
import { cardImageSource, isCardFaceVisible } from '../data/pageImages';
import { useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';
import { playSfx } from '../utils/sfx';
import { alpha as designAlpha } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';

export interface ClueFlyGhost {
  id: string;
  fromX: number;
  fromY: number;
  width: number;
  height: number;
  toX: number;
  toY: number;
}

const EASE_POP = EASE.overshoot2;

/**
 * 输入栏左侧「引用线索」圆形按钮。
 */
export function ClueAttachButton({
  active,
  disabled,
  size = 40,
  onPress,
}: {
  active: boolean;
  disabled?: boolean;
  size?: number;
  onPress: () => void;
}) {
  const palette = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="引用线索"
      testID="clue-attach-btn"
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.circleBtn,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: active ? palette.brass : withAlpha(palette.ink, 0.08),
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <AppIcon
        name="cards"
        size={17}
        strokeWidth={1.6}
        color={active ? palette.on : palette.ink2}
      />
    </Pressable>
  );
}

function ComposerChipItem({
  card,
  onRemove,
}: {
  card: ClueCard;
  onRemove: () => void;
}) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const badgeMotion = designAnimation('t6pop', '#t6s5 .cchip', { reducedMotion });

  return (
    <MotionView testID={`clue-chip-pop-${card.cardId}`} style={badgeMotion}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`移除引用 ${card.displayName}`}
        onPress={onRemove}
        style={({ pressed }) => [
          styles.cchip,
          {
            backgroundColor: withAlpha(palette.brass, 0.16),
            borderColor: withAlpha(palette.brass, 0.48),
            opacity: pressed ? 0.76 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.miniCard,
            {
              backgroundColor: palette.paper,
              borderColor: withAlpha(palette.paperInk, 0.25),
            },
          ]}
        >
          <View
            style={[
              styles.miniLine1,
              { backgroundColor: withAlpha(palette.paperInk, 0.45) },
            ]}
          />
          <View
            style={[
              styles.miniLine2,
              { backgroundColor: withAlpha(palette.paperInk, 0.28) },
            ]}
          />
        </View>
        <Text
          style={[styles.cchipText, { color: palette.ink, fontFamily: FONT.sans }]}
          numberOfLines={1}
        >
          {card.displayName}
        </Text>
      </Pressable>
    </MotionView>
  );
}

/**
 * 输入框内部紧凑已选线索胶囊条（`.cmp-chips`）。
 */
export function ClueComposerChips({
  cards,
  onRemoveCard,
}: {
  cards: readonly ClueCard[];
  onRemoveCard: (cardId: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <View style={styles.cmpChips}>
      {cards.map((card) => (
        <ComposerChipItem
          key={card.cardId}
          card={card}
          onRemove={() => onRemoveCard(card.cardId)}
        />
      ))}
    </View>
  );
}

function CluePickerThumb({
  card,
  index,
  orderNumber,
  width,
  onPress,
  registerRef,
}: {
  card: ClueCard;
  index: number;
  orderNumber: number;
  width: number;
  onPress: () => void;
  registerRef: (
    cardId: string,
    node: { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null,
  ) => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const selected = orderNumber > 0;
  const badgeScale = useSharedValue(selected ? 1 : 0);

  useEffect(() => {
    if (reducedMotion) {
      badgeScale.value = selected ? 1 : 0;
      return;
    }
    badgeScale.value = withTiming(selected ? 1 : 0, timing('common.overshoot2380'));
  }, [badgeScale, reducedMotion, selected]);

  const ordStyle = useAnimatedStyle(() => ({
    transform: [{ scale: badgeScale.value }],
  }));

  const src = resolveImageSource(cardImageSource(app, card.cardId, 'front'));
  const line3Widths: readonly number[] = [70, 62, 76, 54];
  const line3Pct = `${line3Widths[index % line3Widths.length]}%` as `${number}%`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`引用 ${card.displayName}`}
      testID={`clue-thumb-${card.cardId}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.cthumb,
        {
          width,
          backgroundColor: withAlpha(palette.panel, 0.82),
          borderColor: selected ? palette.brass : withAlpha(palette.ink, 0.12),
          transform: [{ translateY: selected ? -2 : 0 }],
          opacity: pressed ? 0.88 : 1,
          ...(selected
            ? {
                shadowColor: palette.brass,
                shadowOffset: { width: 0, height: 10 },
                shadowOpacity: 0.45,
                shadowRadius: 12,
                elevation: 5,
              }
            : null),
        },
      ]}
    >
      <View
        ref={(node) => registerRef(card.cardId, node as never)}
        collapsable={false}
        style={[
          styles.art,
          {
            backgroundColor: palette.paper,
            borderColor: withAlpha(palette.paperInk, 0.2),
          },
        ]}
      >
        {!src ? (
          <>
            <View
              style={[
                styles.artLineHead,
                { backgroundColor: withAlpha(palette.paperInk, 0.48) },
              ]}
            />
            <View
              style={[
                styles.artLine,
                { width: '100%', backgroundColor: withAlpha(palette.paperInk, 0.22) },
              ]}
            />
            <View
              style={[
                styles.artLine,
                { width: line3Pct, backgroundColor: withAlpha(palette.paperInk, 0.22) },
              ]}
            />
          </>
        ) : !isCardFaceVisible(card, app.cardView(card.cardId).showBack) ? (
          <SingleSideCardCover card={card} mini />
        ) : (
          <NightFilterImage
            source={src}
            nightMode={app.night}
            contentFit="cover"
            style={StyleSheet.absoluteFill}
          />
        )}
      </View>

      <Text style={[styles.nm, { color: palette.ink, fontFamily: FONT.sans }]} numberOfLines={1}>
        {card.displayName}
      </Text>
      <Text style={[styles.cat, { color: palette.ink3, fontFamily: FONT.sans }]} numberOfLines={1}>
        {card.groupName}
      </Text>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.ord,
          { backgroundColor: palette.brass },
          ordStyle,
        ]}
      >
        <Text style={[styles.ordTxt, { color: palette.on, fontFamily: FONT.sans }, FONT.tabularNums]}>
          {selected ? String(orderNumber) : ''}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

function FlyGhostCard({ ghost }: { ghost: ClueFlyGhost }) {
  const palette = useTheme();
  const prog = useSharedValue(0);

  useEffect(() => {
    prog.value = withTiming(1, timing('common.snap520'));
  }, [prog]);

  const animStyle = useAnimatedStyle(() => {
    const tx = interpolate(prog.value, [0, 1], [0, ghost.toX - ghost.fromX], Extrapolation.CLAMP);
    const ty = interpolate(prog.value, [0, 1], [0, ghost.toY - ghost.fromY], Extrapolation.CLAMP);
    const sc = interpolate(prog.value, [0, 1], [1, 0.24], Extrapolation.CLAMP);
    const op = interpolate(prog.value, [0, 0.25, 1], [1, 0.92, 0], Extrapolation.CLAMP);
    return {
      opacity: op,
      transform: [{ translateX: tx }, { translateY: ty }, { scale: sc }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.flyGhost,
        {
          left: ghost.fromX,
          top: ghost.fromY,
          width: ghost.width,
          height: ghost.height,
          backgroundColor: palette.paper,
          borderColor: palette.brass,
        },
        animStyle,
      ]}
    />
  );
}

/**
 * 飞向输入框的缩略图幽灵浮层（`t6s5`）。
 */
export function ClueFlyGhostsOverlay({ ghosts }: { ghosts: readonly ClueFlyGhost[] }) {
  if (ghosts.length === 0) return null;
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {ghosts.map((g) => (
          <FlyGhostCard key={g.id} ghost={g} />
        ))}
      </View>
    </Modal>
  );
}

/**
 * 4 列网格线索多选浮层（`t6s5`）。
 *
 * 同时兼容外部传入多选 `draftCardIds` / `onToggleDraftCard` / `onConfirmCards`，
 * 以及单选兼容回调 `selectedCard` / `onSelectCard` / `onClearCard`。
 */
export function ClueAttachmentTray({
  cards,
  selectedCard = null,
  selectedCardIds,
  draftCardIds,
  pickerOpen,
  onToggleDraftCard,
  onConfirmCards,
  onSelectCard,
  onClearCard,
  onClosePicker,
  getComposerTargetRect,
}: {
  cards: readonly ClueCard[];
  selectedCard?: ClueCard | null;
  selectedCardIds?: readonly string[];
  draftCardIds?: readonly string[];
  pickerOpen: boolean;
  onToggleDraftCard?: (cardId: string) => void;
  onConfirmCards?: (cardIds: string[], ghosts: ClueFlyGhost[]) => void;
  onSelectCard?: (cardId: string) => void;
  onClearCard?: () => void;
  onClosePicker: () => void;
  getComposerTargetRect?: () => { x: number; y: number } | null;
}) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width: winW, height: winH } = useWindowDimensions();
  const [mounted, setMounted] = useState(pickerOpen);
  const [gridW, setGridW] = useState(820);
  // 网格宽度用 ref 先去重：onLayout 在 web（ResizeObserver）与 jsdom 的 mock 里可能每次提交都触发，
  // 直接 setState 会形成「渲染 → onLayout → setState」循环（richChatUi 曾因此 OOM）。
  const gridWRef = useRef(820);
  const [localDraftIds, setLocalDraftIds] = useState<string[]>([]);
  const artRefs = useRef<
    Record<
      string,
      { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null
    >
  >({});

  const slideProg = useSharedValue(pickerOpen ? 1 : 0);
  // SharedValue 在 Reanimated 里是稳定引用，不进 effect 依赖；测试/等效实现里它是新对象，
  // 放进依赖会让 effect 每次渲染都重跑 → 无谓 setState 循环。
  const slideProgRef = useRef(slideProg);
  slideProgRef.current = slideProg;
  const pickerWasOpenRef = useRef(false);

  const activeDraftIds = draftCardIds ?? localDraftIds;

  useEffect(() => {
    const prog = slideProgRef.current;
    if (pickerOpen) {
      const justOpened = !pickerWasOpenRef.current;
      pickerWasOpenRef.current = true;
      setMounted(true);
      if (justOpened && draftCardIds === undefined) {
        const init = selectedCardIds
          ? [...selectedCardIds]
          : selectedCard
            ? [selectedCard.cardId]
            : [];
        setLocalDraftIds(init);
      }
      if (reducedMotion) {
        prog.value = 1;
      } else {
        prog.value = withTiming(1, timing('common.settle480'));
      }
    } else if (pickerWasOpenRef.current || mounted) {
      pickerWasOpenRef.current = false;
      if (reducedMotion) {
        prog.value = 0;
        setMounted(false);
        return;
      }
      prog.value = withTiming(0, timing('common.settle350'));
      const timer = setTimeout(() => setMounted(false), 360);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [draftCardIds, mounted, pickerOpen, reducedMotion, selectedCard, selectedCardIds]);

  const pickerAnimStyle = useAnimatedStyle(() => {
    const ty = interpolate(slideProg.value, [0, 1], [38, 0], Extrapolation.CLAMP);
    const op = interpolate(slideProg.value, [0, 0.72], [0, 1], Extrapolation.CLAMP);
    return {
      opacity: op,
      transform: [{ translateY: ty }],
    };
  });

  if (!mounted && (!selectedCard || selectedCardIds !== undefined)) return null;

  const cols = winW >= 620 ? 4 : 2;
  const gridGap = 12;
  const itemW = Math.max(120, Math.floor((gridW - gridGap * (cols - 1)) / cols));

  const toggleDraft = (cardId: string) => {
    playSfx('tap');
    if (onToggleDraftCard) {
      onToggleDraftCard(cardId);
      return;
    }
    setLocalDraftIds((prev) =>
      prev.includes(cardId) ? prev.filter((id) => id !== cardId) : [...prev, cardId],
    );
  };

  const handleConfirm = () => {
    if (activeDraftIds.length === 0) return;
    playSfx('tap');
    const target = getComposerTargetRect?.() ?? {
      x: winW >= 900 ? 228 : 108,
      y: winH - 132,
    };

    const finish = (ghosts: ClueFlyGhost[]) => {
      if (onConfirmCards) {
        onConfirmCards([...activeDraftIds], ghosts);
      } else if (onSelectCard && activeDraftIds[0]) {
        onSelectCard(activeDraftIds[0]);
        onClosePicker();
      }
    };

    const measurable = activeDraftIds.filter((id) => {
      const n = artRefs.current[id];
      return Boolean(n && typeof n.measureInWindow === 'function');
    });

    if (measurable.length === 0) {
      finish([]);
      return;
    }

    void Promise.all(
      activeDraftIds.map(
        (cardId) =>
          new Promise<ClueFlyGhost | null>((resolve) => {
            const node = artRefs.current[cardId];
            if (node && typeof node.measureInWindow === 'function') {
              node.measureInWindow((fx, fy, fw, fh) => {
                if (fw > 0 && fh > 0) {
                  resolve({
                    id: `${cardId}-${Date.now()}`,
                    fromX: fx,
                    fromY: fy,
                    width: fw,
                    height: fh,
                    toX: target.x - fw / 2,
                    toY: target.y - fh / 2,
                  });
                } else {
                  resolve(null);
                }
              });
            } else {
              resolve(null);
            }
          }),
      ),
    ).then((maybeGhosts) => {
      finish(maybeGhosts.filter((g): g is ClueFlyGhost => g !== null));
    });
  };

  return (
    <View style={styles.tray}>
      {mounted ? (
        <Animated.View style={pickerAnimStyle}>
          <GlassSurface
            borderRadius={24}
            style={[
              styles.pickerCard,
              {
                borderColor: palette.glassBorder,
                backgroundColor: palette.isDark ? designAlpha(APP_COLORS.tint1A0A0E, 0.88) : designAlpha(APP_COLORS.tintFFFAF4, 0.94),
              },
            ]}
          >
            <View style={styles.phdr}>
              <View style={styles.ttlRow}>
                <Text style={[styles.ttl, { color: palette.ink, fontFamily: FONT.sans }]}>
                  选择要引用的线索
                </Text>
                <Text style={[styles.cnt, { color: palette.ink3, fontFamily: FONT.sans }]}>
                  {activeDraftIds.length > 0 ? `已选 ${activeDraftIds.length} 张` : '未选择'}
                </Text>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="附上"
                testID="clue-picker-confirm"
                disabled={activeDraftIds.length === 0}
                onPress={handleConfirm}
                style={[
                  styles.attachCta,
                  {
                    backgroundColor: palette.brass,
                    opacity: activeDraftIds.length > 0 ? 1 : 0.38,
                  },
                ]}
              >
                <Text style={[styles.attachCtaTxt, { color: palette.on, fontFamily: FONT.sans }]}>
                  附上
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭线索选择"
                testID="clue-picker-close"
                onPress={() => {
                  playSfx('tap');
                  onClosePicker();
                }}
              >
                <GlassSurface borderRadius={17} style={styles.pclose}>
                  <View style={styles.pcloseInner}>
                    <AppIcon name="x" size={15} strokeWidth={1.7} color={palette.ink2} />
                  </View>
                </GlassSurface>
              </Pressable>
            </View>

            <ScrollView
              style={styles.pickerScroll}
              keyboardShouldPersistTaps="handled"
            >
              <View
                style={styles.pgrid}
                onLayout={(e) => {
                  const next = e.nativeEvent.layout.width;
                  if (next > 0 && Math.abs(gridWRef.current - next) >= 1) {
                    gridWRef.current = next;
                    setGridW(next);
                  }
                }}
              >
                {cards.map((card, index) => {
                  const selIdx = activeDraftIds.indexOf(card.cardId);
                  return (
                    <CluePickerThumb
                      key={card.cardId}
                      card={card}
                      index={index}
                      orderNumber={selIdx >= 0 ? selIdx + 1 : 0}
                      width={itemW}
                      onPress={() => toggleDraft(card.cardId)}
                      registerRef={(id, node) => {
                        artRefs.current[id] = node;
                      }}
                    />
                  );
                })}
              </View>
            </ScrollView>
          </GlassSurface>
        </Animated.View>
      ) : null}

      {selectedCard && selectedCardIds === undefined && onClearCard ? (
        <View style={styles.pillRow}>
          <ComposerChipItem card={selectedCard} onRemove={onClearCard} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circleBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cmpChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
    overflow: 'hidden',
  },
  cchip: {
    height: 36,
    paddingLeft: 6,
    paddingRight: 12,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  miniCard: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  miniLine1: {
    width: 12,
    height: 3,
    borderRadius: 2,
  },
  miniLine2: {
    width: 12,
    height: 2.5,
    borderRadius: 2,
  },
  cchipText: {
    fontSize: 13,
  },
  tray: {
    width: '100%',
    gap: 8,
  },
  pickerCard: {
    width: '100%',
    paddingTop: 18,
    paddingHorizontal: 20,
    paddingBottom: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  phdr: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  ttlRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 10,
  },
  ttl: {
    fontSize: 15,
    fontWeight: '500',
  },
  cnt: {
    fontSize: 12,
  },
  attachCta: {
    height: 36,
    paddingHorizontal: 18,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachCtaTxt: {
    fontSize: 13,
    fontWeight: '600',
  },
  pclose: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pcloseInner: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerScroll: {
    maxHeight: 280,
  },
  pgrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  cthumb: {
    position: 'relative',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
  },
  art: {
    height: 76,
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    marginBottom: 8,
    overflow: 'hidden',
  },
  artLineHead: {
    height: 9,
    width: '46%',
    borderRadius: 3,
    marginBottom: 10,
  },
  artLine: {
    height: 5,
    borderRadius: 3,
    marginBottom: 7,
  },
  nm: {
    fontSize: 13,
  },
  cat: {
    fontSize: 11,
    marginTop: 2,
  },
  ord: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ordTxt: {
    fontSize: 12,
    fontWeight: '600',
  },
  flyGhost: {
    position: 'absolute',
    borderRadius: 10,
    borderWidth: 1.5,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
