import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { NightFilterImage } from './NightFilterImage';
import { SingleSideCardCover } from './SingleSideCardCover';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import type { ClueCard } from '../data/models';
import { cardImageSource, isCardFaceVisible } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';

/**
 * 输入栏旁「引用线索」按钮：仅在已认领角色且存在可用线索卡时渲染。
 */
export function ClueAttachButton({
  active,
  disabled,
  onPress,
}: {
  active: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const palette = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="引用线索"
      disabled={disabled}
      onPress={onPress}
      style={disabled ? { opacity: 0.45 } : undefined}
    >
      <GlassSurface
        borderRadius={22}
        tintColor={active ? palette.brass : undefined}
        style={styles.circleBtn}
      >
        <AppIcon name="cards" size={18} color={active ? palette.on : palette.ink} />
      </GlassSurface>
    </Pressable>
  );
}

/**
 * 输入框上方浮层：紧凑线索选择列表与已选「引用：卡名」可移除胶囊。
 */
export function ClueAttachmentTray({
  cards,
  selectedCard,
  pickerOpen,
  onSelectCard,
  onClearCard,
  onClosePicker,
}: {
  cards: readonly ClueCard[];
  selectedCard: ClueCard | null;
  pickerOpen: boolean;
  onSelectCard: (cardId: string) => void;
  onClearCard: () => void;
  onClosePicker: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();

  if (!pickerOpen && !selectedCard) return null;

  return (
    <View style={styles.tray}>
      {pickerOpen ? (
        <GlassSurface
          borderRadius={20}
          style={[
            styles.pickerCard,
            {
              borderColor: palette.glassBorder,
              backgroundColor: palette.isDark ? 'rgba(26, 10, 14, 0.88)' : 'rgba(255, 250, 244, 0.94)',
            },
          ]}
        >
          <View style={[styles.pickerHeader, { borderBottomColor: palette.line }]}>
            <Text style={[styles.pickerTitle, { color: palette.ink }]}>选择要引用的线索卡</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭线索选择"
              onPress={onClosePicker}
              style={styles.pickerClose}
            >
              <AppIcon name="x" size={14} color={palette.ink2} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.pickerScroll}
            contentContainerStyle={styles.pickerList}
            keyboardShouldPersistTaps="handled"
          >
            {cards.map((card) => {
              const selected = selectedCard?.cardId === card.cardId;
              const src = resolveImageSource(cardImageSource(app, card.cardId, 'front'));
              return (
                <Pressable
                  key={card.cardId}
                  accessibilityRole="button"
                  accessibilityLabel={`引用 ${card.displayName}`}
                  onPress={() => {
                    onSelectCard(card.cardId);
                    onClosePicker();
                  }}
                  style={[
                    styles.pickerItem,
                    {
                      borderColor: selected ? palette.brass : palette.line,
                      backgroundColor: selected ? 'rgba(217, 178, 111, 0.14)' : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.miniThumb}>
                    {!isCardFaceVisible(card, app.cardView(card.cardId).showBack) ? (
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
                  <View style={styles.pickerItemText}>
                    <Text style={[styles.pickerName, { color: palette.ink }]} numberOfLines={1}>
                      {card.displayName}
                    </Text>
                    <Text style={[styles.pickerGroup, { color: palette.ink3 }]} numberOfLines={1}>
                      {card.groupName}
                    </Text>
                  </View>
                  {selected ? <AppIcon name="check" size={15} color={palette.brass} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </GlassSurface>
      ) : null}

      {selectedCard ? (
        <View style={styles.pillRow}>
          <GlassSurface
            borderRadius={16}
            style={[
              styles.attachedPill,
              {
                borderColor: 'rgba(217, 178, 111, 0.45)',
                backgroundColor: palette.isDark ? 'rgba(42, 16, 22, 0.78)' : 'rgba(255, 250, 244, 0.88)',
              },
            ]}
          >
            <AppIcon name="cards" size={13} color={palette.brass} />
            <Text style={[styles.attachedText, { color: palette.ink }]} numberOfLines={1}>
              引用：{selectedCard.displayName}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="移除引用线索"
              onPress={onClearCard}
              style={styles.removeBtn}
            >
              <AppIcon name="x" size={13} color={palette.ink2} />
            </Pressable>
          </GlassSurface>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circleBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tray: {
    width: '100%',
    maxWidth: 860,
    gap: 8,
    marginBottom: 8,
  },
  pickerCard: {
    width: '100%',
    maxHeight: 220,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  pickerClose: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickerScroll: {
    maxHeight: 174,
  },
  pickerList: {
    padding: 8,
    gap: 6,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  miniThumb: {
    width: 36,
    height: 26,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  pickerItemText: {
    flex: 1,
  },
  pickerName: {
    fontSize: 14,
    fontWeight: '500',
  },
  pickerGroup: {
    fontSize: 11,
  },
  pillRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  attachedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 6,
    borderWidth: 1,
    maxWidth: 320,
  },
  attachedText: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  removeBtn: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
