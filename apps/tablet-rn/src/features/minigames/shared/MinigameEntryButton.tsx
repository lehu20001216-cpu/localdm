import React from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Rect } from 'react-native-svg';
import { SONG, useV2 } from '../../../v2/theme';
import type { MinigameThemeMode } from '../types';

export interface MinigameEntryButtonProps {
  variant: 'capsule' | 'icon';
  theme: MinigameThemeMode;
  testID?: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}

function MinigameGridGlyph({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 20 20" fill="none">
      <Rect x="2.5" y="2.5" width="6" height="6" rx="1.6" stroke={color} strokeWidth="1.6" />
      <Rect x="11.5" y="2.5" width="6" height="6" rx="1.6" stroke={color} strokeWidth="1.6" />
      <Rect x="2.5" y="11.5" width="6" height="6" rx="1.6" stroke={color} strokeWidth="1.6" />
      <Circle cx="14.5" cy="14.5" r="3" stroke={color} strokeWidth="1.6" />
    </Svg>
  );
}

/**
 * 大厅/等待页底部左侧文字按钮「小游戏」（补稿第 6 节，对齐稿内 tx() 样式）。
 */
export function MinigameEntryButton({
  variant,
  theme: _theme,
  testID,
  onPress,
  style,
}: MinigameEntryButtonProps) {
  const { c } = useV2();

  if (variant === 'icon') {
    return (
      <Pressable
        testID={testID ?? 'minigame-ingame-entry-btn'}
        accessibilityRole="button"
        accessibilityLabel="小游戏"
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        onPress={onPress}
        style={[
          styles.iconBtn,
          { borderColor: c.hair },
          style,
        ]}
      >
        <MinigameGridGlyph color={c.ink2} size={17} />
      </Pressable>
    );
  }

  return (
    <Pressable
      testID={testID ?? 'minigame-waiting-entry-btn'}
      accessibilityRole="button"
      accessibilityLabel="小游戏"
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      onPress={onPress}
      style={[styles.textBtn, style]}
    >
      <Text style={[styles.textLabel, { color: c.ink2 }]}>小游戏</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  textBtn: {
    minHeight: 44,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  textLabel: {
    fontFamily: SONG,
    fontSize: 17,
    fontWeight: '500',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
