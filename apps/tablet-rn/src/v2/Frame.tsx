import type { ImageSource } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Glow } from './kit';
import { V2_LAYERS } from './layers';
import { SONG, useV2 } from './theme';
import {
  V3RailNav,
  V3TopBar,
  V3_RAIL_WIDTH,
  resolveV3SubItems,
  sectionToV3Group,
  type V3RailGroup,
  type V3SubItem,
} from '../v3/RailNav';
import { useV3SessionBridge } from '../v3/theme';

export type V2Section = 'book' | 'cards' | 'manual' | 'talk' | 'whisper' | 'board' | 'timeline';

/** 局内每一页共用的第三版侧栏/底栏（v3-rail）和顶栏，数据来自 Shell。 */
export interface FrameProps {
  section: V2Section;
  onSection: (section: V2Section) => void;
  /** 有新内容、要亮圆点的页 */
  fresh: readonly V2Section[];
  /** 当前可用的子页面；不传时默认全部展示 */
  availableSections?: readonly V2Section[];
  seat: { name: string; avatar: ImageSource | null; admin: boolean };
  onSeat: () => void;
  onDevices: () => void;
  /** 从 1 数起的环节序号和名字；还没开始时传 number: 0（如「等待开局」），不显示序号；不展示时传 null */
  phase: { number: number; name: string } | null;
  onPhase: () => void;
  /** 断线时可点重连；其余只是状态 */
  network: 'online' | 'offline' | 'reconnecting' | 'back';
  onReconnect: () => void;
  onSettings: () => void;
  /** 可选：是否有手册页（未传时读取 V3SessionBridge） */
  hasHandbook?: boolean;
  /** 可选：是否已解锁真相页（未传时读取 V3SessionBridge） */
  hasTruth?: boolean;
  /** 可选：当前手册区是否在看真相（未传时读取 V3SessionBridge） */
  viewingTruth?: boolean;
  /** 可选：切换手册与真相的回调（未传时读取 V3SessionBridge） */
  onSelectTruth?: (truth: boolean) => void;
  /** 可选：顶栏倒计时显示 */
  countdownText?: string | null;
  /** 可选：侧栏麦克风按钮回调（默认切换到对话页） */
  onMic?: () => void;
}

export function Frame({
  tools,
  hideNav = false,
  hideChrome = false,
  bannerRightOffset = 0,
  overlay,
  children,
  ...p
}: FrameProps & {
  tools?: React.ReactNode;
  hideNav?: boolean;
  /** 隐藏顶栏与导航栏但不卸载主舞台 children，避免手势树被中途销毁 */
  hideChrome?: boolean;
  /** 右侧分屏面板宽度（如横屏个人黑板），将顶栏工具限制在左侧主区域 */
  bannerRightOffset?: number;
  /** 渲染在 frame-main 之外的顶层浮层（如 Toast、底部输入停靠层、高 zIndex 菜单） */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { c, tall, dt, dl } = useV2();
  const bridge = useV3SessionBridge();
  const [skipFocused, setSkipFocused] = useState(false);
  const mainRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const activeGroup = sectionToV3Group(p.section);
  const lastSectionByGroupRef = useRef<Record<V3RailGroup, V2Section>>({
    read: 'book',
    investigate: 'cards',
    talk: 'talk',
  });
  useEffect(() => {
    lastSectionByGroupRef.current[activeGroup] = p.section;
  }, [activeGroup, p.section]);

  const hasHandbook = p.hasHandbook ?? bridge?.hasHandbook;
  const hasTruth = p.hasTruth ?? bridge?.hasTruth;
  const viewingTruth = p.viewingTruth ?? bridge?.viewingTruth ?? false;
  const onSelectTruth = p.onSelectTruth ?? bridge?.onSelectTruth;
  const countdownText = p.countdownText ?? bridge?.countdownText ?? null;

  const subItems = useMemo(
    () =>
      resolveV3SubItems({
        group: activeGroup,
        availableSections: p.availableSections,
        hasHandbook,
        hasTruth,
      }),
    [activeGroup, p.availableSections, hasHandbook, hasTruth],
  );

  const handleSelectGroup = useCallback(
    (group: V3RailGroup) => {
      if (group === activeGroup) return;
      const groupItems = resolveV3SubItems({
        group,
        availableSections: p.availableSections,
        hasHandbook,
        hasTruth,
      });
      const remembered = lastSectionByGroupRef.current[group];
      const target = groupItems.find(item => item.section === remembered)?.section
        ?? groupItems[0]?.section;
      if (target) {
        p.onSection(target);
      }
    },
    [activeGroup, hasHandbook, hasTruth, p],
  );

  const handleSelectSubItem = useCallback(
    (item: V3SubItem) => {
      if (item.section === 'manual') {
        onSelectTruth?.(Boolean(item.truth));
      }
      p.onSection(item.section);
    },
    [onSelectTruth, p],
  );

  const handleMic = useCallback(() => {
    if (p.onMic) {
      p.onMic();
      return;
    }
    if (bridge?.onMic) {
      bridge.onMic();
      return;
    }
    if (p.section !== 'talk' && p.section !== 'whisper') {
      p.onSection('talk');
    }
  }, [bridge, p]);

  const handleSkipToMain = useCallback(() => {
    const node = mainRef.current as unknown as { focus?: (opts?: { preventScroll?: boolean }) => void } | null;
    if (node && typeof node.focus === 'function') {
      try {
        node.focus({ preventScroll: true });
      } catch {
        node.focus();
      }
    }
  }, []);

  const mainProps = { role: 'main', tabIndex: Platform.OS === 'web' ? -1 : undefined } as Record<string, unknown>;
  const showRail = !hideNav && !hideChrome;
  // 横屏：左侧让出 V3_RAIL_WIDTH（88px）与安全区；
  // 竖屏：现有页面（ReaderView/CluesView/ChatCore）内部已按 64px 底栏预留底部空间，
  // 第三版竖屏底栏为 96px，仅需额外让出 32px，避免把居中的纸页顶进顶栏。
  const mainStyle = showRail
    ? tall
      ? { position: 'absolute' as const, left: 0, right: 0, top: 0, bottom: 32 }
      : { position: 'absolute' as const, left: V3_RAIL_WIDTH + dl, right: 0, top: 0, bottom: 0 }
    : StyleSheet.absoluteFill;

  return (
    <View style={StyleSheet.absoluteFill}>
      <Glow />
      {Platform.OS === 'web' && !hideChrome && (
        <Pressable
          testID="frame-skip-to-main"
          accessibilityRole="link"
          accessibilityLabel="跳到主内容"
          onFocus={() => setSkipFocused(true)}
          onBlur={() => setSkipFocused(false)}
          onPress={handleSkipToMain}
          style={[
            styles.skipLink,
            skipFocused
              ? [styles.skipLinkVisible, { top: 12 + dt, left: 16 + dl, backgroundColor: c.acc, borderColor: c.ink }]
              : styles.skipLinkHidden,
          ]}
        >
          <Text style={[styles.skipLinkText, { color: c.on }]}>跳到主内容</Text>
        </Pressable>
      )}
      {!hideChrome && (
        <V3TopBar
          section={p.section}
          activeGroup={activeGroup}
          viewingTruth={viewingTruth}
          subItems={subItems}
          fresh={p.fresh}
          seat={p.seat}
          phase={p.phase}
          countdownText={countdownText}
          network={p.network}
          bannerRightOffset={bannerRightOffset}
          hideRail={hideNav}
          tools={tools}
          onPhase={p.onPhase}
          onDevices={p.onDevices}
          onReconnect={p.onReconnect}
          onSettings={p.onSettings}
          onSelectSubItem={handleSelectSubItem}
        />
      )}
      <View ref={mainRef} testID="frame-main" style={mainStyle} {...mainProps}>
        {children}
      </View>
      {showRail && (
        <V3RailNav
          activeGroup={activeGroup}
          fresh={p.fresh}
          seat={p.seat}
          onSeat={p.onSeat}
          onSelectGroup={handleSelectGroup}
          onMic={handleMic}
        />
      )}
      {overlay}
    </View>
  );
}

const styles = StyleSheet.create({
  skipLink: { position: 'absolute', zIndex: V2_LAYERS.skipLink },
  skipLinkHidden: { width: 1, height: 1, margin: -1, overflow: 'hidden', opacity: 0, top: 0, left: 0 },
  skipLinkVisible: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 20, borderWidth: 2, opacity: 1 },
  skipLinkText: { fontFamily: SONG, fontSize: 16, fontWeight: '700' },
});
