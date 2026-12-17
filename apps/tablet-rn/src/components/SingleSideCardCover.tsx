import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ClueCard } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { resolveClueGroupLabel } from '../utils/clueIndex';

/**
 * 单面线索卡（!hasBack）未翻面时展示的通用卡背占位面，遮住正文图。
 */
export function SingleSideCardCover({
  card,
  compact = false,
  mini = false,
}: {
  card: Pick<ClueCard, 'cardId' | 'displayName' | 'groupName' | 'groupDisplayName'>;
  compact?: boolean;
  mini?: boolean;
}) {
  const palette = useTheme();
  const groupText = card.groupName ? resolveClueGroupLabel(card.groupName, undefined, card.groupDisplayName) : '线索卡';
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: APP_COLORS.nightDeep,
          borderWidth: 1,
          borderColor: designAlpha(APP_COLORS.tintE8CC99, 0.34),
          borderRadius: mini ? 6 : compact ? 10 : 14,
          padding: mini ? 4 : compact ? 10 : 20,
          alignItems: 'center',
          justifyContent: 'center',
          gap: mini ? 2 : compact ? 6 : 10,
        },
      ]}
    >
      {!mini ? (
        <Text
          numberOfLines={1}
          style={{
            color: palette.brass,
            fontSize: compact ? 11 : 13,
            letterSpacing: 1,
            opacity: 0.9,
          }}
        >
          {groupText}
        </Text>
      ) : null}
      <Text
        numberOfLines={mini ? 2 : compact ? 2 : 3}
        style={{
          color: palette.ink,
          fontSize: mini ? 10 : compact ? 14 : 20,
          fontWeight: '600',
          textAlign: 'center',
        }}
      >
        {card.displayName || card.cardId}
      </Text>
      {!mini ? (
        <Text
          style={{
            color: palette.ink3,
            fontSize: compact ? 11 : 13,
          }}
        >
          点击翻面查看线索
        </Text>
      ) : null}
    </View>
  );
}
