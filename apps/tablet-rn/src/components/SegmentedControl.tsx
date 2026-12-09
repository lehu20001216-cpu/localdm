import * as Haptics from 'expo-haptics';
import React, { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { designTransition } from '../theme/designAnimation';
import { easingSpec, timing } from '../theme/designEasing';
import { APP_COLORS } from '../theme/appColors';
import { alpha as designAlpha } from '../theme/design';
import { MotionView } from '../theme/cssMotion';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  compact = false,
  size,
  glassy = false,
  indicatorShadow = true,
  testIdPrefix,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
  size?: 'compact' | 'regular' | 'tall' | 'sheet';
  glassy?: boolean;
  indicatorShadow?: boolean;
  testIdPrefix?: string;
}) {
  const resolvedSize = size ?? (compact ? 'compact' : 'regular');
  const isCompact = resolvedSize === 'compact';
  const isTall = resolvedSize === 'tall';
  const isSheet = resolvedSize === 'sheet';
  const trackHeight = isTall ? 56 : isSheet ? 34 : isCompact ? 36 : 40;
  const trackPadding = isTall ? 4 : 3;
  const indicatorHeight = isTall ? 46 : isSheet ? 28 : isCompact ? 30 : 34;
  const itemHeight = isTall ? 46 : isSheet ? 28 : isCompact ? 30 : 34;
  const itemPadH = isTall ? 16 : isSheet ? 14 : isCompact ? 12 : 14;
  const itemFontSize = isTall ? 14 : isSheet ? 13 : isCompact ? 12 : 13;
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const [layouts, setLayouts] = useState<Record<string, { x: number; w: number }>>({});
  const [indicatorInitialized, setIndicatorInitialized] = useState(false);

  const activeLayout = layouts[value];
  useEffect(() => {
    if (!activeLayout) return;
    setIndicatorInitialized(true);
  }, [activeLayout]);
  const indicatorMotion = designTransition(['left', 'width'], {
    duration: [timing('common.spring380').duration, timing('common.spring380').duration],
    timingFunction: [easingSpec('common.spring380'), easingSpec('common.spring380')],
    reducedMotion: reducedMotion || !indicatorInitialized,
  });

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
          backgroundColor: isSheet ? palette.inkFaint : glassy ? palette.glassFillTop : palette.high,
          height: trackHeight,
          borderRadius: trackHeight / 2,
          padding: trackPadding,
          borderWidth: isSheet ? 0 : 1,
          borderColor: palette.glassBorder,
        },
        glassy && Platform.OS === 'web'
          ? ({
              backdropFilter: 'blur(22px) saturate(1.3)',
              WebkitBackdropFilter: 'blur(22px) saturate(1.3)',
              boxShadow: `0 18px 50px -18px ${designAlpha(APP_COLORS.black, 0.55)}, inset 0 1px 0 ${palette.glassHighlight}`,
            } as unknown as Record<string, unknown>)
          : null,
      ]}
    >
      {activeLayout ? (
        <MotionView
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              backgroundColor: palette.brass,
              left: activeLayout.x,
              width: activeLayout.w,
              height: indicatorHeight,
              borderRadius: indicatorHeight / 2,
              top: isTall ? 4 : isSheet ? 3 : 2,
              ...(isSheet && indicatorShadow && Platform.OS === 'web'
                ? ({ boxShadow: `0 4px 12px -4px ${palette.brass}` } as unknown as Record<string, unknown>)
                : isSheet && !indicatorShadow
                  ? null
                  : Platform.OS === 'web'
                    ? ({ boxShadow: `0 4px 14px -4px ${designAlpha(palette.brass, 0.75)}` } as unknown as Record<string, unknown>)
                    : {
                        shadowColor: palette.brass,
                        shadowOpacity: 0.38,
                        shadowRadius: 10,
                        shadowOffset: { width: 0, height: 3 },
                      }),
            },
            indicatorMotion,
          ]}
        />
      ) : null}
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            testID={testIdPrefix ? `${testIdPrefix}-${opt.value}` : undefined}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected }}
            hitSlop={
              isSheet || isCompact
                ? { top: 8, bottom: 8, left: 2, right: 2 }
                : !isTall
                  ? { top: 4, bottom: 4, left: 2, right: 2 }
                  : undefined
            }
            onLayout={onItemLayout(opt.value)}
            onPress={() => {
              playSfx('tap');
              if (Platform.OS !== 'web') {
                void Haptics.selectionAsync();
              }
              onChange(opt.value);
            }}
            style={[styles.item, { height: itemHeight, paddingHorizontal: itemPadH }]}
          >
            <Text
              style={[
                styles.label,
                {
                  fontFamily: FONT.sans,
                  color: selected ? palette.on : palette.ink2,
                  fontWeight: selected ? '600' : '400',
                  fontSize: itemFontSize,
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
