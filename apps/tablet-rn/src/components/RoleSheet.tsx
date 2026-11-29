import { LinearGradient } from 'expo-linear-gradient';
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { AppIcon } from './AppIcon';
import { GlassModal } from './GlassModal';
import { GlassSurface } from './GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { exportRolePdf } from '../data/rolePdfExport';
import { useTheme } from '../theme/ThemeContext';
import { SHAPE } from '../theme/tokens';

/**
 * 我的座位抽屉（对照 a-glass/16.png）：
 * 立绘/角标、剧本名、连在哪台电脑（换电脑）、导出角色本 PDF（全部页）、退出重选（二次确认）。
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
  const [exporting, setExporting] = useState(false);
  const [exportTip, setExportTip] = useState<string | null>(null);
  const [confirmRelease, setConfirmRelease] = useState(false);

  const roleName = app.myRole?.displayName ?? '未选角色';
  const roleIdx = Math.max(
    1,
    app.catalog.roles.findIndex((r) => r.roleId === app.myRoleId) + 1,
  );

  const handleExportPdf = async () => {
    if (exporting) return;
    setExporting(true);
    setExportTip(null);
    const res = await exportRolePdf(app);
    setExporting(false);
    setExportTip(res.message);
  };

  return (
    <>
      <GlassModal visible={visible} onClose={onClose} variant="sheet">
        <View style={styles.heroRow}>
          <LinearGradient
            colors={['#C46A5A', '#4A1A18']}
            style={styles.portrait}
          >
            <Text style={styles.portraitChar}>{roleName.slice(-1)}</Text>
          </LinearGradient>
          <View style={styles.heroInfo}>
            <Text style={[styles.title, { color: palette.ink }]}>{roleName}</Text>
            <Text style={[styles.subtitle, { color: palette.ink3 }]}>
              《{app.catalog.storyTitle}》 · {roleIdx} 号座
            </Text>
          </View>
        </View>

        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <View style={styles.keyCol}>
            <Text style={[styles.keyText, { color: palette.ink }]}>连在</Text>
            <Text style={[styles.keySub, { color: palette.ink3 }]}>
              {app.serverAddress || '本地演示'}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              onClose();
              void app.disconnect();
            }}
          >
            <GlassSurface borderRadius={17} style={styles.smallBtn}>
              <Text style={{ color: palette.ink, fontSize: 13 }}>换电脑</Text>
            </GlassSurface>
          </Pressable>
        </View>

        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <View style={styles.keyCol}>
            <Text style={[styles.keyText, { color: palette.ink }]}>角色本 PDF</Text>
            <Text style={[styles.keySub, { color: palette.ink3 }]}>
              全部 {app.rolePageCount} 页
              {exportTip ? ` · ${exportTip}` : ''}
            </Text>
          </View>
          <Pressable disabled={exporting} onPress={() => void handleExportPdf()}>
            <GlassSurface borderRadius={17} style={styles.smallBtn}>
              <View style={styles.btnInner}>
                <AppIcon name="pdf" size={14} color={palette.ink} />
                <Text style={{ color: palette.ink, fontSize: 13 }}>
                  {exporting ? '正在生成…' : '导出'}
                </Text>
              </View>
            </GlassSurface>
          </Pressable>
        </View>

        <View style={[styles.row, { borderTopColor: palette.line }]}>
          <View style={styles.keyCol}>
            <Text style={[styles.keyText, { color: palette.ink }]}>退出这个角色</Text>
            <Text style={[styles.keySub, { color: palette.ink3 }]}>
              回到选角，别人可以选它
            </Text>
          </View>
          <Pressable onPress={() => setConfirmRelease(true)}>
            <GlassSurface
              borderRadius={17}
              style={[styles.smallBtn, { borderColor: 'rgba(201, 80, 63, 0.45)' }]}
            >
              <Text style={{ color: palette.warn, fontSize: 13 }}>退出重选</Text>
            </GlassSurface>
          </Pressable>
        </View>
      </GlassModal>

      <GlassModal
        visible={confirmRelease}
        variant="dialog"
        onClose={() => setConfirmRelease(false)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>退出这个角色？</Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>
          别人就能选它了，当前读到哪页的记录会清掉。
        </Text>
        <View style={styles.dlgBtns}>
          <Pressable
            onPress={() => setConfirmRelease(false)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setConfirmRelease(false);
              onClose();
              app.release();
            }}
            style={[styles.dlgBtn, { backgroundColor: palette.warn }]}
          >
            <Text style={{ color: '#FFF', fontSize: 15, fontWeight: '600' }}>退出</Text>
          </Pressable>
        </View>
      </GlassModal>
    </>
  );
}

const styles = StyleSheet.create({
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    marginBottom: 14,
  },
  portrait: {
    width: 68,
    height: 102,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  portraitChar: {
    color: '#F6EBDD',
    fontSize: 28,
    fontWeight: '600',
  },
  heroInfo: {
    flex: 1,
  },
  title: {
    fontSize: 26,
    fontWeight: '400',
    letterSpacing: 2,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderTopWidth: 1,
  },
  keyCol: {
    flex: 1,
  },
  keyText: {
    fontSize: 15,
  },
  keySub: {
    fontSize: 12,
    marginTop: 2,
  },
  smallBtn: {
    height: 34,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  btnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dlgTitle: {
    fontSize: 21,
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 8,
  },
  dlgBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 22,
  },
  dlgBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  dlgBtn: {
    flex: 1,
    height: 44,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
