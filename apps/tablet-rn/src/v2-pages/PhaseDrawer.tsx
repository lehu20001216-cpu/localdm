import { LinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { toggleButtonA11y } from '../components/webAria';
import { APP_MOTION } from '../theme/appMotion';
import { FONT } from '../theme/fonts';
import { chineseNumber } from '../v2/fanLayout';
import { Dialog, Icon, IconButton, LiveStatusRegion, TextButton, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { MOTION } from '../v2/motion';
import { SONG, fade, mix, useV2 } from '../v2/theme';
import { type DeviceItem } from './DevicesModal';
import { ExtraIcon } from './icons';
import { BackdropBlur, ChatAvatarThumb, type ChatAvatarSource, HoldUnderlineText, PhaseHoldDial, V2RoundButton } from './kitExtra';
import { StoryPickerModal, type StoryPickerItem } from './StoryPickerModal';

export type PhaseDrawerMode = 'pre' | 'mid' | 'checkpoint' | 'correction' | 'last';
export type PhaseConfirmKind = 'swap' | 'restart' | 'end';
export type PhaseToolPanel = '' | 'devices' | 'more';

export interface PhaseDrawerPhase {
  id?: string;
  title: string;
  description?: string;
}

export interface PhaseDrawerProps {
  visible: boolean;
  onClose: () => void;
  phases: readonly PhaseDrawerPhase[];
  currentPhaseIndex: number;
  mode: PhaseDrawerMode;
  remainingCheckpoints?: number;
  correctionText?: string;
  showCorrection?: boolean;
  onConfirmCorrection?: () => void;
  onDismissCorrection?: () => void;
  isAdmin: boolean;
  adminName: string;
  adminAvatar: ChatAvatarSource;
  paused: boolean;
  submitting?: boolean;
  holdMs?: number;
  devices: readonly DeviceItem[];
  stories: readonly StoryPickerItem[];
  onStartGame: () => void;
  onAdvancePhase: () => void;
  onOverrideCheckpoint: () => void;
  onTogglePause: () => void;
  onReplay: () => void;
  onHostCommand: (action: 'opening' | 'ask-status' | 'ask-rules') => void;
  onRevertPhase: () => void;
  onRevealTruth: () => void;
  onSelectStory: (storyId: string) => void;
  onRestartGame: () => void;
  onEndGame: () => void;
  /** 仅初始打开子面板方便预览与测试注入 */
  initialTool?: PhaseToolPanel;
  initialConfirm?: PhaseConfirmKind | null;
  initialStoryPicker?: boolean;
  feedback?: string | null;
  /** 同一轮次才允许执行按住时看到的操作。 */
  scope?: string;
  primaryAction?: { label: string; disabled: boolean; end: boolean; onExecute: () => void };
  disabled?: Partial<Record<'manage' | 'replay' | 'pause' | 'confirm' | 'ignore' | 'revert' | 'reveal'
    | 'opening' | 'ask-status' | 'ask-rules', boolean>>;
  onRequestStories?: () => Promise<boolean>;
  onHoldSound?: (name: 'down' | 'done') => void;
  onRequestTakeover?: () => void;
}

const CONFIRM_COPY: Record<PhaseConfirmKind, { title: string; body: string; action: string }> = {
  swap: {
    title: '切换剧本？',
    body: '选择新剧本后将重开本局，\n所有平板需要重新认领角色。',
    action: '选剧本',
  },
  restart: {
    title: '重新开始本局？',
    body: '操作后所有平板需要重新认领角色，\n管理员权限会保留在当前平板。',
    action: '重新开始',
  },
  end: {
    title: '结束本局？',
    body: '本局归档后清除当前进度，所有平板返回大厅。\n管理员身份保留。',
    action: '结束本局',
  },
};

/** 控场右侧滑出抽屉（对应设计稿 .mk + .dw 与 PhaseSheet.tsx）。 */
export function PhaseDrawer(p: PhaseDrawerProps) {
  const { c, w, dt, db, reduced } = useV2();
  const titleId = useId();
  const drawerW = Math.min(470, Math.max(300, w - 24));

  const [tool, setTool] = useState<PhaseToolPanel>(p.initialTool ?? '');
  const [confirmKind, setConfirmKind] = useState<PhaseConfirmKind | null>(p.initialConfirm ?? null);
  const [storyPickerOpen, setStoryPickerOpen] = useState(Boolean(p.initialStoryPicker));

  const slideX = useSharedValue(p.visible ? 0 : drawerW);
  const swipeX = useSharedValue(0);

  const listRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const listHRef = useRef(0);
  const rowLayoutRef = useRef<Record<number, { y: number; h: number }>>({});

  useEffect(() => {
    if (!p.visible) {
      setTool(p.initialTool ?? '');
      setConfirmKind(p.initialConfirm ?? null);
      setStoryPickerOpen(Boolean(p.initialStoryPicker));
      swipeX.value = 0;
      slideX.value = drawerW;
      return;
    }
    swipeX.value = 0;
    slideX.value = reduced ? 0 : withTiming(0, { duration: APP_MOTION.viewOvershoot.duration, easing: MOTION.rise.easing });
  }, [p.visible, p.initialTool, p.initialConfirm, p.initialStoryPicker, drawerW, reduced, slideX, swipeX]);

  const scrollCurrentToCenter = useCallback(() => {
    if (!p.visible || p.mode === 'pre') return;
    const row = rowLayoutRef.current[p.currentPhaseIndex];
    const vh = listHRef.current;
    if (!row || vh <= 0) return;
    const targetY = Math.max(0, row.y - vh / 2 + 20);
    listRef.current?.scrollTo({ y: targetY, animated: false });
  }, [p.visible, p.mode, p.currentPhaseIndex]);

  useEffect(() => {
    if (!p.visible) return;
    const timer = setTimeout(scrollCurrentToCenter, 40);
    return () => clearTimeout(timer);
  }, [p.visible, p.currentPhaseIndex, p.phases.length, scrollCurrentToCenter]);

  // 旧指令、双指干扰、还未抬手时触发的另一操作都不能串到下一次。
  type Hold = 'dial' | 'revert' | 'reveal';
  const holding = useRef<Hold | null>(null);
  const [active, setActive] = useState<Hold | null>(null);
  const cancel = useCallback(() => {
    holding.current = null;
    setActive(null);
  }, []);
  const occupied = active !== null || !!p.submitting;
  const start = (kind: Hold) => {
    if (p.submitting || holding.current !== null) { cancel(); return; }
    holding.current = kind;
    setActive(kind);
    p.onHoldSound?.('down');
  };
  const finish = (kind: Hold, action: () => void) => {
    if (!p.isAdmin || p.submitting || holding.current !== kind) return;
    cancel();
    p.onHoldSound?.('done');
    action();
  };
  const handleCloseTop = useCallback(() => {
    cancel();
    if (storyPickerOpen) {
      setStoryPickerOpen(false);
      return;
    }
    if (confirmKind !== null) {
      setConfirmKind(null);
      return;
    }
    p.onClose();
  }, [storyPickerOpen, confirmKind, p, cancel]);

  useAndroidBack(100, p.visible, () => {
    handleCloseTop();
    return true;
  });

  useEffect(() => {
    if (!p.visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleCloseTop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.visible, handleCloseTop]);

  const swipeClose = useMemo(
    () =>
      Gesture.Pan()
        .enabled(p.visible && confirmKind === null && !storyPickerOpen)
        .maxPointers(1)
        .activeOffsetX(18)
        .failOffsetY([-14, 14])
        .onStart(() => {
          runOnJS(cancel)();
        })
        .onUpdate(e => {
          swipeX.value = Math.max(0, e.translationX);
        })
        .onEnd(e => {
          if (e.translationX > 64 || e.velocityX > 500) {
            if (reduced) {
              swipeX.value = 0;
              runOnJS(p.onClose)();
            } else {
              swipeX.value = withTiming(drawerW, APP_MOTION.fadeQuick, ok => {
                if (ok) runOnJS(p.onClose)();
              });
            }
          } else {
            swipeX.value = reduced ? 0 : withSpring(0);
          }
        })
        .onFinalize((_, ok) => {
          if (!ok) swipeX.value = reduced ? 0 : withSpring(0);
        }),
    [p.visible, p.onClose, confirmKind, storyPickerOpen, drawerW, reduced, swipeX, cancel],
  );

  const panelAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: reduced ? 0 : slideX.value + swipeX.value }],
  }));

  if (!p.visible) return null;

  const isLast = p.mode === 'last' || (p.phases.length > 0 && p.currentPhaseIndex >= p.phases.length - 1);
  const nextPhase =
    p.currentPhaseIndex >= 0 && p.currentPhaseIndex + 1 < p.phases.length
      ? p.phases[p.currentPhaseIndex + 1]
      : undefined;

  const holdDuration = p.holdMs ?? APP_MOTION.afterRevealFade.duration;

  const dialActionLabel = p.primaryAction?.label ?? (
    p.phases.length === 0
      ? '等待开局'
      : p.mode === 'pre'
        ? '开始这一局'
        : isLast || !nextPhase
          ? '结束本局'
          : p.mode === 'checkpoint'
            ? `仍然进入\n${nextPhase.title}`
            : nextPhase.title);

  const handleDialDone = () => {
    if (p.submitting || p.phases.length === 0 || p.primaryAction?.disabled) return;
    if (p.primaryAction) {
      if (p.primaryAction.end) setConfirmKind('end');
      else p.primaryAction.onExecute();
      return;
    }
    if (p.mode === 'pre') {
      p.onStartGame();
    } else if (isLast || !nextPhase) {
      setConfirmKind('end');
    } else if (p.mode === 'checkpoint') {
      p.onOverrideCheckpoint();
    } else {
      p.onAdvancePhase();
    }
  };

  const confirmSpec = confirmKind ? CONFIRM_COPY[confirmKind] : null;

  const handleConfirmOk = () => {
    if (holding.current !== null || p.submitting || !p.isAdmin || p.disabled?.manage) return;
    const kind = confirmKind;
    setConfirmKind(null);
    if (kind === 'swap') {
      if (p.onRequestStories) void p.onRequestStories().then(ready => { if (ready) setStoryPickerOpen(true); });
      else setStoryPickerOpen(true);
    } else if (kind === 'restart') {
      p.onRestartGame();
    } else if (kind === 'end') {
      p.onEndGame();
    }
  };

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={handleCloseTop}
      labelledBy={titleId}
      accessibilityLabel={p.isAdmin ? '控场' : '环节进度'}
      testID="phase-drawer-overlay"
      accessibilityViewIsModal
      onTouchStart={event => { if (event.nativeEvent.touches.length > 1) cancel(); }}
      style={[StyleSheet.absoluteFill, { zIndex: V2_LAYERS.drawer }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={handleCloseTop} label={p.isAdmin ? '关闭控场' : '关闭环节进度'} />

      <GestureDetector gesture={swipeClose}>
        <Animated.View
          testID="phase-drawer-panel"
          accessibilityLabel={p.isAdmin ? '控场' : '环节进度'}
          style={[
            styles.drawer,
            {
              width: drawerW,
              paddingTop: 28 + dt,
              paddingBottom: 40 + db,
              backgroundColor: mix(c.pop, 0.97),
              boxShadow: `-30px 0 80px ${fade(0.5)}`,
            },
            panelAnimStyle,
          ]}
        >
          <View style={styles.drawerHeader}>
            <Text
              id={titleId}
              nativeID={titleId}
              accessibilityRole="header"
              style={{ fontFamily: SONG, fontWeight: '600', fontSize: 18, color: c.ink2 }}
            >
              {p.isAdmin ? '控场' : '环节进度'}
            </Text>
            <IconButton
              testID="phase-drawer-close"
              icon="x"
              size={20}
              label={p.isAdmin ? '关闭控场' : '关闭环节进度'}
              onPress={handleCloseTop}
            />
          </View>
          {p.isAdmin && !!p.adminName && (
            <Text testID="phase-admin-names" accessibilityLiveRegion="polite"
              style={{ fontFamily: SONG, fontSize: 15, color: c.ink2, paddingBottom: 8 }}>
              管理员：{p.adminName}
            </Text>
          )}
          {p.paused && (
            <LiveStatusRegion
              mode="status"
              testID="phase-paused-badge"
              style={[styles.pausedBadge, { borderColor: c.controlBorder, backgroundColor: c.soft }]}
            >
              <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 15, color: c.acc }}>
                已暂停
              </Text>
            </LiveStatusRegion>
          )}
          <View testID="phase-timeline-wrap" style={styles.listWrap}>
            <ScrollView
              ref={listRef}
              testID="phase-timeline-scroll"
              showsVerticalScrollIndicator={false}
              style={styles.listScroll}
              contentContainerStyle={styles.listContent}
              onLayout={e => {
                listHRef.current = e.nativeEvent.layout.height;
                scrollCurrentToCenter();
              }}
            >
              {p.phases.length === 0 ? (
                <View style={styles.emptyBox}>
                  <Text style={{ fontFamily: SONG, fontSize: 18, color: c.ink3 }}>等待开局</Text>
                </View>
              ) : (
                p.phases.map((item, k) => {
                  const pre = p.mode === 'pre';
                  const past = !pre && k < p.currentPhaseIndex;
                  const current = !pre && k === p.currentPhaseIndex;
                  return (
                    <View
                      key={`${item.id ?? item.title}-${k}`}
                      testID={`phase-drawer-row-${k}`}
                      onLayout={e => {
                        rowLayoutRef.current[k] = {
                          y: e.nativeEvent.layout.y,
                          h: e.nativeEvent.layout.height,
                        };
                        if (current) scrollCurrentToCenter();
                      }}
                      style={styles.row}
                    >
                      <Text
                        style={{
                          width: 54,
                          textAlign: 'right',
                          fontFamily: SONG,
                          fontSize: current ? 18 : 15,
                          color: current ? c.acc : c.ink3,
                        }}
                      >
                        {chineseNumber(k + 1)}
                      </Text>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={{
                            fontFamily: SONG,
                            fontWeight: current ? '700' : '500',
                            fontSize: current ? 33 : 20,
                            color: current ? c.acc : past ? c.ink3 : c.ink2,
                          }}
                        >
                          {item.title}
                        </Text>
                        {current && item.description ? (
                          <Text style={[styles.descText, { color: c.ink2 }]}>{item.description}</Text>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}
            </ScrollView>
            <LinearGradient
              pointerEvents="none"
              colors={[mix(c.pop, 0.97), mix(c.pop, 0)]}
              style={styles.listFadeTop}
            />
            <LinearGradient
              pointerEvents="none"
              colors={[mix(c.pop, 0), mix(c.pop, 0.97)]}
              style={styles.listFadeBottom}
            />
          </View>

          {p.isAdmin && (p.showCorrection ?? p.mode === 'correction') && (
            <View testID="phase-correction-card" style={[styles.corBox, { borderTopColor: c.hair }]}>
              <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 15, color: c.acc }}>
                待确认 AI 纠错
              </Text>
              <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 20, lineHeight: 32, color: c.ink, marginTop: 2 }}>
                {p.correctionText ?? '主持人提议退回上一环节。'}
              </Text>
              <View style={styles.corActions}>
                <TextButton
                  testID="phase-correction-dismiss"
                  text="忽略"
                  label="忽略 AI 纠错"
                  disabled={occupied || p.disabled?.ignore} onPress={p.onDismissCorrection}
                  textStyle={{ fontSize: 18 }}
                />
                <TextButton
                  testID="phase-correction-confirm"
                  text="确认"
                  label="确认 AI 纠错"
                  on
                  disabled={occupied || p.disabled?.confirm} onPress={p.onConfirmCorrection}
                  textStyle={{ fontSize: 18 }}
                />
              </View>
            </View>
          )}

          {p.isAdmin && p.mode === 'checkpoint' && (
            <LiveStatusRegion mode="status" testID="phase-checkpoint-live">
              <Text testID="phase-checkpoint-hint" style={[styles.checkpointText, { color: c.acc }]}>
                还有 {p.remainingCheckpoints ?? 2} 个卡点没过
              </Text>
            </LiveStatusRegion>
          )}

          {p.feedback ? (
            <LiveStatusRegion mode="status" testID="phase-feedback-live">
              <Text style={{ fontFamily: SONG, fontSize: 15, color: c.acc, paddingTop: 6 }}>{p.feedback}</Text>
            </LiveStatusRegion>
          ) : null}

          {p.isAdmin ? (
            <>
              {tool === 'devices' ? (
                <View style={[styles.subPanelOuter, { borderTopColor: c.hair }]}>
                  <View style={styles.subPanelFadeWrap}>
                    <ScrollView
                      testID="phase-devices-subpanel"
                      showsVerticalScrollIndicator={false}
                      style={styles.subPanelScroll}
                      contentContainerStyle={styles.subPanelDevices}
                    >
                      {p.devices.length === 0 ? (
                        <Text style={{ fontFamily: SONG, fontSize: 16, color: c.ink3, paddingVertical: 12 }}>
                          暂无已连平板
                        </Text>
                      ) : (
                        p.devices.map(dev => (
                          <View key={dev.id} style={styles.inlineDevRow}>
                            <ChatAvatarThumb avatar={dev.avatar} size={34} />
                            <Text numberOfLines={1} style={[styles.inlineDevName, { color: c.ink }]}>
                              {dev.name}
                            </Text>
                            {dev.isSelf && <Text style={[styles.inlineTag, { color: c.acc }]}>本机</Text>}
                            {dev.isAdmin && <Text style={[styles.inlineTag, { color: c.acc }]}>管理员</Text>}
                            {!dev.online && <Text style={[styles.inlineTag, { color: c.ink3 }]}>离线</Text>}
                          </View>
                        ))
                      )}
                    </ScrollView>
                    {p.devices.length > 6 && (
                      <LinearGradient
                        pointerEvents="none"
                        colors={[mix(c.pop, 0), mix(c.pop, 0.97)]}
                        style={styles.subPanelFadeBottom}
                      />
                    )}
                  </View>
                  {p.devices.length > 6 && (
                    <Text style={[styles.subPanelHint, { color: c.ink3 }]}>
                      共 {p.devices.length} 台平板，可上下滑动
                    </Text>
                  )}
                </View>
              ) : tool === 'more' ? (
                <View testID="phase-more-subpanel" style={[styles.moreGrid, { borderTopColor: c.hair }]}>
                  <View style={styles.moreCell}>
                    <TextButton text="念开场白" disabled={occupied || p.disabled?.['opening']} onPress={() => p.onHostCommand('opening')} textStyle={styles.moreBtnText} />
                  </View>
                  <View style={styles.moreCell}>
                    <TextButton text="问进度" disabled={occupied || p.disabled?.['ask-status']} onPress={() => p.onHostCommand('ask-status')} textStyle={styles.moreBtnText} />
                  </View>
                  <View style={styles.moreCell}>
                    <TextButton text="问规则" disabled={occupied || p.disabled?.['ask-rules']} onPress={() => p.onHostCommand('ask-rules')} textStyle={styles.moreBtnText} />
                  </View>
                  <View style={styles.moreCell}>
                    <View style={styles.holdCellWrap}>
                      <HoldUnderlineText
                        testID="phase-more-revert"
                        text="按住退回上一环"
                        holdMs={holdDuration}
                        disabled={p.submitting || p.disabled?.revert || (active !== null && active !== 'revert')}
                        onStart={() => start('revert')} onCancel={cancel}
                        onDone={() => finish('revert', p.onRevertPhase)}
                        textStyle={styles.moreBtnText}
                      />
                    </View>
                  </View>
                  <View style={styles.moreCell}>
                    <View style={styles.holdCellWrap}>
                      <HoldUnderlineText
                        testID="phase-more-reveal"
                        text="按住公开真相"
                        holdMs={holdDuration}
                        disabled={p.submitting || p.disabled?.reveal || (active !== null && active !== 'reveal')}
                        onStart={() => start('reveal')} onCancel={cancel}
                        onDone={() => finish('reveal', p.onRevealTruth)}
                        textStyle={styles.moreBtnText}
                      />
                    </View>
                  </View>
                  <View style={styles.moreCell}>
                    <TextButton
                      testID="phase-more-swap"
                      text="切换剧本"
                      disabled={occupied || p.disabled?.manage} onPress={() => setConfirmKind('swap')}
                      textStyle={styles.moreBtnText}
                    />
                  </View>
                  <View style={styles.moreCell}>
                    <TextButton
                      testID="phase-more-restart"
                      text="重新开始"
                      disabled={occupied || p.disabled?.manage} onPress={() => setConfirmKind('restart')}
                      textStyle={styles.moreBtnText}
                    />
                  </View>
                  <View style={styles.moreCell}>
                    <TextButton
                      testID="phase-more-end"
                      text="结束本局"
                      disabled={occupied || p.disabled?.manage} onPress={() => setConfirmKind('end')}
                      textStyle={styles.moreBtnText}
                    />
                  </View>
                </View>
              ) : (
                <View style={styles.footerAdmin}>
                  <Text style={[styles.nextLabel, { color: c.ink }]}>{dialActionLabel}</Text>
                  <PhaseHoldDial
                    testID="phase-hold-dial"
                    label={`按住确认${dialActionLabel}`}
                    holdMs={holdDuration}
                    disabled={p.phases.length === 0 || Boolean(p.primaryAction?.disabled)}
                    busy={Boolean(p.submitting)}
                    onStart={() => start('dial')} onCancel={cancel}
                    totalPhases={p.phases.length}
                    activePhaseIndex={p.mode === 'pre' ? -1 : p.currentPhaseIndex}
                    onDone={() => finish('dial', handleDialDone)}
                  />
                </View>
              )}

              <View style={[styles.toolBar, { borderTopColor: c.hair }]}>
                <V2Pressable
                  testID="phase-tool-pause"
                  feedback="soft"
                  disabled={occupied || p.disabled?.pause}
                  accessibilityRole="button"
                  accessibilityLabel={p.paused ? '继续本局' : '暂停'}
                  accessibilityState={{ disabled: Boolean(occupied || p.disabled?.pause) }}
                  onPress={p.onTogglePause}
                  style={styles.toolBtn}
                >
                  <ExtraIcon name={p.paused ? 'play' : 'pause'} size={22} color={p.paused ? c.acc : c.ink2} />
                  <Text style={[styles.toolLabel, { color: p.paused ? c.acc : c.ink2 }]}>
                    {p.paused ? '继续本局' : '暂停'}
                  </Text>
                </V2Pressable>

                <V2Pressable
                  testID="phase-tool-replay"
                  feedback="soft"
                  disabled={occupied || p.disabled?.replay}
                  accessibilityRole="button"
                  accessibilityLabel="重播"
                  accessibilityState={{ disabled: Boolean(occupied || p.disabled?.replay) }}
                  onPress={p.onReplay}
                  style={styles.toolBtn}
                >
                  <Icon name="re" size={22} color={c.ink2} />
                  <Text style={[styles.toolLabel, { color: c.ink2 }]}>重播</Text>
                </V2Pressable>

                <V2Pressable
                  testID="phase-tool-devices"
                  feedback="soft"
                  disabled={occupied}
                  {...toggleButtonA11y(tool === 'devices', { disabled: occupied })}
                  accessibilityLabel="设备"
                  onPress={() => setTool(t => (t === 'devices' ? '' : 'devices'))}
                  style={styles.toolBtn}
                >
                  <ExtraIcon name="dev" size={22} color={tool === 'devices' ? c.acc : c.ink2} />
                  <Text style={[styles.toolLabel, { color: tool === 'devices' ? c.acc : c.ink2 }]}>设备</Text>
                </V2Pressable>

                <V2Pressable
                  testID="phase-tool-more"
                  feedback="soft"
                  disabled={occupied}
                  {...toggleButtonA11y(tool === 'more', { disabled: occupied })}
                  accessibilityLabel="更多"
                  onPress={() => setTool(t => (t === 'more' ? '' : 'more'))}
                  style={styles.toolBtn}
                >
                  <ExtraIcon name="more" size={22} color={tool === 'more' ? c.acc : c.ink2} />
                  <Text style={[styles.toolLabel, { color: tool === 'more' ? c.acc : c.ink2 }]}>更多</Text>
                </V2Pressable>
              </View>
            </>
          ) : (
            <View testID="phase-player-footer" style={styles.footerPlayer}>
              <View style={styles.footerPlayerRow}>
                <ChatAvatarThumb avatar={p.adminAvatar} size={56} />
                <Text style={[styles.footerPlayerLabel, { color: c.ink }]}>
                  {p.adminName ? '管理员是' + p.adminName : '还没有管理员，请在电脑上选一位'}
                </Text>
              </View>
              {p.onRequestTakeover ? (
                <V2Pressable
                  testID="phase-takeover-admin-btn"
                  feedback="scale"
                  accessibilityRole="button"
                  accessibilityLabel="接管管理员"
                  onPress={p.onRequestTakeover}
                  style={[styles.footerTakeoverBtn, { borderColor: c.acc, backgroundColor: c.soft }]}
                >
                  <Text style={[styles.footerTakeoverText, { color: c.acc }]}>接管管理员</Text>
                </V2Pressable>
              ) : null}
            </View>
          )}
        </Animated.View>
      </GestureDetector>

      {confirmSpec && (
        <View testID="phase-confirm-layer" pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: V2_LAYERS.topModal }]}>
          <BackdropBlur opacity={0.14} blurPx={10} />
          <Dialog title={confirmSpec.title} body={confirmSpec.body} onClose={() => setConfirmKind(null)}>
            <TextButton testID="phase-confirm-cancel" text="取消" onPress={() => setConfirmKind(null)} />
            <V2RoundButton
              testID="phase-confirm-ok"
              text={confirmSpec.action}
              size={104}
              fontSize={confirmSpec.action.length > 3 ? 18 : 21}
              disabled={occupied || p.disabled?.manage} onPress={handleConfirmOk}
            />
          </Dialog>
        </View>
      )}

      <StoryPickerModal
        visible={storyPickerOpen}
        stories={p.stories}
        onSelectStory={id => {
          setStoryPickerOpen(false);
          p.onSelectStory(id);
        }}
        onClose={() => setStoryPickerOpen(false)}
      />
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  drawer: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    paddingHorizontal: 44,
    flexDirection: 'column',
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    marginRight: -10,
  },
  listWrap: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  },
  pausedBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
  },
  listScroll: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    paddingVertical: 30,
  },
  listFadeTop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    height: 44,
  },
  listFadeBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 44,
  },
  emptyBox: {
    paddingVertical: 60,
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    gap: 16,
    alignItems: 'baseline',
    paddingVertical: 6,
  },
  descText: {
    fontFamily: FONT.sans,
    fontSize: 16,
    lineHeight: 25.6,
    marginTop: 6,
  },
  corBox: {
    borderTopWidth: 1,
    paddingTop: 14,
    paddingBottom: 4,
  },
  corActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 26,
  },
  checkpointText: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 16,
    textAlign: 'right',
    paddingTop: 10,
  },
  subPanelOuter: {
    borderTopWidth: 1,
  },
  subPanelFadeWrap: {
    position: 'relative',
  },
  subPanelScroll: {
    maxHeight: 308,
  },
  subPanelFadeBottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 24,
  },
  subPanelHint: {
    fontFamily: SONG,
    fontSize: 13,
    textAlign: 'center',
    paddingBottom: 6,
  },
  subPanelDevices: {
    paddingVertical: 10,
  },
  inlineDevRow: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  inlineDevName: {
    flex: 1,
    minWidth: 0,
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 17,
  },
  inlineTag: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 15,
  },
  moreGrid: {
    borderTopWidth: 1,
    paddingVertical: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  moreCell: {
    width: '50%',
  },
  holdCellWrap: {
    alignItems: 'flex-start',
  },
  moreBtnText: {
    fontSize: 18,
  },
  footerAdmin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingTop: 20,
  },
  nextLabel: {
    flex: 1,
    textAlign: 'right',
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 21,
    lineHeight: 30,
  },
  footerPlayer: {
    gap: 14,
    paddingTop: 20,
  },
  footerPlayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  footerPlayerLabel: {
    flex: 1,
    flexShrink: 1,
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 21,
    lineHeight: 30,
  },
  footerTakeoverBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  footerTakeoverText: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 15,
  },
  toolBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    paddingTop: 8,
  },
  toolBtn: {
    width: 76,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 7,
  },
  toolLabel: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 15,
  },
});
