import { ActionPressable } from './ActionPressable';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { GlassModal } from './GlassModal';
import { HoldButton } from './HoldButton';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

const ORDINALS = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾', '拾壹', '拾贰'];

const SEAT_PALETTES: readonly [string, string][] = [
  [APP_COLORS.tint6B2332, APP_COLORS.tint280B12],
  [APP_COLORS.tint614223, APP_COLORS.tint26180B],
  [COLORS.night.accent, APP_COLORS.tint3B1219],
  [APP_COLORS.tint294957, APP_COLORS.tint0E1B22],
  [APP_COLORS.tint483358, APP_COLORS.tint1B1224],
  [APP_COLORS.tint3B4A38, APP_COLORS.tint141C13],
];

export function RoleSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < winH;

  const roleName = app.myRole?.displayName ?? '未选角色';
  const rawIdx = app.catalog.roles.findIndex((r) => r.roleId === app.myRoleId);
  const roleIdx = Math.max(1, rawIdx + 1);
  const seatChar = ORDINALS[roleIdx - 1] ?? String(roleIdx);
  const seatColors = SEAT_PALETTES[(roleIdx - 1) % SEAT_PALETTES.length] ?? [COLORS.night.accent, APP_COLORS.tint3B1219];

  const handleReleaseRole = () => {
    const releasedId = app.myRoleId;
    app.setReleasedNotice(`已退回选角界面 · ${roleIdx} 号座现可重新认领`, releasedId);
    onClose();
    app.release();
  };

  return (
    <GlassModal
      visible={visible}
      onClose={onClose}
      variant="sheet"
      blurDim
      sheetBottom={isPortrait ? 24 : 44}
      sheetMaxWidth={720}
    >
      <View style={styles.rhead}>
        <View style={styles.mcardWrap}>
          <LinearGradient colors={seatColors} style={StyleSheet.absoluteFill} />
          <Text style={[styles.mcardChar, { fontFamily: FONT.serif }]}>{seatChar}</Text>
          <Text style={[styles.mcardSub, { fontFamily: FONT.sans }, FONT.tabularNums]}>
            {roleIdx} 号座
          </Text>
        </View>
        <View style={styles.rinfo}>
          <Text style={[styles.rname, { color: palette.ink, fontFamily: FONT.sans }]}>
            {roleName}
          </Text>
          <Text style={[styles.rsub, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
            《{app.catalog.storyTitle}》 · {roleIdx} 号座
          </Text>
        </View>
      </View>

      <View style={[styles.srow, { borderTopColor: palette.glassBorder }]}>
        <View style={styles.slab}>
          <Text style={[styles.sTitle, { color: palette.ink, fontFamily: FONT.sans }]}>连在</Text>
          <Text style={[styles.sSub, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
            {app.serverAddress || '192.168.1.20:5188'}
          </Text>
        </View>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="换电脑"
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          onPress={() => {
            playSfx('tap');
            onClose();
            void app.disconnect();
          }}
          style={[styles.ghostBtn, { borderColor: palette.line }]}
        >
          <Text style={[styles.ghostText, { color: palette.ink2, fontFamily: FONT.sans }]}>
            换电脑
          </Text>
        </ActionPressable>
      </View>

      <View style={[styles.srow, { borderTopColor: palette.glassBorder }]}>
        <View style={styles.slab}>
          <Text style={[styles.sTitle, { color: palette.ink, fontFamily: FONT.sans }]}>退出这个角色</Text>
          <Text style={[styles.sSub, { color: palette.ink3, fontFamily: FONT.sans }]}>
            离开当前座位，别人可以选它
          </Text>
        </View>
        <HoldButton
          testID="role-release-hold"
          label="按住退出"
          variant="warn"
          durationMs={1100}
          height={36}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          borderRadius={999}
          externalProgress={undefined}
          onComplete={handleReleaseRole}
          style={{ paddingHorizontal: 16 }}
          textStyle={{ fontSize: 13 }}
        />
      </View>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  rhead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingTop: 4,
    paddingBottom: SPACE[4],
  },
  mcardWrap: {
    width: 64,
    height: 84,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: designAlpha(APP_COLORS.white, 0.22),
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  mcardChar: {
    fontSize: 38,
    fontWeight: '300',
    lineHeight: 42,
    color: COLORS.day.glow,
  },
  mcardSub: {
    fontSize: 11,
    color: designAlpha(COLORS.day.glow, 0.72),
    marginTop: 2,
  },
  rinfo: {
    flex: 1,
  },
  rname: {
    fontSize: 21,
    fontWeight: '500',
  },
  rsub: {
    fontSize: 13,
    marginTop: 4,
  },
  srow: {
    borderTopWidth: 1,
    paddingVertical: SPACE[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },
  slab: {
    flex: 1,
  },
  sTitle: {
    fontSize: 15,
    fontWeight: '400',
  },
  sSub: {
    fontSize: 12,
    marginTop: 3,
  },
  expWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
  },
  expRing: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtn: {
    height: 36,
    paddingHorizontal: SPACE[4],
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[2],
  },
  ghostText: {
    fontSize: 13,
  },
  doneDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});
