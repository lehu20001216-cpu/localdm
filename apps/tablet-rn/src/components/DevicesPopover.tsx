import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassSurface } from './GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';

export interface DevicesPopoverProps {
  visible: boolean;
  onClose: () => void;
  /** left：游戏顶栏「管理员」按钮下方；right：选本大厅右上角「N 台平板」下方 */
  anchor?: 'left' | 'right';
  topOffset?: number;
}

/**
 * 在线与离线平板列表气泡（对照 v9/02.png）：
 * 显示设备名、角色名或「还没选角色」、在线/离线状态、「本机 · 管理员」标记，
 * 管理员可直接点击「设为管理员 / 撤销」（支持多管理员，离线设备不展示操作按钮且置灰）。
 */
export function DevicesPopover({
  visible,
  onClose,
  anchor = 'right',
  topOffset = 68,
}: DevicesPopoverProps) {
  const app = useAppState();
  const palette = useTheme();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!visible) return null;

  const devices = app.catalog.devices ?? [];
  const onlineCount = devices.filter((d) => d.online !== false).length;

  const toggleAdmin = async (id: string, currentlyAdmin: boolean) => {
    if (!app.isAdmin || busyId !== null) return;
    setBusyId(id);
    setFeedback(null);
    const context = app.adminActionContext();
    const res = await app.adminAction(
      currentlyAdmin ? 'revoke-admin' : 'grant-admin',
      id,
      context,
    );
    setBusyId(null);
    if (!res.ok) {
      setFeedback(res.message);
    }
  };

  return (
    <View style={styles.backdropWrap} pointerEvents="box-none">
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="关闭平板列表" />
      <View
        style={[
          styles.anchorWrap,
          { top: topOffset },
          anchor === 'left' ? styles.anchorLeft : styles.anchorRight,
        ]}
        pointerEvents="box-none"
      >
        <GlassSurface borderRadius={16} style={styles.card}>
          <View style={[styles.headerRow, { borderBottomColor: palette.line }]}>
            <View style={styles.headerTitleRow}>
              <View style={[styles.onlineDot, { backgroundColor: palette.ok }]} />
              <Text style={[styles.headerTitle, { color: palette.ink }]}>
                已连 · {onlineCount} 台平板
              </Text>
            </View>
            <Text style={[styles.headerHint, { color: palette.ink3 }]}>
              {app.isAdmin ? '可协同控场' : '仅管理员可调整'}
            </Text>
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {devices.length === 0 ? (
              <Text style={[styles.emptyText, { color: palette.ink3 }]}>暂无已连平板</Text>
            ) : null}
            {devices.map((d) => {
              const online = d.online !== false;
              const roleLabel = d.roleName && d.roleName.trim().length > 0 ? d.roleName : '还没选角色';
              const subParts = [roleLabel];
              if (d.isSelf) subParts.push('本机');
              if (d.isAdmin) subParts.push('管理员');
              const subText = online ? subParts.join(' · ') : `${roleLabel} · 离线`;
              const avatarChar = (d.roleName && d.roleName.trim().slice(-1)) || d.label.slice(0, 1) || '板';
              const rowBusy = busyId === d.id;

              return (
                <View
                  key={d.id}
                  style={[
                    styles.row,
                    { borderBottomColor: palette.line },
                    !online ? styles.rowOffline : null,
                  ]}
                >
                  <View
                    style={[
                      styles.avatar,
                      {
                        backgroundColor: d.isAdmin ? palette.glassFillTop : palette.panel,
                        borderColor: d.isAdmin ? palette.brass : palette.line,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.avatarText,
                        { color: d.isAdmin ? palette.brass : palette.ink2 },
                      ]}
                    >
                      {avatarChar}
                    </Text>
                  </View>

                  <View style={styles.rowBody}>
                    <View style={styles.nameRow}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.deviceName,
                          { color: palette.ink, fontWeight: d.isSelf ? '700' : '500' },
                        ]}
                      >
                        {d.label}
                      </Text>
                      {d.isAdmin ? (
                        <View style={[styles.adminTag, { borderColor: palette.brass }]}>
                          <Text style={[styles.adminTagText, { color: palette.brass }]}>管理员</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.deviceSub,
                        { color: !online ? palette.ink3 : d.isAdmin ? palette.brass : palette.ink3 },
                      ]}
                    >
                      {subText}
                    </Text>
                  </View>

                  {!online ? (
                    <Text style={[styles.offlineLabel, { color: palette.ink3 }]}>离线</Text>
                  ) : app.isAdmin && !d.isSelf ? (
                    <Pressable
                      disabled={busyId !== null}
                      onPress={() => void toggleAdmin(d.id, d.isAdmin)}
                      style={[
                        styles.actionBtn,
                        d.isAdmin
                          ? { borderColor: palette.line, borderWidth: 1, backgroundColor: 'transparent' }
                          : { borderColor: palette.brass, borderWidth: 1, backgroundColor: palette.glassFillTop },
                        rowBusy ? { opacity: 0.5 } : null,
                      ]}
                    >
                      <Text
                        style={[
                          styles.actionBtnText,
                          { color: d.isAdmin ? palette.ink2 : palette.brass },
                        ]}
                      >
                        {rowBusy ? '…' : d.isAdmin ? '撤销' : '设为管理员'}
                      </Text>
                    </Pressable>
                  ) : d.isSelf ? (
                    <AppIcon name="check" size={14} color={d.isAdmin ? palette.brass : palette.ink3} />
                  ) : null}
                </View>
              );
            })}
          </ScrollView>

          {feedback ? (
            <Text style={[styles.feedbackText, { color: palette.warn }]}>{feedback}</Text>
          ) : null}
        </GlassSurface>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdropWrap: {
    ...StyleSheet.absoluteFill,
    zIndex: 45,
  },
  anchorWrap: {
    position: 'absolute',
    width: 344,
  },
  anchorLeft: {
    left: 20,
  },
  anchorRight: {
    right: 20,
  },
  card: {
    padding: 14,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  onlineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  headerHint: {
    fontSize: 12,
  },
  list: {
    maxHeight: 290,
  },
  listContent: {
    gap: 2,
  },
  emptyText: {
    fontSize: 13,
    paddingVertical: 14,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowOffline: {
    opacity: 0.48,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 13,
    fontWeight: '600',
  },
  rowBody: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deviceName: {
    fontSize: 14,
    flexShrink: 1,
  },
  adminTag: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  adminTagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  deviceSub: {
    fontSize: 12,
  },
  offlineLabel: {
    fontSize: 12,
  },
  actionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  feedbackText: {
    fontSize: 12,
    paddingTop: 4,
  },
});
