import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Rect } from 'react-native-svg';
import { getMinigamePalette } from './palette';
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
 * 候场胶囊入口与局内辅助工具区低调图标入口。
 */
export function MinigameEntryButton({
  variant,
  theme,
  testID,
  onPress,
  style,
}: MinigameEntryButtonProps) {
  const p = getMinigamePalette(theme);

  if (variant === 'icon') {
    return (
      <Pressable
        testID={testID ?? 'minigame-ingame-entry-btn'}
        accessibilityRole="button"
        accessibilityLabel="打开小游戏角"
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        onPress={onPress}
        style={[
          styles.iconBtn,
          {
            backgroundColor: p.surfaceElevated,
            borderColor: p.cardBorder,
          },
          style,
        ]}
      >
        <MinigameGridGlyph color={p.inkMuted} size={17} />
      </Pressable>
    );
  }

  return (
    <Pressable
      testID={testID ?? 'minigame-waiting-entry-btn'}
      accessibilityRole="button"
      accessibilityLabel="打开小游戏角"
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      onPress={onPress}
      style={[
        styles.capsuleBtn,
        {
          backgroundColor: p.surface,
          borderColor: p.cardBorder,
        },
        style,
      ]}
    >
      <View style={styles.capsuleInner}>
        <MinigameGridGlyph color={p.accent} size={15} />
        <Text style={[styles.capsuleText, { color: p.ink }]}>小游戏角</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  capsuleBtn: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capsuleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  capsuleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
