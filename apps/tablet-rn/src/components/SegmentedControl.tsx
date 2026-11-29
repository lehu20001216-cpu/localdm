import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeContext';
import { MOTION } from '../theme/tokens';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  compact = false,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
}) {
  const palette = useTheme();
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const indX = useSharedValue(0);
  const indW = useSharedValue(0);

  const activeLayout = layouts[value];
  useEffect(() => {
    if (!activeLayout) return;
    indX.value = withSpring(activeLayout.x, MOTION.bounceSpring);
    indW.value = withSpring(activeLayout.w, MOTION.bounceSpring);
  }, [activeLayout?.x, activeLayout?.w]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indX.value }],
    width: indW.value,
  }));

  const onItemLayout = (key: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setLayouts((prev) => {
      const existing = prev[key];
      if (existing && existing.x === x && existing.w === width) return prev;
      return { ...prev, [key]: { x, w: width } };
    });
  };

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: palette.high,
          height: compact ? 36 : 40,
          borderRadius: compact ? 18 : 20,
          borderColor: palette.glassBorder,
        },
      ]}
    >
      {activeLayout ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              backgroundColor: palette.brass,
              height: compact ? 30 : 34,
              borderRadius: compact ? 15 : 17,
              shadowColor: palette.brass,
              shadowOpacity: 0.38,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 3 },
            },
            indicatorStyle,
          ]}
        />
      ) : null}
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onLayout={onItemLayout(opt.value)}
            onPress={() => {
              if (Platform.OS !== 'web') {
                void Haptics.selectionAsync();
              }
              onChange(opt.value);
            }}
            style={[styles.item, { height: compact ? 30 : 34, paddingHorizontal: compact ? 12 : 14 }]}
          >
            <Text
              style={[
                styles.label,
                {
                  color: selected ? palette.on : palette.ink2,
                  fontWeight: selected ? '600' : '400',
                  fontSize: compact ? 12 : 13,
                },
              ]}
            >
              {opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderWidth: 1,
    alignSelf: 'flex-start',
    position: 'relative',
  },
  indicator: {
    position: 'absolute',
    top: 2,
    left: 0,
  },
  item: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 17,
    zIndex: 1,
  },
  label: {
    letterSpacing: 0.2,
  },
});
