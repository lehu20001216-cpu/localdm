import { type ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { chineseNumber } from '../v2/fanLayout';
import { Capsule, Glow, IconButton, LiveStatusRegion, MainRegion, ScreenHeading, TextButton, Toast } from '../v2/kit';
import { SHADOW, SONG, useV2 } from '../v2/theme';
import { DevicesModal, type DeviceItem } from './DevicesModal';
import { AdminNoticeBanner, BreathingLamp, StoryCoverArt, V2RoundButton } from './kitExtra';
import { ReadingSettingsModal, type ReadingSettingsModalProps } from './ReadingSettingsModal';

export type WaitingViewMode = 'waiting' | 'ready' | 'reconnecting' | 'opened';

export interface WaitingPeerItem {
  id: string;
  label: string;
  isSelf?: boolean;
}

export interface WaitingReadiness {
  role: boolean;
  cards: boolean;
  handbook: boolean;
  truth: boolean;
}

export interface WaitingOpenedStory {
  title: string;
  playerCount: number;
  cover: ImageSource | null;
  paletteIndex?: number;
}

export interface WaitingViewProps {
  mode: WaitingViewMode;
  useAppBackground?: boolean;
  hiddenDevices?: number;
  preparingSweep?: React.ReactNode;
  renderReveal?: (content: React.ReactNode) => React.ReactNode;
  hostAddress?: string;
  linkFailureText?: string | null;
  peers: readonly WaitingPeerItem[];
  deviceCount?: number;
  modalDevices?: readonly DeviceItem[];
  readiness?: WaitingReadiness;
  openedStory?: WaitingOpenedStory | null;
  onChangePc?: () => void;
  onRetryReconnect?: () => void;
  onEnterRolePick?: () => void;
  onOpenDevices?: () => void;
  onOpenSettings?: () => void;
  isAdmin?: boolean;
  onRequestTakeover?: () => void;
  settingsModal?: ReadingSettingsModalProps | null;
  adminNotice?: boolean;
  tip?: string | null;
  onDismissTip?: () => void;
  floatingOverlay?: React.ReactNode;
}

const READINESS_LABELS: ReadonlyArray<readonly [keyof WaitingReadiness, string]> = [
  ['role', '角色本'],
  ['cards', '线索卡'],
  ['handbook', '手册'],
  ['truth', '真相'],
];

export const RECONNECT_STALL_MS = 8_000;

/** 第 5 页：等待主持人开本与准备材料（对应设计稿 wait0 与 WaitingScreen.tsx）。 */
export function WaitingView(p: WaitingViewProps) {
  const { c, w, s, tall, insets, db } = useV2();
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [reconnectStalled, setReconnectStalled] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (p.mode !== 'reconnecting') {
      setReconnectStalled(false);
      return;
    }
    setReconnectStalled(false);
    const timer = setTimeout(() => {
      setReconnectStalled(true);
    }, RECONNECT_STALL_MS);
    return () => clearTimeout(timer);
  }, [p.mode, retryNonce]);

  const handleRetryReconnect = () => {
    setRetryNonce(n => n + 1);
    p.onRetryReconnect?.();
  };

  const onlineCount =
    p.deviceCount ?? (p.modalDevices ? p.modalDevices.filter(d => d.online).length : p.peers.length);

  const resolvedModalDevices = useMemo<readonly DeviceItem[]>(() => {
    if (p.modalDevices) return p.modalDevices;
    return p.peers.map(peer => ({
      id: peer.id,
      name: peer.label,
      avatar: { kind: 'initials', name: peer.label },
      isSelf: peer.isSelf,
      online: true,
    }));
  }, [p.modalDevices, p.peers]);

  const handleOpenDevices = () => {
    if (p.onOpenDevices) {
      p.onOpenDevices();
      return;
    }
    setDevicesOpen(true);
  };

  const readiness: WaitingReadiness = p.readiness ?? {
    role: true,
    cards: true,
    handbook: p.mode === 'ready',
    truth: p.mode === 'ready',
  };
  const allReady = READINESS_LABELS.every(([key]) => readiness[key]);

  const statusText =
    p.mode === 'reconnecting'
      ? p.hostAddress
        ? `正在重连 ${p.hostAddress}`
        : '正在重连主持电脑'
      : p.hostAddress
        ? `已连 ${p.hostAddress}`
        : '已连主持电脑';

  const story = p.openedStory;
  const coverW = Math.round(350 * s);
  const coverH = Math.round(514 * s);
  const openGap = Math.round((tall ? 44 : 74) * s);
  const infoMaxW = tall ? Math.min(640, w - 80) : Math.max(260, w - coverW - openGap - 120);

  const openScene = p.mode === 'opened' && story ? (
    <View
      testID="waiting-opened-stage"
      style={[
        styles.openedRow,
        {
          flexDirection: tall ? 'column' : 'row',
          gap: openGap,
        },
      ]}
    >
      <View
        style={[
          styles.coverShadowBox,
          {
            width: coverW,
            height: coverH,
            boxShadow: SHADOW.zoom,
          },
        ]}
      >
        <StoryCoverArt
          title={story.title}
          source={story.cover}
          publicCover
          paletteIndex={story.paletteIndex ?? 0}
          radius={10}
          titleSize={Math.round(52 * s)}
          titleTop={Math.round(30 * s)}
          titleRight={Math.round(28 * s)}
        />
      </View>

      <View
        style={{
          alignItems: tall ? 'center' : 'flex-start',
          maxWidth: infoMaxW,
        }}
      >
        <Text style={[styles.openKicker, { fontSize: Math.round(20 * s), lineHeight: Math.round(30 * s), color: c.ink2 }]}>
          主持人打开了
        </Text>
        <ScreenHeading
          level={1}
          testID="waiting-opened-title"
          numberOfLines={3}
          style={[
            styles.openTitle,
            {
              fontSize: Math.round(56 * s),
              lineHeight: Math.round(56 * 1.2 * s),
              letterSpacing: Math.round(56 * 0.04 * s),
              color: c.ink,
              textAlign: tall ? 'center' : 'left',
            },
          ]}
        >
          {story.title}
        </ScreenHeading>
        {story.playerCount > 0 && (
          <Text style={[styles.openMeta, { fontSize: Math.round(20 * s), lineHeight: Math.round(30 * s), color: c.ink2 }]}>
            {chineseNumber(story.playerCount)}人
          </Text>
        )}
        <V2RoundButton
          testID="waiting-pick-btn"
          text="选角"
          accessibilityLabel="选角，去选角色"
          size={Math.round(116 * s)}
          fontSize={Math.round(25 * s)}
          onPress={p.onEnterRolePick}
          style={{ marginTop: Math.round((tall ? 34 : 40) * s) }}
        />
      </View>
    </View>
  ) : null;

  return (
    <View testID="waiting-view" style={styles.root}>
      {!p.useAppBackground && <Glow />}

      {/* 顶栏 .tp0 */}
      <View
        testID="waiting-topbar"
        accessibilityLabel="顶部栏"
        style={[styles.topBar, {
          top: 14 + insets.top, left: Math.max(tall ? 24 : 36, insets.left + 16),
          right: Math.max(tall ? 24 : 36, insets.right + 16),
        }]}
        {...({ role: 'banner' } as Record<string, unknown>)}
      >
        <Capsule>
          <IconButton testID="waiting-change-pc-btn" icon="pc" label="换电脑" onPress={p.onChangePc} />
        </Capsule>
        <LiveStatusRegion mode="status" testID="waiting-status-text" style={{ flexShrink: 1 }}>
          <Text numberOfLines={1} style={[styles.connLabel, { color: c.ink2 }]}>
            {statusText}
          </Text>
        </LiveStatusRegion>
        <View style={{ flex: 1 }} />
        <Capsule>
          <TextButton
            testID="waiting-devices-btn"
            text={`${onlineCount} 台平板`}
            label={`${onlineCount} 台平板，查看已连平板`}
            onPress={handleOpenDevices}
            style={{ paddingHorizontal: 14 }}
          />
          <IconButton testID="waiting-settings-btn" icon="set" label="设置" onPress={p.onOpenSettings} />
        </Capsule>
      </View>

      {/* 中央主舞台 .vg */}
      <MainRegion testID="waiting-main" style={[styles.stage, { gap: Math.round(26 * s) }]}>
        {p.renderReveal ? p.renderReveal(openScene) : openScene}
        {!openScene && (
          <>
            <View style={{ marginBottom: Math.round(-40 * s) }}>
              <BreathingLamp size={Math.round(300 * s)} />
            </View>
            <LiveStatusRegion mode="status" testID="waiting-headline-live">
              <ScreenHeading
                level={1}
                testID="waiting-headline"
                style={[
                  styles.headline,
                  {
                    fontSize: Math.round(48 * s),
                    lineHeight: Math.round(48 * 1.2 * s),
                    letterSpacing: Math.round(48 * 0.04 * s),
                    color: c.ink,
                  },
                ]}
              >
                {p.mode === 'reconnecting' ? '正在连接主持电脑' : '等主持人打开剧本'}
              </ScreenHeading>
            </LiveStatusRegion>

            {p.mode === 'reconnecting' && (Boolean(p.linkFailureText) || reconnectStalled) && (
              <LiveStatusRegion
                mode="alert"
                testID="waiting-reconnect-recovery"
                style={[styles.recoveryBox, { maxWidth: Math.min(680, w - 72) }]}
              >
                <Text
                  testID="waiting-reconnect-hint"
                  accessibilityRole={p.linkFailureText ? 'alert' : 'text'}
                  style={[styles.recoveryHint, { color: p.linkFailureText ? c.acc : c.ink2 }]}
                >
                  {p.linkFailureText || '重连时间较长，请确认主持电脑仍在运行且与平板在同一网络'}
                </Text>
                {(p.onRetryReconnect || p.onChangePc) && (
                  <View style={styles.recoveryActions}>
                    {p.onRetryReconnect && (
                      <Capsule>
                        <TextButton
                          testID="waiting-retry-reconnect-btn"
                          text="重试"
                          label="重试，重新连接主持电脑"
                          onPress={handleRetryReconnect}
                          style={{ paddingHorizontal: 18 }}
                        />
                      </Capsule>
                    )}
                    {p.onChangePc && (
                      <Capsule>
                        <TextButton
                          testID="waiting-reconnect-change-pc-btn"
                          text="更换主机/重新连接"
                          label="更换主机/重新连接"
                          onPress={p.onChangePc}
                          style={{ paddingHorizontal: 18 }}
                        />
                      </Capsule>
                    )}
                  </View>
                )}
              </LiveStatusRegion>
            )}

            <View testID="waiting-peers-row" style={[styles.peersRow, { maxWidth: Math.min(820, w - 72) }]}>
              {p.peers.length === 0 ? (
                <Text style={[styles.peerText, { color: c.ink3 }]}>等待其他平板加入</Text>
              ) : (
                p.peers.map(peer => (
                  <Text
                    key={peer.id}
                    numberOfLines={1}
                    style={[styles.peerText, { color: peer.isSelf ? c.acc : c.ink2 }]}
                  >
                    {peer.label}
                  </Text>
                ))
              )}
              {p.hiddenDevices ? (
                <Text style={[styles.peerText, { color: c.ink2 }]}>另有 {p.hiddenDevices} 台</Text>
              ) : null}
            </View>

            <LiveStatusRegion
              mode="status"
              testID="waiting-readiness-row"
              accessible
              accessibilityLabel={allReady ? '材料已齐' : '正在整理材料'}
              style={styles.prepRow}
            >
              {READINESS_LABELS.map(([key, label]) => {
                const ready = readiness[key];
                return (
                  <View key={key} testID={`waiting-readiness-item-${key}`} style={styles.prepItem}>
                    <View
                      style={[
                        styles.prepDot,
                        ready
                          ? { backgroundColor: c.acc }
                          : { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: c.controlBorder },
                      ]}
                    />
                    <Text
                      style={[
                        styles.prepText,
                        {
                          color: ready ? c.ink : c.ink3,
                          fontWeight: ready ? '600' : '400',
                        },
                      ]}
                    >
                      {label}
                    </Text>
                  </View>
                );
              })}
              {p.preparingSweep}
            </LiveStatusRegion>
          </>
        )}
      </MainRegion>

      {!devicesOpen && !p.settingsModal?.visible ? p.floatingOverlay : null}
      {!p.onOpenDevices && (
        <DevicesModal
          visible={devicesOpen}
          devices={resolvedModalDevices}
          isAdmin={p.isAdmin}
          onRequestTakeover={p.onRequestTakeover ? () => {
            setDevicesOpen(false);
            p.onRequestTakeover?.();
          } : undefined}
          onClose={() => setDevicesOpen(false)}
        />
      )}
      {p.settingsModal && <ReadingSettingsModal {...p.settingsModal} />}
      <AdminNoticeBanner visible={Boolean(p.adminNotice)} />
      {p.tip ? <Toast text={p.tip} bottom={120 + db} onPress={p.onDismissTip} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  topBar: {
    position: 'absolute',
    left: 34,
    right: 26,
    height: 52,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  connLabel: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 17,
    flexShrink: 1,
  },
  stage: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
  },
  headline: {
    fontFamily: SONG,
    fontWeight: '600',
    textAlign: 'center',
  },
  recoveryBox: {
    alignItems: 'center',
    gap: 14,
  },
  recoveryHint: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
  },
  recoveryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 12,
  },
  peersRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 30,
    rowGap: 10,
  },
  peerText: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 18,
  },
  prepRow: {
    overflow: 'hidden',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 30,
    rowGap: 8,
  },
  prepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  prepDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  prepText: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 18,
  },
  openedRow: {
    alignItems: 'center',
  },
  coverShadowBox: {
    borderRadius: 10,
  },
  openKicker: {
    fontFamily: SONG,
    fontWeight: '500',
  },
  openTitle: {
    fontFamily: SONG,
    fontWeight: '600',
  },
  openMeta: {
    fontFamily: SONG,
    fontWeight: '500',
  },
});
