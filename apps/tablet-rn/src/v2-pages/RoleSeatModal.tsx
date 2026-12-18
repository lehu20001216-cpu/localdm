import React, { useId } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { IconButton, Rise, TextButton } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { BackdropBlur, ChatAvatarButton, type ChatAvatarSource, HoldUnderlineText } from './kitExtra';

export interface RoleSeatModalProps {
  visible: boolean;
  roleName: string;
  storyTitle: string;
  seatNumber: number;
  avatar: ChatAvatarSource;
  hostAddress: string;
  holdReleaseMs?: number;
  onPressAvatar?: () => void;
  onChangeHost: () => void;
  onReleaseRole: () => void;
  onClose: () => void;
}

/** 座位与连接信息弹窗（对应设计稿 .dg > .seat0 与 RoleSheet.tsx）。 */
export function RoleSeatModal(p: RoleSeatModalProps) {
  const { c, w } = useV2();
  const titleId = useId();

  useAndroidBack(62, p.visible, () => {
    p.onClose();
    return true;
  });

  if (!p.visible) return null;

  const dialogW = Math.min(620, w - 48);

  return (
    <WebDialogContainer
      visible={p.visible}
      onClose={p.onClose}
      labelledBy={titleId}
      accessibilityLabel={p.roleName}
      testID="role-seat-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={p.onClose} label="关闭座位管理" />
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
        <View style={styles.seatHeader}>
          <ChatAvatarButton
            testID="role-seat-avatar"
            avatar={p.avatar}
            size={96}
            label="更换我的头像"
            onPress={p.onPressAvatar}
          />
          <View style={styles.seatInfo}>
            <Text id={titleId} nativeID={titleId} accessibilityRole="header" numberOfLines={1} style={[styles.roleName, { color: c.ink }]}>
              {p.roleName}
            </Text>
            <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 17, color: c.ink2 }}>
              《{p.storyTitle}》　{p.seatNumber} 号座
            </Text>
          </View>
          <IconButton testID="role-seat-close" icon="x" label="关闭" onPress={p.onClose} />
        </View>

        <View style={[styles.row, { borderTopColor: c.hair }]}>
          <Text style={[styles.rowLabel, { color: c.ink }]}>连在 {p.hostAddress}</Text>
          <TextButton
            testID="role-seat-change-pc"
            text="换电脑"
            onPress={p.onChangeHost}
            textStyle={{ fontSize: 18 }}
          />
        </View>

        <View style={[styles.row, { borderTopColor: c.hair }]}>
          <Text style={[styles.rowLabel, { color: c.ink }]}>退出这个角色</Text>
          <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 16, color: c.ink2 }}>
            别人可以选它
          </Text>
          <HoldUnderlineText
            testID="role-release-hold"
            text="按住退出"
            holdMs={p.holdReleaseMs ?? APP_MOTION.afterRevealFade.duration}
            onDone={p.onReleaseRole}
            textStyle={{ fontSize: 18 }}
          />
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
    borderRadius: 28,
    paddingVertical: 34,
    paddingHorizontal: 40,
  },
  seatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 26,
    marginBottom: 20,
  },
  seatInfo: {
    flex: 1,
    minWidth: 0,
  },
  roleName: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 34,
    marginBottom: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    borderTopWidth: 1,
    gap: 22,
  },
  rowLabel: {
    flex: 1,
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 18,
  },
});
