import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ClueCard } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { formatClueCoverNumber, resolveClueGroupLabel } from '../utils/clueIndex';

/**
 * 单面线索卡（!hasBack）未翻面时展示的兜底卡背占位面：
 * 仅展示组内唯一序号与清洗后的简洁分组名，严禁暴露原始路径或线索正文/标题等剧透信息。
 */
export function SingleSideCardCover({
  card,
  coverNumber,
  compact = false,
  mini = false,
}: {
  card: Pick<ClueCard, 'cardId' | 'groupName' | 'groupDisplayName'> & Partial<Pick<ClueCard, 'sourceOrder' | 'displayName'>>;
  /** 组内唯一展示序号（缺省时回退到 card.sourceOrder） */
  coverNumber?: number;
  compact?: boolean;
  mini?: boolean;
}) {
  const palette = useTheme();
  const orderText = formatClueCoverNumber(coverNumber ?? card.sourceOrder ?? 1);
  const groupText = card.groupName
    ? resolveClueGroupLabel(card.groupName, undefined, card.groupDisplayName)
    : '线索卡';
  return (
    <View
      testID={`single-side-cover-${card.cardId}`}
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: APP_COLORS.nightDeep,
          borderWidth: 1,
          borderColor: designAlpha(APP_COLORS.tintE8CC99, 0.34),
          borderRadius: mini ? 6 : compact ? 10 : 14,
          paddingHorizontal: mini ? 4 : compact ? 12 : 20,
          paddingVertical: mini ? 4 : compact ? 10 : 18,
          alignItems: 'center',
          justifyContent: 'center',
          gap: mini ? 2 : compact ? 6 : 10,
        },
      ]}
    >
      <Text
        testID={`single-side-cover-number-${card.cardId}`}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.5}
        ellipsizeMode="clip"
        style={{
          color: palette.ink,
          fontSize: mini ? 14 : compact ? 26 : 44,
          lineHeight: mini ? 16 : compact ? 30 : 50,
          fontWeight: '700',
          letterSpacing: 1,
          textAlign: 'center',
          fontVariant: ['tabular-nums'],
          maxWidth: '100%',
        }}
      >
        {orderText}
      </Text>
      {!mini ? (
        <Text
          testID={`single-side-cover-group-${card.cardId}`}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.65}
          ellipsizeMode="tail"
          style={{
            color: palette.brass,
            fontSize: compact ? 12 : 16,
            lineHeight: compact ? 16 : 22,
            fontWeight: '500',
            letterSpacing: 1,
            textAlign: 'center',
            opacity: 0.9,
            maxWidth: '100%',
          }}
        >
          {groupText}
        </Text>
      ) : null}
    </View>
  );
}
