import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useAppState } from '../data/AppStateContext';
import { exportRolePdf } from '../data/rolePdfExport';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { AppIcon } from './AppIcon';
import { GlassModal } from './GlassModal';
import { HoldButton } from './HoldButton';
import { COLORS, alpha as designAlpha } from '../theme/design';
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

const RING_CIRC = 2 * Math.PI * 11;

/**
 * 角色本管理浮层（t4s4）：
 * - 底部浮起（bottom: 44, maxWidth: 720, radius: 28），背景虚化
 * - 左上 64x84 座位徽章（壹..陆）
 * - PDF 导出内联 SVG 细线圆环进度（导出 -> 导出中 -> • 已导出）
 * - 「按住退出」warn 色长按确认（1100ms），松手回退、按满直退选角页并带提示条
 */
export function RoleSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const { width: winW } = useWindowDimensions();
  const isPortrait = winW < 900;

  const [expStatus, setExpStatus] = useState<'idle' | 'running' | 'done'>('idle');
  const [expProg, setExpProg] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!visible) {
      setExpStatus('idle');
      setExpProg(0);
      if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    }
  }, [visible]);

  useEffect(
    () => () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafRef.current);
      }
    },
    [],
  );

  const effectiveExpStatus = expStatus;
  const effectiveExpProg = expProg;

  const roleName = app.myRole?.displayName ?? '未选角色';
  const rawIdx = app.catalog.roles.findIndex((r) => r.roleId === app.myRoleId);
  const roleIdx = Math.max(1, rawIdx + 1);
  const seatChar = ORDINALS[roleIdx - 1] ?? String(roleIdx);
  const seatColors = SEAT_PALETTES[(roleIdx - 1) % SEAT_PALETTES.length] ?? [COLORS.night.accent, APP_COLORS.tint3B1219];

  const handleExportPdf = async () => {
    if (effectiveExpStatus === 'running') return;
    playSfx('tap');
    setExpStatus('running');
    setExpProg(0.08);

    const start = Date.now();
    const duration = 1250;
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / duration);
      setExpProg(t);
      if (t < 1) {
        if (typeof requestAnimationFrame === 'function') {
          rafRef.current = requestAnimationFrame(step);
        }
      } else {
        setExpStatus('done');
        playSfx('done');
      }
    };

    if (Platform.OS === 'web') {
      if (typeof requestAnimationFrame === 'function') {
        rafRef.current = requestAnimationFrame(step);
      } else {
        setExpProg(1);
        setExpStatus('done');
      }
      return;
    }

    if (typeof requestAnimationFrame === 'function') {
      const nativeStep = () => {
        setExpProg((p) => (p < 0.85 ? p + 0.04 : p));
        if (typeof requestAnimationFrame === 'function') {
          rafRef.current = requestAnimationFrame(nativeStep);
        }
      };
      rafRef.current = requestAnimationFrame(nativeStep);
    }

    const res = await exportRolePdf(app);
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (res.ok) {
      setExpProg(1);
      setExpStatus('done');
      playSfx('done');
    } else {
      setExpStatus('idle');
      setExpProg(0);
    }
  };

  const handleReleaseRole = () => {
    const releasedId = app.myRoleId;
    app.setReleasedNotice(`已退回选角界面 · ${roleIdx} 号座现可重新认领`, releasedId);
    onClose();
    app.release();
  };

  const dashOffset = RING_CIRC * (1 - Math.max(0, Math.min(1, effectiveExpProg)));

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

      <View style={[styles.srow, { borderTopColor: palette.line }]}>
        <View style={styles.slab}>
          <Text style={[styles.sTitle, { color: palette.ink, fontFamily: FONT.sans }]}>连在</Text>
          <Text style={[styles.sSub, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
            {app.serverAddress || '192.168.1.20:5188'}
          </Text>
        </View>
        <Pressable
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
        </Pressable>
      </View>

      <View style={[styles.srow, { borderTopColor: palette.line }]}>
        <View style={styles.slab}>
          <Text style={[styles.sTitle, { color: palette.ink, fontFamily: FONT.sans }]}>角色本 PDF</Text>
          <Text style={[styles.sSub, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
            全部 {app.rolePageCount} 页
          </Text>
        </View>
        <View style={styles.expWrap}>
          {effectiveExpStatus === 'running' ? (
            <View style={styles.expRing}>
              <Svg width={28} height={28} viewBox="0 0 28 28">
                <Circle
                  cx={14}
                  cy={14}
                  r={11}
                  stroke={palette.line}
                  strokeWidth={2}
                  fill="none"
                />
                <Circle
                  cx={14}
                  cy={14}
                  r={11}
                  stroke={palette.brass}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeDasharray={RING_CIRC}
                  strokeDashoffset={dashOffset}
                  fill="none"
                  transform="rotate(-90 14 14)"
                />
              </Svg>
            </View>
          ) : null}
          <Pressable
            testID="role-export-pdf"
            accessibilityRole="button"
            accessibilityLabel={
              effectiveExpStatus === 'running'
                ? '正在导出角色本 PDF'
                : effectiveExpStatus === 'done'
                  ? '已导出角色本 PDF'
                  : '导出角色本 PDF'
            }
            accessibilityState={{ disabled: effectiveExpStatus === 'running' }}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            disabled={effectiveExpStatus === 'running'}
            onPress={() => void handleExportPdf()}
            style={[
              styles.ghostBtn,
              effectiveExpStatus === 'done'
                ? {
                    borderColor: palette.brass,
                    backgroundColor: palette.isDark
                      ? designAlpha(COLORS.night.brass, 0.12)
                      : designAlpha(COLORS.night.accent, 0.08),
                  }
                : { borderColor: palette.line },
            ]}
          >
            {effectiveExpStatus === 'done' ? (
              <View style={[styles.doneDot, { backgroundColor: palette.brass }]} />
            ) : null}
            <AppIcon
              name="pdf"
              size={14}
              color={effectiveExpStatus === 'done' ? palette.brass : palette.ink2}
            />
            <Text
              style={[
                styles.ghostText,
                {
                  color: effectiveExpStatus === 'done' ? palette.brass : palette.ink2,
                  fontFamily: FONT.sans,
                },
              ]}
            >
              {effectiveExpStatus === 'running'
                ? '导出中'
                : effectiveExpStatus === 'done'
                  ? '已导出'
                  : '导出'}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={[styles.srow, { borderTopColor: palette.line }]}>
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
    paddingBottom: 18,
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
    fontSize: 10.5,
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
    paddingVertical: 15,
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
    gap: 10,
  },
  expRing: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostBtn: {
    height: 36,
    paddingHorizontal: 15,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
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
