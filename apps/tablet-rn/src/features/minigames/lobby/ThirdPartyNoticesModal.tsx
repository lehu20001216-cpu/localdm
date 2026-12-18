import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../../../components/androidSystemUi';
import { getMinigamePalette } from '../shared/palette';
import type { MinigameThemeMode } from '../types';

export interface ThirdPartyNoticeEntry {
  name: string;
  version: string;
  license: string;
  scope: string;
  noticeText: string;
}

/**
 * 纯离线第三方许可声明（零外链，Stage 0 仅列出宿主所依赖的仓库既有开源组件）。
 */
export const THIRD_PARTY_NOTICES: readonly ThirdPartyNoticeEntry[] = [
  {
    name: 'React & React Native',
    version: '仓库内置版本（React 19.3.0 / RN 0.88.1）',
    license: 'MIT License',
    scope: '小游戏宿主界面与状态渲染',
    noticeText:
      'MIT License — Copyright (c) Meta Platforms, Inc. and affiliates. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files, to deal in the Software without restriction.',
  },
  {
    name: 'react-native-gesture-handler & react-native-reanimated',
    version: '仓库内置版本',
    license: 'MIT License',
    scope: '跨平台手势防串滚与交互动效',
    noticeText:
      'MIT License — Copyright (c) Software Mansion. Provided "as is", without warranty of any kind.',
  },
  {
    name: 'react-native-svg',
    version: '仓库内置版本',
    license: 'MIT License',
    scope: '消消乐复古徽章棋子与蜘蛛纸牌四花色矢量自绘',
    noticeText:
      'MIT License — Copyright (c) react-native-svg contributors. Provided "as is", without warranty of any kind.',
  },
  {
    name: 'expo-haptics',
    version: '仓库内置版本',
    license: 'MIT License',
    scope: '真机触觉反馈（Web 与无马达设备自动静音降级）',
    noticeText:
      'MIT License — Copyright (c) 650 Industries, Inc. (Expo). Provided "as is", without warranty of any kind.',
  },
];

export interface ThirdPartyNoticesModalProps {
  visible: boolean;
  theme: MinigameThemeMode;
  onClose: () => void;
}

export function ThirdPartyNoticesModal({
  visible,
  theme,
  onClose,
}: ThirdPartyNoticesModalProps) {
  useAndroidBack(59, visible, () => {
    onClose();
    return true;
  });

  if (!visible) return null;
  const p = getMinigamePalette(theme);

  return (
    <View
      testID="minigame-notices-modal"
      style={[StyleSheet.absoluteFill, styles.backdrop, { backgroundColor: p.scrim }]}
    >
      <View style={[styles.dialog, { backgroundColor: p.surface, borderColor: p.cardBorder }]}>
        <View style={[styles.header, { borderBottomColor: p.cardBorder }]}>
          <View>
            <Text style={[styles.title, { color: p.ink }]}>关于与第三方开源声明</Text>
            <Text style={[styles.subtitle, { color: p.inkMuted }]}>
              纯离线内置小游戏角 · 零外网请求 · 首版静音
            </Text>
          </View>
          <Pressable
            testID="minigame-notices-close-btn"
            accessibilityRole="button"
            accessibilityLabel="关闭第三方声明"
            onPress={onClose}
            style={[styles.closeBtn, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
          >
            <Text style={[styles.closeBtnText, { color: p.ink }]}>关闭</Text>
          </Pressable>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
          {THIRD_PARTY_NOTICES.map((entry) => (
            <View
              key={entry.name}
              style={[styles.noticeCard, { backgroundColor: p.surfaceElevated, borderColor: p.cardBorder }]}
            >
              <View style={styles.noticeRow}>
                <Text style={[styles.noticeName, { color: p.ink }]}>{entry.name}</Text>
                <View style={[styles.licenseBadge, { backgroundColor: p.badgeBg }]}>
                  <Text style={[styles.licenseText, { color: p.badgeInk }]}>{entry.license}</Text>
                </View>
              </View>
              <Text style={[styles.meta, { color: p.inkMuted }]}>
                版本：{entry.version} · 用途：{entry.scope}
              </Text>
              <Text style={[styles.noticeBody, { color: p.inkSubtle }]}>{entry.noticeText}</Text>
            </View>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dialog: {
    width: '100%',
    maxWidth: 640,
    maxHeight: '84%',
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    padding: 20,
    gap: 12,
  },
  noticeCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  noticeName: {
    fontSize: 15,
    fontWeight: '700',
  },
  licenseBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  licenseText: {
    fontSize: 11,
    fontWeight: '600',
  },
  meta: {
    fontSize: 12,
  },
  noticeBody: {
    fontSize: 12,
    lineHeight: 18,
  },
});
