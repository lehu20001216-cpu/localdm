import { SPACE } from '../theme/design';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { useAppReducedMotion } from '../theme/motion';
import { FONT } from '../theme/tokens';
import { useTheme } from '../theme/ThemeContext';
import type { DesignKeyframeName } from '../theme/designKeyframes.generated';

/**
 * 270° 旋转细弧（断网重连 / 待发送状态）。
 *
 * 动效直接搬设计稿关键帧（`to{transform:rotate(360deg)}`，linear 无限循环）：
 * 设计稿在不同场景用不同名字与时长（t1Spin .85s / t2_spin 1.1s / t3Spin 1.1s / t6spin 1.05s），
 * 所以由调用方传场景名，不在这里自造时长。
 */
export function SpinningArc({
  size = 13,
  color,
  strokeWidth = 2,
  designName = 't6spin',
}: {
  size?: number;
  color: string;
  strokeWidth?: number;
  designName?: DesignKeyframeName;
}) {
  const reducedMotion = useAppReducedMotion();
  const spin = designAnimation(designName, null, {
    reducedMotion,
    iterations: 'infinite',
  });

  return (
    <MotionView
      testID="spinning-arc"
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: strokeWidth,
          borderColor: color,
          borderTopColor: 'transparent',
        },
        spin,
      ]}
    />
  );
}

/**
 * 断网待发气泡末尾的「旋转弧 + 等待发送」角标。
 */
export function PendingWaitTag() {
  const palette = useTheme();
  return (
    <View style={styles.waitTag}>
      <SpinningArc size={13} color={palette.warn} strokeWidth={1.8} />
      <Text style={[styles.waitText, { color: palette.warn, fontFamily: FONT.sans }]}>
        等待发送
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  waitTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    marginTop: SPACE[2],
    alignSelf: 'flex-end',
  },
  waitText: {
    fontSize: 12,
  },
});
