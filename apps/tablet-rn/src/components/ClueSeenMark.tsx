import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { APP_MOTION } from '../theme/appMotion';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { useAppReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';

export type ClueSeenMarkVariant = 'wall' | 'grid' | 'thumb';

export interface ClueSeenMarkProps {
  visible: boolean;
  variant: ClueSeenMarkVariant;
  testID?: string;
}

/**
 * 线索「已看过」统一视觉标记：
 * - wall：大卡/放大页左上角实底胶囊「已看过」
 * - grid：网格缩略图遮罩 + 居中实底胶囊「已看过」
 * - thumb：底部缩略条遮罩 + 底边整宽色带「已看」
 * 对读屏与点击事件完全透明，不阻挡卡片交互。
 */
export function ClueSeenMark({ visible, variant, testID = 'clue-seen-mark' }: ClueSeenMarkProps) {
  if (!visible) return null;
  return <ClueSeenMarkInner variant={variant} testID={testID} />;
}

function ClueSeenMarkInner({
  variant,
  testID,
}: {
  variant: ClueSeenMarkVariant;
  testID: string;
}) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const opacity = useSharedValue(reducedMotion ? 1 : 0);
  const scale = useSharedValue(reducedMotion ? 1 : 0.9);

  useEffect(() => {
    if (reducedMotion) {
      opacity.value = 1;
      scale.value = 1;
      return;
    }
    opacity.value = 0;
    scale.value = 0.9;
    opacity.value = withTiming(1, APP_MOTION.fadeQuick);
    scale.value = withTiming(1, APP_MOTION.fadeQuick);
  }, [reducedMotion, opacity, scale]);

  const fadeStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const pillAnimStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  if (variant === 'wall') {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.overlay}
      >
        <Animated.View
          style={[
            styles.wallPill,
            { backgroundColor: palette.brass },
            pillAnimStyle,
          ]}
        >
          <Text
            numberOfLines={1}
            style={[styles.wallText, { color: palette.on, fontFamily: FONT.sans }]}
          >
            已看过
          </Text>
        </Animated.View>
      </View>
    );
  }

  if (variant === 'grid') {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.overlay, styles.gridCenter]}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: designAlpha(COLORS.night.deep, 0.55) },
            fadeStyle,
          ]}
        />
        <Animated.View
          style={[
            styles.gridPill,
            { backgroundColor: palette.brass },
            pillAnimStyle,
          ]}
        >
          <Text
            numberOfLines={1}
            style={[styles.gridText, { color: palette.on, fontFamily: FONT.sans }]}
          >
            已看过
          </Text>
        </Animated.View>
      </View>
    );
  }

  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.overlay}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: designAlpha(COLORS.night.deep, 0.5) },
          fadeStyle,
        ]}
      />
      <Animated.View
        style={[
          styles.thumbBand,
          { backgroundColor: palette.brass },
          pillAnimStyle,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.thumbText, { color: palette.on, fontFamily: FONT.sans }]}
        >
          已看
        </Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 4,
  },
  gridCenter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  wallPill: {
    position: 'absolute',
    top: 12,
    left: 12,
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wallText: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 18,
  },
  gridPill: {
    height: 28,
    paddingHorizontal: 12,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
  },
  thumbBand: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 13,
  },
});
