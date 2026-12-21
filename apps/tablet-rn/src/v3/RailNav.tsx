import type { ImageSource } from 'expo-image';
import React, { useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { normalizeButtonA11yProps } from '../components/webAria';
import type { V2Section } from '../v2/Frame';
import { Avatar } from '../v2/kit';
import { chineseNumber } from '../v2/fanLayout';
import { V3IconButton, V3MicButton } from './Button';
import { V3Dot, V3Highlight } from './Controls';
import { V3Icon } from './icons';
import { V3_FONTS, V3_LAYERS, useV3 } from './theme';

export type V3RailGroup = 'read' | 'investigate' | 'talk';

export interface V3SubItem {
  id: 'book' | 'manual' | 'truth' | 'cards' | 'board' | 'timeline' | 'talk' | 'whisper';
  section: V2Section;
  label: string;
  truth?: boolean;
}

export const V3_RAIL_WIDTH = 88;
export const V3_RAIL_BOTTOM_HEIGHT = 96;
export const V3_TOP_HEIGHT = 64;

export const V3_RAIL_ITEMS: readonly { key: V3RailGroup; label: string; defaultSection: V2Section }[] = [
  { key: 'read', label: '读', defaultSection: 'book' },
  { key: 'investigate', label: '查', defaultSection: 'cards' },
  { key: 'talk', label: '说', defaultSection: 'talk' },
];

export function sectionToV3Group(section: V2Section): V3RailGroup {
  if (section === 'book' || section === 'manual') return 'read';
  if (section === 'cards' || section === 'board' || section === 'timeline') return 'investigate';
  return 'talk';
}

export function groupHasFresh(group: V3RailGroup, fresh: readonly V2Section[]): boolean {
  if (group === 'read') return fresh.includes('book') || fresh.includes('manual');
  if (group === 'investigate') {
    return fresh.includes('cards') || fresh.includes('board') || fresh.includes('timeline');
  }
  return fresh.includes('talk') || fresh.includes('whisper');
}

export function resolveV3SubItems({
  group,
  availableSections,
  hasHandbook,
  hasTruth,
}: {
  group: V3RailGroup;
  availableSections?: readonly V2Section[];
  hasHandbook?: boolean;
  hasTruth?: boolean;
}): V3SubItem[] {
  const allowed = (s: V2Section) => !availableSections || availableSections.includes(s);
  if (group === 'read') {
    const items: V3SubItem[] = [];
    if (allowed('book')) items.push({ id: 'book', section: 'book', label: '角色本', truth: false });
    const manualAllowed = allowed('manual');
    if (manualAllowed) {
      const showHandbook = hasHandbook !== undefined ? hasHandbook : true;
      const showTruth = hasTruth === true;
      if (showHandbook || !showTruth) {
        items.push({ id: 'manual', section: 'manual', label: '手册', truth: false });
      }
      if (showTruth) {
        items.push({ id: 'truth', section: 'manual', label: '真相', truth: true });
      }
    }
    return items;
  }
  if (group === 'investigate') {
    const items: V3SubItem[] = [];
    if (allowed('cards')) items.push({ id: 'cards', section: 'cards', label: '线索' });
    if (allowed('board')) items.push({ id: 'board', section: 'board', label: '黑板' });
    if (allowed('timeline')) items.push({ id: 'timeline', section: 'timeline', label: '时间线' });
    return items;
  }
  const items: V3SubItem[] = [];
  if (allowed('talk')) items.push({ id: 'talk', section: 'talk', label: '对话' });
  if (allowed('whisper')) items.push({ id: 'whisper', section: 'whisper', label: '只给主持人' });
  return items;
}

export interface V3RailNavProps {
  activeGroup: V3RailGroup;
  fresh: readonly V2Section[];
  seat: { name: string; avatar: ImageSource | null; admin: boolean };
  onSeat: () => void;
  onSelectGroup: (group: V3RailGroup) => void;
  onMic: () => void;
}

/**
 * 第三版局内主导航（testID="v3-rail"）：
 * - 横屏在左（88px 竖排），竖屏在底（96px 横排）
 * - 只保留头像座位、读 / 查 / 说 三项和麦克风按钮
 */
export function V3RailNav({
  activeGroup,
  fresh,
  seat,
  onSeat,
  onSelectGroup,
  onMic,
}: V3RailNavProps) {
  const { c, tall, dt, db, dl } = useV3();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const navProps = { role: 'navigation' } as Record<string, unknown>;
  const seatA11y = normalizeButtonA11yProps('button', {});

  return (
    <View
      testID="v3-rail"
      accessibilityLabel="主导航"
      style={[
        styles.railBase,
        { backgroundColor: c.bg2 },
        tall
          ? [
              styles.railPortrait,
              {
                height: V3_RAIL_BOTTOM_HEIGHT + db,
                paddingBottom: db,
              },
            ]
          : [
              styles.railLandscape,
              {
                width: V3_RAIL_WIDTH + dl,
                paddingLeft: dl,
                paddingTop: 20 + dt,
                paddingBottom: 20 + db,
              },
            ],
      ]}
      {...navProps}
    >
      <Pressable
        testID="nav-seat"
        {...seatA11y}
        accessibilityRole="button"
        accessibilityLabel={`${seat.name}，当前角色，点击管理座位`}
        hitSlop={6}
        onPress={onSeat}
        onFocus={() => {
          if (Platform.OS === 'web') setFocusedKey('seat');
        }}
        onBlur={() => {
          if (Platform.OS === 'web') setFocusedKey(null);
        }}
        style={state => [
          styles.seatBtn,
          seat.admin && {
            borderWidth: 2,
            borderColor: c.mark,
          },
          state.pressed && { opacity: 0.78 },
          Platform.OS === 'web' && focusedKey === 'seat'
            ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 3 } as unknown as ViewStyle)
            : null,
        ]}
      >
        <Avatar source={seat.avatar} name={seat.name} size={52} decorative />
      </Pressable>

      {!tall ? <View style={styles.topGap} /> : null}

      <View
        accessibilityRole="tablist"
        style={tall ? styles.tabListPortrait : styles.tabListLandscape}
      >
        {V3_RAIL_ITEMS.map(item => {
          const selected = item.key === activeGroup;
          const hasDot = !selected && groupHasFresh(item.key, fresh);
          const tabA11y = normalizeButtonA11yProps('tab', { selected });
          return (
            <Pressable
              key={item.key}
              testID={`v3-rail-${item.key}`}
              {...tabA11y}
              accessibilityRole="tab"
              accessibilityLabel={hasDot ? `${item.label}，有新内容` : item.label}
              accessibilityState={{ selected }}
              onPress={() => onSelectGroup(item.key)}
              onFocus={() => {
                if (Platform.OS === 'web') setFocusedKey(item.key);
              }}
              onBlur={() => {
                if (Platform.OS === 'web') setFocusedKey(null);
              }}
              style={state => [
                tall ? styles.railItemPortrait : styles.railItemLandscape,
                state.pressed && !selected && { opacity: 0.78 },
                Platform.OS === 'web' && focusedKey === item.key
                  ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: -2 } as unknown as ViewStyle)
                  : null,
              ]}
            >
              <View
                style={[
                  styles.railPill,
                  selected && { backgroundColor: c.ln },
                ]}
              >
                <Text
                  allowFontScaling={false}
                  style={[
                    styles.railLabel,
                    { color: selected ? c.fg : c.fg3 },
                  ]}
                >
                  {item.label}
                </Text>
              </View>
              {hasDot ? (
                <V3Dot
                  testID={`v3-rail-dot-${item.key}`}
                  style={tall ? styles.railDotPortrait : styles.railDotLandscape}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {!tall ? <View style={styles.flex} /> : null}

      <V3MicButton
        testID="v3-rail-mic"
        label="按住问主持人"
        onPress={onMic}
      />
    </View>
  );
}

export interface V3TopBarProps {
  section: V2Section;
  activeGroup: V3RailGroup;
  viewingTruth: boolean;
  subItems: readonly V3SubItem[];
  fresh: readonly V2Section[];
  seat: { name: string; avatar: ImageSource | null; admin: boolean };
  phase: { number: number; name: string } | null;
  countdownText?: string | null;
  network: 'online' | 'offline' | 'reconnecting' | 'back';
  bannerRightOffset?: number;
  hideRail?: boolean;
  tools?: React.ReactNode;
  onPhase: () => void;
  onDevices: () => void;
  onReconnect: () => void;
  onSettings: () => void;
  onSelectSubItem: (item: V3SubItem) => void;
}

/**
 * 第三版局内顶栏（testID="frame-banner"，对应 屏.css .now + .sub）：
 * - 左：现在该做什么（荧光笔标注，点击开控场抽屉）、倒计时、网络状态、管理员入口
 * - 右：当前大类下的子页切换（角色本/手册/真相、线索/黑板/时间线、对话/只给主持人）、分隔线、本页工具与设置入口
 */
export function V3TopBar({
  section,
  viewingTruth,
  subItems,
  fresh,
  seat,
  phase,
  countdownText,
  network,
  bannerRightOffset = 0,
  hideRail = false,
  tools,
  onPhase,
  onDevices,
  onReconnect,
  onSettings,
  onSelectSubItem,
}: V3TopBarProps) {
  const { c, tall, dt, dl, dr } = useV3();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const bannerProps = { role: 'banner' } as Record<string, unknown>;
  const notice = network === 'offline' ? '离线阅读中' : network === 'reconnecting' ? '重连中' : network === 'back' ? '已重新连上' : '';

  const phaseText = phase
    ? phase.number > 0
      ? `${chineseNumber(phase.number)} · ${phase.name}`
      : phase.name
    : '';
  const phaseA11yLabel = phase
    ? phase.number > 0
      ? `${chineseNumber(phase.number)} ${phase.name}，第 ${phase.number} 个环节，看全部环节`
      : `${phase.name}，看全部环节`
    : '';

  return (
    <View
      testID="frame-banner"
      accessibilityLabel="顶部栏"
      pointerEvents="box-none"
      style={[
        styles.topBar,
        {
          top: dt,
          left: !tall && !hideRail ? V3_RAIL_WIDTH + dl : dl,
          right: dr + bannerRightOffset,
          paddingLeft: tall ? 14 : 24,
          paddingRight: tall ? 10 : 18,
        },
      ]}
      {...bannerProps}
    >
      {phase ? (
        <Pressable
          testID="nav-phase"
          accessibilityRole="button"
          accessibilityLabel={phaseA11yLabel}
          onPress={onPhase}
          onFocus={() => {
            if (Platform.OS === 'web') setFocusedKey('phase');
          }}
          onBlur={() => {
            if (Platform.OS === 'web') setFocusedKey(null);
          }}
          style={state => [
            styles.phaseBtn,
            state.pressed && { opacity: 0.8 },
            Platform.OS === 'web' && focusedKey === 'phase'
              ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 2 } as unknown as ViewStyle)
              : null,
          ]}
        >
          <V3Highlight textStyle={tall ? styles.phaseTextCompact : undefined}>
            {phaseText}
          </V3Highlight>
        </Pressable>
      ) : null}

      {countdownText ? (
        <Text
          testID="v3-now-countdown"
          style={[styles.countdown, { color: c.fg }]}
        >
          {countdownText}
        </Text>
      ) : null}

      {seat.admin && !tall ? (
        <Pressable
          testID="nav-admin-devices"
          accessibilityRole="button"
          accessibilityLabel="管理员，查看平板设备"
          hitSlop={6}
          onPress={onDevices}
          style={state => [styles.adminTextBtn, state.pressed && { opacity: 0.72 }]}
        >
          <Text style={[styles.adminText, { color: c.fg2 }]}>管理员</Text>
        </Pressable>
      ) : null}

      {notice ? (
        <Pressable
          testID="v3-network-notice"
          disabled={network !== 'offline'}
          onPress={onReconnect}
          accessibilityRole={network === 'offline' ? 'button' : 'text'}
          accessibilityLabel={network === 'offline' ? '离线阅读中，点击重连' : notice}
          accessibilityLiveRegion="polite"
          style={styles.networkBtn}
        >
          <V3Icon name={network === 'offline' ? 'offline' : 'reconnect'} size={18} color={c.mark} />
          <Text numberOfLines={1} style={[styles.networkText, { color: c.fg2 }]}>
            {notice}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.flex} />

      {subItems.length > 0 ? (
        <View
          testID="v3-sub-tabs"
          accessibilityRole="tablist"
          accessibilityLabel="子页面切换"
          style={[styles.subRow, tall && styles.subRowCompact]}
        >
          {subItems.map(item => {
            const isSelected = item.section === 'manual'
              ? section === 'manual' && Boolean(item.truth) === viewingTruth
              : section === item.section;
            const hasSubDot = !isSelected && fresh.includes(item.section) && !item.truth;
            return (
              <Pressable
                key={item.id}
                testID={`v3-sub-${item.id}`}
                accessibilityRole="tab"
                accessibilityLabel={hasSubDot ? `${item.label}，有新内容` : item.label}
                accessibilityState={{ selected: isSelected }}
                onPress={() => onSelectSubItem(item)}
                onFocus={() => {
                  if (Platform.OS === 'web') setFocusedKey(`sub-${item.id}`);
                }}
                onBlur={() => {
                  if (Platform.OS === 'web') setFocusedKey(null);
                }}
                style={state => [
                  styles.subBtn,
                  state.pressed && !isSelected && { opacity: 0.75 },
                  Platform.OS === 'web' && focusedKey === `sub-${item.id}`
                    ? ({ outlineStyle: 'solid', outlineWidth: 2, outlineColor: c.mark, outlineOffset: 2 } as unknown as ViewStyle)
                    : null,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.subLabel,
                    {
                      color: isSelected ? c.fg : c.fg3,
                      fontWeight: isSelected ? '700' : '500',
                    },
                  ]}
                >
                  {item.label}
                </Text>
                {hasSubDot ? (
                  <V3Dot testID={`v3-sub-dot-${item.id}`} style={styles.subDot} />
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={[styles.divider, { backgroundColor: c.ln2 }]} />

      <View style={styles.toolsRow}>
        {tools}
        {seat.admin && tall ? (
          <V3IconButton
            testID="tool-devices-btn"
            icon="devices"
            label="查看平板设备"
            active
            onPress={onDevices}
          />
        ) : null}
        <V3IconButton
          testID="tool-settings-btn"
          icon="settings"
          label="设置"
          onPress={onSettings}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  railBase: {
    position: 'absolute',
    zIndex: V3_LAYERS.frameChrome,
    alignItems: 'center',
  },
  railLandscape: {
    left: 0,
    top: 0,
    bottom: 0,
    flexDirection: 'column',
  },
  railPortrait: {
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 28,
  },
  seatBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topGap: {
    height: 22,
  },
  tabListLandscape: {
    alignItems: 'center',
  },
  tabListPortrait: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  railItemLandscape: {
    width: V3_RAIL_WIDTH,
    height: 84,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  railItemPortrait: {
    width: 76,
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  railPill: {
    width: 60,
    height: 60,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railLabel: {
    fontFamily: V3_FONTS.song,
    fontSize: 26,
    fontWeight: '600',
  },
  railDotLandscape: {
    position: 'absolute',
    top: 20,
    right: 20,
  },
  railDotPortrait: {
    position: 'absolute',
    top: 14,
    right: 14,
  },
  topBar: {
    position: 'absolute',
    zIndex: V3_LAYERS.frameChrome,
    height: V3_TOP_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  phaseBtn: {
    minHeight: 44,
    justifyContent: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  phaseTextCompact: {
    fontSize: 16,
  },
  countdown: {
    fontFamily: V3_FONTS.song,
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  adminTextBtn: {
    minHeight: 44,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  adminText: {
    fontFamily: V3_FONTS.hei,
    fontSize: 15,
    fontWeight: '500',
  },
  networkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
  },
  networkText: {
    fontFamily: V3_FONTS.hei,
    fontSize: 15,
    fontWeight: '500',
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  subRowCompact: {
    gap: 12,
  },
  subBtn: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 2,
  },
  subLabel: {
    fontFamily: V3_FONTS.hei,
    fontSize: 16,
  },
  subDot: {
    marginLeft: 2,
  },
  divider: {
    width: 1,
    height: 24,
    marginHorizontal: 4,
  },
  toolsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  flex: {
    flex: 1,
  },
});
