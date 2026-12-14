import React from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { GlassSurface } from './GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/fonts';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

export interface DevicesPopoverProps {
  visible: boolean;
  onClose: () => void;
  /** left：游戏顶栏「管理员」按钮下方（t7s3）；right：选本大厅右上角「N 台平板」下方（t1s4） */
  anchor?: 'left' | 'right';
  topOffset?: number;
}

/**
 */
export function DevicesPopover({
  visible,
  onClose,
  anchor = 'right',
  topOffset = 86,
}: DevicesPopoverProps) {
  const app = useAppState();
  const palette = useTheme();
  const isWeb = Platform?.OS === 'web';
  if (!visible) return null;

  const devices = app.catalog.devices ?? [];
  const onlineCount = devices.filter((d) => d.online !== false).length;

  const isInGame = anchor === 'left';
  const popWidth = isInGame ? 470 : 368;
  const lineBorder = palette.line ?? designAlpha(COLORS.night.ink, 0.14);
  const subtleBg = palette.inkFaint ?? designAlpha(APP_COLORS.white, 0.05);
  const isDark = palette.isDark !== false;

  return (
    <View style={[StyleSheet.absoluteFill, styles.backdropWrap]} pointerEvents="box-none">
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="关闭平板列表"
      />
      <View
        style={[
          styles.anchorWrap,
          { top: topOffset, width: popWidth },
          anchor === 'left' ? styles.anchorLeft : styles.anchorRight,
        ]}
        pointerEvents="box-none"
      >
        <GlassSurface
          borderRadius={isInGame ? 24 : 22}
          surfaceRole="modal"
          style={[
            styles.card,
            isInGame ? { gap: 0, paddingTop: 20, paddingHorizontal: 20, paddingBottom: SPACE[4] } : { padding: SPACE[4] },
            {
              borderColor: lineBorder,
            },
          ]}
        >
          <View
            style={[
              styles.dhead,
              isInGame
                ? {
                    borderBottomWidth: 0,
                    paddingBottom: 0,
                    marginBottom: SPACE[4],
                    paddingHorizontal: 4,
                  }
                : {
                    borderBottomColor: palette.inkFaint ?? lineBorder,
                    borderBottomWidth: 1,
                    paddingBottom: 12,
                  },
            ]}
          >
            <View
              style={[
                styles.onlineDot,
                { backgroundColor: palette.brass },
                isWeb && isInGame
                  ? ({ boxShadow: `0 0 8px ${palette.brass}` } as unknown as Record<string, unknown>)
                  : null,
              ]}
            />
            <Text style={[isInGame ? styles.headerTitleGame : styles.headerTitle, { color: palette.ink, fontFamily: FONT?.sans }]}>
              已连 · {onlineCount} 台平板
            </Text>
            <Text style={[styles.headerHint, { color: palette.ink3, fontFamily: FONT?.sans }]}>
              管理员由电脑指定
            </Text>
          </View>

          <ScrollView
            style={styles.list}
            contentContainerStyle={[styles.listContent, isInGame ? { gap: SPACE[2], paddingTop: 0 } : null]}
          >
            {devices.length === 0 ? (
              <Text style={[styles.emptyText, { color: palette.ink3, fontFamily: FONT?.sans }]}>
                暂无已连平板
              </Text>
            ) : null}

            {devices.map((d, idx) => {
              const online = d.online !== false;
              const seatBadge =
                isInGame && d.roleName
                  ? d.roleName.trim().slice(-1)
                  : String(idx + 1);
              const subText = !online
                ? isInGame && d.roleName
                  ? `${d.roleName} · 离线`
                  : '离线'
                : isInGame && d.roleName
                  ? d.isSelf
                    ? `${d.roleName} · 本机`
                    : d.roleName
                  : d.isSelf
                    ? '本机'
                    : d.roleName || '已连线';


              return (
                <View
                  key={d.id}
                  testID={`device-row-${d.id}`}
                  style={[
                    styles.devrow,
                    isInGame
                      ? {
                          borderRadius: 16,
                          paddingVertical: 12,
                          paddingHorizontal: SPACE[4],
                          borderBottomWidth: isWeb ? 0 : 1,
                          borderWidth: isWeb ? 0 : d.isAdmin ? 1.5 : 1,
                          borderColor: d.isAdmin
                            ? designAlpha(palette.brass, 0.70)
                            : designAlpha(palette.ink, 0.10),
                          backgroundColor: d.isAdmin
                            ? designAlpha(palette.brass, 0.10)
                            : designAlpha(palette.ink, 0.05),
                          ...(isWeb
                            ? ({
                                boxShadow: `inset 0 0 0 ${d.isAdmin ? 1.5 : 1}px ${
                                  d.isAdmin
                                    ? designAlpha(palette.brass, 0.70)
                                    : designAlpha(palette.ink, 0.10)
                                }`,
                              } as unknown as Record<string, unknown>)
                            : null),
                        }
                      : [
                          idx === devices.length - 1 ? styles.devrowLast : null,
                          { borderBottomColor: palette.inkFaint ?? lineBorder },
                        ],
                    !online ? { opacity: 0.48 } : null,
                  ]}
                >
                  <View
                    style={[
                      isInGame ? styles.seatnumGame : styles.seatnum,
                      {
                        backgroundColor:
                          isInGame && d.isAdmin
                            ? designAlpha(palette.brass, 0.24)
                            : isInGame
                              ? designAlpha(palette.ink, 0.10)
                              : isDark
                                ? designAlpha(COLORS.night.ink, 0.09)
                                : designAlpha(APP_COLORS.dayText, 0.08),
                      },
                    ]}
                  >
                    <Text
                      style={[
                        isInGame ? styles.seatnumGameText : styles.seatnumText,
                        {
                          color: isInGame && d.isAdmin ? palette.brass : palette.ink2,
                          fontFamily: FONT?.serif,
                        },
                      ]}
                    >
                      {seatBadge}
                    </Text>
                  </View>

                  <View style={styles.dmeta}>
                    <View style={styles.nameLine}>
                      <Text
                        style={[
                          isInGame ? styles.deviceNameGame : styles.deviceName,
                          { color: palette.ink, fontFamily: FONT?.sans },
                        ]}
                        numberOfLines={1}
                      >
                        {d.label}
                      </Text>
                      {d.isAdmin ? (
                        isInGame ? (
                          <View
                            style={[
                              styles.admTagPill,
                              {
                                borderColor: designAlpha(palette.brass, 0.55),
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.admInlineText,
                                { color: palette.brass, fontFamily: FONT?.sans },
                              ]}
                            >
                              管理员
                            </Text>
                          </View>
                        ) : (
                          <View style={styles.admInline}>
                            <View style={[styles.admMiniDot, { backgroundColor: palette.brass }]} />
                            <Text
                              style={[
                                styles.admInlineText,
                                { color: palette.brass, fontFamily: FONT?.sans },
                              ]}
                            >
                              管理员
                            </Text>
                          </View>
                        )
                      ) : null}
                    </View>
                    <Text
                      style={[
                        isInGame ? styles.deviceSubGame : styles.deviceSub,
                        { color: palette.ink3, fontFamily: FONT?.sans },
                      ]}
                      numberOfLines={1}
                    >
                      {subText}
                    </Text>
                  </View>

                  {d.isSelf ? (
                    <View
                      style={[
                        styles.selfDot,
                        { backgroundColor: palette.brass },
                        isWeb
                          ? ({
                              boxShadow: `0 0 10px ${palette.brass}`,
                            } as unknown as Record<string, unknown>)
                          : {},
                      ]}
                    />
                  ) : null}

                  {!online && isInGame ? (
                    <Text style={{ fontSize: 12, color: palette.ink3, fontFamily: FONT?.sans }}>
                      离线
                    </Text>
                  ) : null}

                </View>
              );
            })}
          </ScrollView>

        </GlassSurface>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdropWrap: {
    zIndex: 85,
  },
  anchorWrap: {
    position: 'absolute',
  },
  anchorLeft: {
    left: 36,
  },
  anchorRight: {
    right: 36,
  },
  card: {
    gap: 2,
  },
  dhead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  onlineDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  headerTitle: {
    fontSize: 13,
    flex: 1,
  },
  headerTitleGame: {
    fontSize: 14,
    // 设计稿 `#t7s3 .phead .ttl` 行高 22.4（14×1.6），建头高度直接决定弹层总高。
    lineHeight: 22.4,
    fontWeight: '500',
    flex: 1,
  },
  headerHint: {
    fontSize: 12,
    lineHeight: 19.2,
  },
  list: {
    maxHeight: 360,
  },
  listContent: {
    paddingTop: 2,
  },
  emptyText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 20,
  },
  devrow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: SPACE[3],
    borderBottomWidth: 1,
  },
  devrowLast: {
    borderBottomWidth: 0,
    paddingBottom: 2,
  },
  seatnum: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatnumText: {
    fontSize: 13,
    fontWeight: '400',
  },
  seatnumGame: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seatnumGameText: {
    fontSize: 14,
    fontWeight: '400',
  },
  dmeta: {
    flex: 1,
    minWidth: 0,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  deviceName: {
    fontSize: 13,
    fontWeight: '500',
  },
  deviceNameGame: {
    fontSize: 14,
    // 设计稿 `.dev .nm` 行高 22.4（14×1.6）
    lineHeight: 22.4,
    fontWeight: '400',
  },
  admTagPill: {
    paddingHorizontal: 8,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: 1,
  },
  admInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  admMiniDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  admInlineText: {
    fontSize: 11,
  },
  deviceSub: {
    fontSize: 11,
    marginTop: 2,
  },
  deviceSubGame: {
    fontSize: 12,
    // 设计稿 `.dev .sub` 行高 19.2（12×1.6）
    lineHeight: 19.2,
    marginTop: 2,
  },
  selfDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: SPACE[2],
  },
});
