import React, { useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, Rise, TextButton, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { BackdropBlur } from './kitExtra';

export interface DisconnectConfirmModalProps {
  visible: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** 赛前等待/选角阶段按安卓返回键时的断开连接确认框。 */
export function DisconnectConfirmModal(p: DisconnectConfirmModalProps) {
  const { c, w } = useV2();
  const titleId = useId();

  useAndroidBack(64, p.visible, () => {
    p.onCancel();
    return true;
  });

  if (!p.visible) return null;

  const dialogW = Math.min(460, w - 48);

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={p.onCancel}
      labelledBy={titleId}
      accessibilityLabel="断开当前连接？"
      testID="disconnect-confirm-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.confirmModal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={p.onCancel} label="继续等待" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            backgroundColor: mix(c.pop, 0.97),
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <View style={styles.header}>
          <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
            断开当前连接？
          </Text>
          <IconButton testID="disconnect-confirm-close" icon="x" label="关闭" onPress={p.onCancel} />
        </View>

        <Text style={[styles.body, { color: c.ink2 }]}>
          离开后将清除本机与主持电脑的连接，需要重新扫码或输入地址入桌。
        </Text>

        <View style={styles.actions}>
          <TextButton
            testID="disconnect-confirm-leave"
            text="断开连接"
            onPress={p.onConfirm}
            textStyle={styles.secondaryText}
          />
          <V2Pressable
            testID="disconnect-confirm-stay"
            accessibilityRole="button"
            accessibilityLabel="继续等待"
            feedback="opacity"
            onPress={p.onCancel}
            style={[styles.primaryBtn, { backgroundColor: c.acc }]}
          >
            <Text style={[styles.primaryText, { color: c.on }]}>继续等待</Text>
          </V2Pressable>
        </View>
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
    borderRadius: 20,
    paddingVertical: 30,
    paddingHorizontal: 32,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  title: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 24,
    lineHeight: 34,
  },
  body: {
    fontFamily: SONG,
    fontWeight: '400',
    fontSize: 16,
    lineHeight: 28,
    marginTop: 18,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 24,
    marginTop: 30,
  },
  secondaryText: {
    fontSize: 16,
  },
  primaryBtn: {
    minHeight: 44,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 16,
  },
});
