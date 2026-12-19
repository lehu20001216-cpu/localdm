import type { ImageSource } from 'expo-image';
import React, { useCallback, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { v2NavMetrics } from '../components/androidLayout';
import { Avatar, Capsule, Glow, Icon, IconButton, V2Pressable } from './kit';
import { chineseNumber } from './fanLayout';
import { V2_LAYERS } from './layers';
import { SONG, useV2 } from './theme';

export type V2Section = 'book' | 'cards' | 'manual' | 'talk' | 'whisper' | 'board' | 'timeline';
const TABS: readonly (readonly [V2Section, string])[] = [
  ['book', '角色本'], ['cards', '线索'], ['manual', '手册'], ['talk', '对话'], ['whisper', '私聊'], ['board', '黑板'], ['timeline', '时间线'],
];

/** 局内每一页共用的顶栏和底部导航，数据来自 Shell。 */
export interface FrameProps {
  section: V2Section;
  onSection: (section: V2Section) => void;
  /** 有新内容、要亮圆点的页 */
  fresh: readonly V2Section[];
  /** 当前可用的底部页签；不传时默认全部展示 */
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
  /** 隐藏顶栏与底栏但不卸载主舞台 children，避免手势树被中途销毁 */
  hideChrome?: boolean;
  /** 右侧分屏面板宽度（如横屏个人黑板），将顶栏工具胶囊限制在左侧主区域，避免双层顶栏叠放（R-08） */
  bannerRightOffset?: number;
  /** 渲染在 frame-main 之外的顶层浮层（如 Toast、底部输入停靠层、高 zIndex 菜单），避免原生端被 frame-main 截断在 zIndex: 20 以下 */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { c, w, tall, dt, db, dl, dr } = useV2();
  const [skipFocused, setSkipFocused] = useState(false);
  const mainRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const serif = { fontFamily: SONG, color: c.ink, fontWeight: '600' } as const;
  const notice = p.network === 'offline' ? '离线阅读中' : p.network === 'reconnecting' ? '重连中' : p.network === 'back' ? '已重新连上' : '';
  const tabs = p.availableSections ? TABS.filter(([key]) => p.availableSections!.includes(key)) : TABS;
  const navMetrics = v2NavMetrics(w, tabs.length);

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

  const bannerProps = { role: 'banner' } as Record<string, unknown>;
  const mainProps = { role: 'main', tabIndex: Platform.OS === 'web' ? -1 : undefined } as Record<string, unknown>;
  const navProps = { role: 'navigation' } as Record<string, unknown>;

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
        <View
          testID="frame-banner"
          accessibilityLabel="顶部栏"
          pointerEvents="box-none"
          style={[
            styles.top,
            {
              top: 14 + dt,
              left: 26 + dl,
              right: (bannerRightOffset > 0 ? 12 : 26) + dr + bannerRightOffset,
              gap: tall ? 14 : bannerRightOffset > 0 ? 12 : 24,
              paddingRight: tall ? 8 : bannerRightOffset > 0 ? 4 : 22,
            },
          ]}
          {...bannerProps}
        >
          <View style={styles.row}>
            <V2Pressable testID="nav-seat" accessibilityRole="button" accessibilityLabel={`${p.seat.name}，当前角色，点击管理座位`}
              onPress={p.onSeat} hitSlop={6} style={[styles.row, { minHeight: 46 }]}>
              <View style={{ borderRadius: 22, boxShadow: p.seat.admin ? `0 0 0 2px ${c.bg}, 0 0 0 3.5px ${c.acc}` : undefined }}>
                <Avatar source={p.seat.avatar} name={p.seat.name} size={40} decorative />
              </View>
              {!tall && <Text numberOfLines={1} style={[serif, { fontSize: 18 }]}>{p.seat.name}</Text>}
            </V2Pressable>
            {p.seat.admin && !tall && (
              <V2Pressable accessibilityRole="button" accessibilityLabel="管理员，查看平板设备" onPress={p.onDevices} hitSlop={6} style={styles.admin}>
                <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 15, color: c.acc }}>管理员</Text>
              </V2Pressable>
            )}
          </View>
          {p.phase && (
            <V2Pressable testID="nav-phase" accessibilityRole="button"
              accessibilityLabel={p.phase.number > 0 ? `${chineseNumber(p.phase.number)} ${p.phase.name}，第 ${p.phase.number} 个环节，看全部环节` : `${p.phase.name}，看全部环节`}
              onPress={p.onPhase} style={[styles.row, { height: 48, paddingHorizontal: tall ? 0 : 8, flexShrink: 1, minWidth: 0 }]}>
              {p.phase.number > 0 && (
                <Text allowFontScaling={false} numberOfLines={1} style={[serif, { fontSize: 32, fontWeight: '900', color: c.acc, flexShrink: 0 }]}>{chineseNumber(p.phase.number)}</Text>
              )}
              <Text numberOfLines={1} style={[serif, { fontSize: tall ? 17 : 19, flexShrink: 1 }]}>{p.phase.name}</Text>
            </V2Pressable>
          )}
          {!!notice && (
            <V2Pressable disabled={p.network !== 'offline'} dimWhenDisabled={false} onPress={p.onReconnect} accessibilityRole={p.network === 'offline' ? 'button' : 'text'}
              accessibilityLabel={p.network === 'offline' ? '离线阅读中，点击重连' : notice} accessibilityLiveRegion="polite"
              style={[styles.row, { height: 46, gap: 8 }]}>
              <Icon name={p.network === 'offline' ? 'off' : 're'} size={19} color={c.acc} />
              <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink2 }}>{notice}</Text>
            </V2Pressable>
          )}
          <View style={{ flex: 1 }} />
          <Capsule>
            {tools}
            {p.seat.admin && tall && <IconButton testID="tool-devices-btn" icon="dev" label="查看平板设备" on onPress={p.onDevices} />}
            <IconButton testID="tool-settings-btn" icon="set" label="设置" onPress={p.onSettings} />
          </Capsule>
        </View>
      )}
      <View ref={mainRef} testID="frame-main" style={StyleSheet.absoluteFill} {...mainProps}>
        {children}
      </View>
      {!hideNav && !hideChrome && (
        <View
          testID="frame-nav"
          accessibilityLabel="主导航"
          style={[styles.nav, { height: 64 + db, paddingBottom: db }]}
          {...navProps}
        >
          <View style={[styles.navList, { gap: navMetrics.gap }]} accessibilityRole="tablist">
            {tabs.map(([key, label]) => (
              <V2Pressable key={key} testID={`nav-${key}`} accessibilityRole="tab" accessibilityLabel={p.fresh.includes(key) ? `${label}，有新内容` : label}
                accessibilityState={{ selected: key === p.section }} onPress={() => p.onSection(key)}
                style={[styles.navItem, { paddingHorizontal: navMetrics.itemPaddingHorizontal }]}>
                <Text numberOfLines={1} style={{ fontFamily: SONG, fontSize: navMetrics.fontSize, fontWeight: key === p.section ? '700' : '500',
                  color: key === p.section ? c.acc : c.ink2 }}>{label}</Text>
                {p.fresh.includes(key) && key !== p.section && <View style={[styles.dot, { backgroundColor: c.acc, right: navMetrics.dotRight }]} />}
              </V2Pressable>
            ))}
          </View>
        </View>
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
  top: { position: 'absolute', zIndex: V2_LAYERS.frameChrome, left: 26, right: 26, height: 50, flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  admin: { height: 46, justifyContent: 'center' },
  nav: { position: 'absolute', zIndex: V2_LAYERS.frameChrome, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  navList: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  navItem: { height: 56, paddingHorizontal: 6, justifyContent: 'center' },
  dot: { position: 'absolute', right: -6, top: 13, width: 7, height: 7, borderRadius: 4 },
});
