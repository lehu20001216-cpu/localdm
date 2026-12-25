import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { T, Tap } from './kit';
import { MARK, useV3 } from './theme';

const RING = 2 * Math.PI * 9;
/** 进了局剧本还在下：跟在顶栏环节名后面，不盖内容。断了就点它接着下。 */
export function DownloadChip({ percent, broken, onPress }: { percent: number; broken: boolean; onPress: () => void }) {
  const { c } = useV3();
  const shown = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <Tap testID="shell-download-banner" onPress={onPress} hitSlop={{ top: 6, bottom: 6 }} style={styles.chip}
      accessibilityLabel={broken ? '下载中断，点这里重试' : `正在下载剧本 ${shown}%`}>
      {!broken && (
        <Svg width={22} height={22} viewBox="0 0 22 22" style={{ transform: [{ rotate: '-90deg' }] }}>
          <Circle cx={11} cy={11} r={9} fill="none" stroke={c.ln2} strokeWidth={2.5} />
          <Circle cx={11} cy={11} r={9} fill="none" stroke={MARK} strokeWidth={2.5} strokeLinecap="round" strokeDasharray={[RING * shown / 100, RING]} />
        </Svg>
      )}
      <T size={15} dim={broken ? undefined : 2} lines={1} style={{ fontVariant: ['tabular-nums'] }}>{broken ? '没下完，接着下' : `${shown}%`}</T>
    </Tap>
  );
}

const styles = StyleSheet.create({
  chip: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
});
