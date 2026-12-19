import React, { useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { Rise, TextButton, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, useV2 } from '../v2/theme';
import { BackdropBlur } from './kitExtra';

export interface DisconnectConfirmModalProps {
  visible: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** 赛前等待/选角阶段按安卓返回键时的断开连接确认框（按第二版 .dg.m 确认框样式统一）。 */
export function DisconnectConfirmModal(p: DisconnectConfirmModalProps) {
  const { c, w } = useV2();
  const titleId = useId();

  useAndroidBack(64, p.visible, () => {
    p.onCancel();
    return true;
  });

  if (!p.visible) return null;

  const dialogW = Math.min(520, Math.max(310, w - 48));

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={p.onCancel}
      labelledBy={titleId}
      accessibilityLabel="断开主持电脑？"
      testID="disconnect-confirm-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.confirmModal }]}
    >
      <BackdropBlur opacity={0.62} blurPx={10} onPress={p.onCancel} label="取消" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            backgroundColor: c.pop,
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
          断开主持电脑？
        </Text>

        <Text style={[styles.body, { color: c.ink2 }]}>
          离开后将清除本机与主持电脑的连接，需要重新扫码或输入地址入桌。
        </Text>

        <View style={styles.actions}>
          <TextButton
            testID="disconnect-confirm-stay"
            text="取消"
            label="取消"
            onPress={p.onCancel}
            textStyle={styles.cancelText}
          />
          <V2Pressable
            testID="disconnect-confirm-leave"
            accessibilityRole="button"
            accessibilityLabel="断开"
            feedback="scale"
            onPress={p.onConfirm}
            style={[styles.ctaBtn, { backgroundColor: c.acc }]}
          >
            <Text style={[styles.ctaText, { color: c.on }]}>断开</Text>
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
    maxWidth: '88%',
    borderRadius: 28,
    paddingTop: 42,
    paddingHorizontal: 44,
    paddingBottom: 30,
    alignItems: 'center',
    gap: 14,
  },
  title: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 30,
    lineHeight: 40,
    textAlign: 'center',
  },
  body: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 18,
    lineHeight: 32,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 40,
    marginTop: 12,
  },
  cancelText: {
    fontSize: 18,
  },
  ctaBtn: {
    width: 104,
    height: 104,
    borderRadius: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: {
    fontFamily: SONG,
    fontWeight: '700',
    fontSize: 21,
  },
});
