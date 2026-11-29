import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';

export function WaitingScreen() {
  const app = useAppState();
  const palette = useTheme();
  const preparing = app.stage === 'preparing';

  const pulse = useSharedValue(0.65);
  useEffect(() => {
    pulse.value = withRepeat(
      withTiming(1, { duration: 2200, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [pulse]);

  const lampStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
    transform: [{ scale: 0.92 + 0.1 * pulse.value }],
  }));

  const statusText = app.online
    ? `已连上 ${app.serverAddress}`
    : `正在连接 ${app.serverAddress}…`;

  const titleText = !app.online
    ? '正在连接主持电脑'
    : preparing
      ? `《${app.catalog.storyTitle}》材料准备中`
      : '等主持人打开剧本';

  const detailText =
    !app.online && app.reconnectAttempt === 0
      ? `正在连 ${app.serverAddress}…`
      : !app.online
        ? app.linkFailureText
        : preparing
          ? '线索卡和角色本正在整理，几秒后自动进入选角色。'
          : '电脑上一打开剧本，这里会自动变成选角色，不用做任何事。';

  return (
    <View style={styles.root}>
      <View style={styles.topBar}>
        <GlassSurface borderRadius={18} style={styles.statusChip}>
          <View style={styles.statusInner}>
            <View
              style={[
                styles.dot,
                { backgroundColor: app.online ? palette.ok : palette.brass },
              ]}
            />
            <Text style={[styles.statusLabel, { color: palette.ink2 }]} numberOfLines={1}>
              {statusText}
            </Text>
          </View>
        </GlassSurface>

        <Pressable onPress={() => void app.disconnect()}>
          <GlassSurface borderRadius={18} style={styles.swapChip}>
            <Text style={[styles.swapLabel, { color: palette.ink }]}>换电脑</Text>
          </GlassSurface>
        </Pressable>
      </View>

      <View style={styles.center}>
        <Animated.View
          style={[
            styles.lampHalo,
            {
              backgroundColor: palette.glow,
              borderColor: palette.brass,
              shadowColor: palette.brass,
            },
            lampStyle,
          ]}
        >
          <AppIcon name="book" size={38} color={palette.brass} />
        </Animated.View>

        <Text style={[styles.title, { color: palette.ink }]}>{titleText}</Text>
        <Text style={[styles.detail, { color: palette.ink2 }]}>{detailText}</Text>

        {preparing && app.online ? (
          <View style={[styles.progressTrack, { backgroundColor: palette.line }]}>
            <View style={[styles.progressFill, { backgroundColor: palette.brass }]} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 28,
    paddingTop: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statusChip: {
    height: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  statusInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusLabel: {
    fontSize: 13,
  },
  swapChip: {
    height: 38,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  swapLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
  },
  lampHalo: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 30,
    shadowOpacity: 0.35,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 0 },
  },
  title: {
    fontSize: 30,
    fontWeight: '500',
    letterSpacing: 2,
    textAlign: 'center',
    marginBottom: 12,
  },
  detail: {
    fontSize: 16,
    lineHeight: 26,
    textAlign: 'center',
    maxWidth: 520,
  },
  progressTrack: {
    width: 260,
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 28,
  },
  progressFill: {
    width: '55%',
    height: '100%',
    borderRadius: 2,
  },
});
