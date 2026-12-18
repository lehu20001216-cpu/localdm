import React, { useId } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, Rise, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { BackdropBlur, ChatAvatarThumb, type ChatAvatarSource } from './kitExtra';

export interface DeviceItem {
  id: string;
  name: string;
  avatar: ChatAvatarSource;
  isSelf?: boolean;
  isAdmin?: boolean;
  online: boolean;
}

export interface DevicesModalProps {
  visible: boolean;
  devices: readonly DeviceItem[];
  onClose: () => void;
  isAdmin?: boolean;
  onRequestTakeover?: () => void;
}

/** 已连平板列表弹窗（对应设计稿 .dg.dvl 与 DevicesPopover.tsx）。 */
export function DevicesModal({ visible, devices, onClose, isAdmin, onRequestTakeover }: DevicesModalProps) {
  const { c, w, h } = useV2();
  const titleId = useId();

  useAndroidBack(62, visible, () => {
    onClose();
    return true;
  });

  if (!visible) return null;

  const dialogW = Math.min(620, w - 48);
  const onlineCount = devices.filter(d => d.online).length;

  return (
    <WebDialogContainer
      visible={visible}
      onClose={onClose}
      labelledBy={titleId}
      accessibilityLabel={`已连 ${onlineCount} 台平板`}
      testID="devices-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={onClose} label="关闭平板列表" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            maxHeight: Math.round(h * 0.9),
            backgroundColor: mix(c.pop, 0.97),
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <View style={styles.header}>
          <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
            已连 {onlineCount} 台平板
          </Text>
          <IconButton testID="devices-close-btn" icon="x" label="关闭" onPress={onClose} />
        </View>

        <ScrollView showsVerticalScrollIndicator={false}>
          {devices.length === 0 ? (
            <View style={[styles.emptyBox, { borderTopColor: c.hair }]}>
              <Text style={{ fontFamily: SONG, fontSize: 17, color: c.ink3 }}>暂无已连平板</Text>
            </View>
          ) : (
            devices.map(item => (
              <View key={item.id} testID={`device-row-${item.id}`} style={[styles.row, { borderTopColor: c.hair }]}>
                <ChatAvatarThumb avatar={item.avatar} size={44} />
                <Text numberOfLines={1} style={[styles.name, { color: c.ink }]}>
                  {item.name}
                </Text>
                {item.isSelf && <Text style={[styles.tag, { color: c.acc }]}>本机</Text>}
                {item.isAdmin && <Text style={[styles.tag, { color: c.acc }]}>管理员</Text>}
                {!item.online && <Text style={[styles.tag, { color: c.ink3 }]}>离线</Text>}
              </View>
            ))
          )}
        </ScrollView>

        {isAdmin === false && onRequestTakeover ? (
          <View style={[styles.footer, { borderTopColor: c.hair }]}>
            <V2Pressable
              testID="devices-takeover-admin-btn"
              feedback="scale"
              accessibilityRole="button"
              accessibilityLabel="接管管理员"
              onPress={onRequestTakeover}
              style={[styles.takeoverBtn, { borderColor: c.acc, backgroundColor: c.soft }]}
            >
              <Text style={[styles.takeoverBtnText, { color: c.acc }]}>接管管理员</Text>
            </V2Pressable>
          </View>
        ) : null}
      </Rise>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    borderRadius: 28,
    paddingVertical: 34,
    paddingHorizontal: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 27,
  },
  emptyBox: {
    borderTopWidth: 1,
    paddingVertical: 28,
    alignItems: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    borderTopWidth: 1,
    gap: 22,
  },
  name: {
    flex: 1,
    minWidth: 0,
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 18,
  },
  tag: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 16,
  },
  footer: {
    marginTop: 12,
    paddingTop: 16,
    borderTopWidth: 1,
    alignItems: 'flex-end',
  },
  takeoverBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
  },
  takeoverBtnText: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 16,
  },
});
