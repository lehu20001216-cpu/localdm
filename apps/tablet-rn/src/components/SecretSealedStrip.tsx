import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useTheme } from '../theme/ThemeContext';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';

const SEAL_CIRC = 138.2; // 2 * pi * 22

/**
 * 私密提交完成后的 88px 封条回执（sM / t7s6）。
 * 锁徽 + 回执文案 + 右侧进度环，环随真实 submittedCount/requiredCount 推进。
 * 单独成文件并按需 require：轻量单测不需要 svg 也能跑。
 */
export function SecretSealedStrip({
  submitted,
  required,
  allCollected,
  ratio,
  opacity,
}: {
  submitted: number;
  required: number;
  allCollected: boolean;
  ratio: number;
  opacity: number;
}) {
  const palette = useTheme();
  return (
    <View style={[styles.row, { opacity }]} pointerEvents="none">
      <View
        style={[
          styles.lock,
          { borderColor: designAlpha(palette.brass, 0.6) },
        ]}
      >
        <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
          <Rect x={4} y={11} width={16} height={10} rx={2} stroke={palette.brass} strokeWidth={1.7} />
          <Path d="M8 11V7a4 4 0 0 1 8 0v4" stroke={palette.brass} strokeWidth={1.7} strokeLinecap="round" />
        </Svg>
      </View>
      <View style={styles.textBox}>
        <Text style={[styles.title, { color: palette.ink }]}>已提交</Text>
        <Text style={[styles.sub, { color: palette.ink3 }]}>
          {allCollected ? '已私密提交' : '已私密提交，只有主持人可见'}
        </Text>
      </View>
      <View style={styles.ring}>
        <Svg width={56} height={56} viewBox="0 0 56 56" style={{ transform: [{ rotate: '-90deg' }] }}>
          <Circle
            cx={28}
            cy={28}
            r={22}
            stroke={palette.isDark ? designAlpha(COLORS.night.ink, 0.12) : designAlpha(COLORS.night.text, 0.12)}
            strokeWidth={2.5}
            fill="none"
          />
          <Circle
            cx={28}
            cy={28}
            r={22}
            stroke={palette.brass}
            strokeWidth={2.5}
            strokeDasharray={`${SEAL_CIRC}`}
            strokeDashoffset={SEAL_CIRC * (1 - ratio)}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
        <Text style={[styles.ringNum, { color: palette.ink }]}>
          {`已提交 ${submitted}/${required} 人`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE[4] },
  lock: {
    width: 36,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBox: { flex: 1 },
  title: { fontSize: 15, fontWeight: '600' },
  sub: { fontSize: 12.5, marginTop: 2 },
  ring: { minWidth: 68, height: 56, alignItems: 'center', justifyContent: 'center' },
  ringNum: {
    position: 'absolute',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
