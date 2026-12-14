import { ActionPressable } from './ActionPressable';
import { SPACE } from '../theme/design';
import { Image } from 'expo-image';
import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon } from './AppIcon';
import { GlassModal } from './GlassModal';
import { GlassSurface } from './GlassSurface';
import { SegmentedControl } from './SegmentedControl';
import { shareFriction } from '../data/friction';
import { useAppState } from '../data/AppStateContext';
import type { GlassStylePref, ThemeModePref } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { playSfx } from '../utils/sfx';

/**
 * 阅读设置抽屉（对照 t3s6：底部升起实时预览原稿阅读/界面/纸张/翻页，额外设备与离线管理可展开查看）。
 */
export function ReadingSheet({
  visible,
  onClose,
  wallpaperUri,
  wallpaperBusy,
  wallpaperError,
  onChooseWallpaper,
  onResetWallpaper,
}: {
  visible: boolean;
  onClose: () => void;
  wallpaperUri: string | null;
  wallpaperBusy: boolean;
  wallpaperError: string | null;
  onChooseWallpaper: () => void;
  onResetWallpaper: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const insets = useSafeAreaInsets();
  const [moreOpen, setMoreOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const share = async (format: 'md' | 'json') => {
    if (exporting) return;
    setExporting(true);
    try { await shareFriction(format); }
    catch { Alert.alert('暂时无法分享', '请检查系统分享功能后重试'); }
    finally { setExporting(false); }
  };

  const totalOffline = app.readerCache.total;
  const readyOffline = app.readerCache.ready;
  const showAll = moreOpen;

  return (
    <GlassModal
      visible={visible}
      onClose={onClose}
      variant="sheet"
      sheetMaxWidth={920}
      transparentDim
      sheetInnerStyle={{ paddingHorizontal: 28, paddingTop: 16, paddingBottom: 18 + insets.bottom }}
      handleStyle={{ width: 44, height: 4, marginBottom: SPACE[2] }}
    >
      <View style={styles.shead}>
        <Text style={[styles.title, { color: palette.ink, fontFamily: FONT.disp }]}>阅读设置</Text>
        <ActionPressable
          accessibilityRole="button"
          accessibilityLabel="关闭阅读设置"
          hitSlop={8}
          testID="rset-close-btn"
          onPress={() => {
            playSfx('tap');
            onClose();
          }}
          style={[styles.sclose, { backgroundColor: palette.inkFaint }]}
        >
          <AppIcon name="x" size={16} color={palette.ink2} />
        </ActionPressable>
      </View>

      <ScrollView style={styles.scrollBody} contentContainerStyle={styles.srows} showsVerticalScrollIndicator={false}>
        <View style={[styles.srow, styles.firstRow]}>
          <Text style={[styles.keyText, { color: palette.ink }]}>原稿阅读</Text>
          <SegmentedControl<'orig' | 'fit' | 'spread'>
            size="sheet"
            testIdPrefix="rset-layout"
            options={[
              { value: 'orig', label: '原样' },
              { value: 'fit', label: '适宽' },
              { value: 'spread', label: '双页' },
            ]}
            value={app.readingLayout}
            onChange={(v) => {
              playSfx('tap');
              app.setReadingLayout(v);
            }}
          />
        </View>

        <View style={[styles.srow, { borderTopColor: palette.inkFaint }]}>
          <Text style={[styles.keyText, { color: palette.ink }]}>界面</Text>
          <SegmentedControl<ThemeModePref>
            size="sheet"
            testIdPrefix="rset-theme"
            options={[
              { value: 'dark', label: '夜场' },
              { value: 'light', label: '日场' },
              { value: 'system', label: '跟随系统' },
            ]}
            value={app.themePref}
            onChange={(v) => {
              playSfx('tap');
              app.setThemePref(v);
            }}
          />
        </View>

        <View style={[styles.srow, { borderTopColor: palette.inkFaint }]}>
          <Text style={[styles.keyText, { color: palette.ink }]}>纸张</Text>
          <SegmentedControl<'orig' | 'eye' | 'dark'>
            size="sheet"
            testIdPrefix="rset-paper"
            options={[
              { value: 'orig', label: '原色' },
              { value: 'eye', label: '护眼' },
              { value: 'dark', label: '夜读' },
            ]}
            value={app.paperTone}
            onChange={(v) => {
              playSfx('tap');
              app.setPaperTone(v);
            }}
          />
        </View>

        <View style={[styles.srow, { borderTopColor: palette.inkFaint }]}>
          <Text style={[styles.keyText, { color: palette.ink }]}>翻页</Text>
          <SegmentedControl<'slide' | 'tap'>
            size="sheet"
            testIdPrefix="rset-flip"
            options={[
              { value: 'slide', label: '滑动' },
              { value: 'tap', label: '点击' },
            ]}
            value={app.flipMode}
            onChange={(v) => {
              playSfx('tap');
              app.setFlipMode(v);
            }}
          />
        </View>

        {!app.showDemoMode ? (
          <ActionPressable
            accessibilityRole="button"
            accessibilityLabel={moreOpen ? '收起平板设备与离线管理' : '展开平板设备与离线管理'}
            accessibilityState={{ expanded: moreOpen }}
            hitSlop={{ top: 10, bottom: 10 }}
            onPress={() => setMoreOpen((v) => !v)}
            style={[styles.moreToggle, { borderTopColor: palette.inkFaint }]}
          >
            <Text style={[styles.moreToggleText, { color: palette.ink2 }]}>
              {moreOpen ? '收起平板设备与离线管理' : '展开平板设备与离线管理'}
            </Text>
          </ActionPressable>
        ) : null}

        {showAll && moreOpen ? (
          <>
            <View style={[styles.row, { borderTopColor: palette.glassBorder }]}>
              <View style={styles.keyCol}>
                <Text style={[styles.keyText, { color: palette.ink }]}>玻璃</Text>
                <Text style={[styles.keySub, { color: palette.ink3 }]}>导航、抽屉、按钮的质感</Text>
              </View>
              <SegmentedControl<GlassStylePref>
                options={[
                  { value: 'clear', label: '清透' },
                  { value: 'regular', label: '常规' },
                  { value: 'solid', label: '实色' },
                ]}
                value={app.glassStyle}
                onChange={(v) => app.setGlassStyle(v)}
              />
            </View>

            <View style={[styles.wallpaperRow, { borderTopColor: palette.glassBorder }]}>
              <View style={styles.keyCol}>
                <Text style={[styles.keyText, { color: palette.ink }]}>背景壁纸</Text>
                <Text style={[styles.keySub, { color: palette.ink3 }]}>只保存在这台 iPad</Text>
              </View>
              <View style={styles.wallpaperControls}>
                {wallpaperUri ? (
                  <Image
                    source={{ uri: wallpaperUri }}
                    contentFit="cover"
                    transition={0}
                    cachePolicy="memory-disk"
                    recyclingKey={`sheet-wallpaper-${wallpaperUri}`}
                    style={styles.wallpaperPreview}
                  />
                ) : (
                  <View style={[styles.wallpaperPreview, { backgroundColor: palette.deep, alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ color: palette.ink3, fontSize: 12 }}>默认</Text>
                  </View>
                )}
                <View style={styles.wallpaperButtons}>
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel={wallpaperBusy ? '正在处理壁纸' : '选照片'}
                    accessibilityState={{ disabled: wallpaperBusy, busy: wallpaperBusy }}
                    hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                    onPress={onChooseWallpaper}
                    disabled={wallpaperBusy}
                  >
                    <GlassSurface borderRadius={18} style={styles.smallBtn}>
                      <Text style={{ color: palette.ink, fontSize: 13 }}>{wallpaperBusy ? '处理中…' : '选照片'}</Text>
                    </GlassSurface>
                  </ActionPressable>
                  {wallpaperUri ? (
                    <ActionPressable
                      accessibilityRole="button"
                      accessibilityLabel="恢复默认壁纸"
                      accessibilityState={{ disabled: wallpaperBusy, busy: wallpaperBusy }}
                      hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                      onPress={onResetWallpaper}
                      disabled={wallpaperBusy}
                    >
                      <GlassSurface borderRadius={18} style={styles.smallBtn}>
                        <Text style={{ color: palette.ink2, fontSize: 13 }}>恢复默认</Text>
                      </GlassSurface>
                    </ActionPressable>
                  ) : null}
                </View>
                {wallpaperError ? (
                  <Text style={[styles.keySub, { color: palette.warn, maxWidth: 260 }]}>{wallpaperError}</Text>
                ) : null}
              </View>
            </View>

            <View style={[styles.row, { borderTopColor: palette.glassBorder }]}>
              <View style={styles.keyCol}>
                <Text style={[styles.keyText, { color: palette.ink }]}>离线阅读</Text>
                <Text style={[styles.keySub, { color: palette.ink3 }]}>
                  {totalOffline > 0
                    ? `已存 ${readyOffline} / ${totalOffline} 项 · 断网也能翻`
                    : '已存 0 / 0 项 · 连电脑后自动同步授权页'}
                </Text>
                {app.readerCache.lastError ? (
                  <Text style={[styles.keySub, { color: palette.warn }]}>
                    {app.readerCache.lastError}
                  </Text>
                ) : null}
              </View>

              <View style={styles.offlineBtns}>
                {app.readerCacheBusy ? (
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel="取消下载"
                    hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                    onPress={() => app.cancelReaderCache()}
                  >
                    <GlassSurface borderRadius={18} style={styles.smallBtn}>
                      <Text style={{ color: palette.ink, fontSize: 13 }}>取消下载</Text>
                    </GlassSurface>
                  </ActionPressable>
                ) : (
                  <ActionPressable
                    accessibilityRole="button"
                    accessibilityLabel={app.readerCache.complete ? '检查已存' : '重新下载'}
                    accessibilityState={{ disabled: !app.readerCacheCanPrepare }}
                    hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                    disabled={!app.readerCacheCanPrepare}
                    onPress={() => void app.restartReaderDownload()}
                    style={{ opacity: app.readerCacheCanPrepare ? 1 : 0.45 }}
                  >
                    <GlassSurface borderRadius={18} style={styles.smallBtn}>
                      <Text style={{ color: palette.ink, fontSize: 13 }}>
                        {app.readerCache.complete ? '检查已存' : '重新下载'}
                      </Text>
                    </GlassSurface>
                  </ActionPressable>
                )}
                <ActionPressable
                  accessibilityRole="button"
                  accessibilityLabel="清除已下载的剧本"
                  accessibilityState={{ disabled: app.readerCacheBusy }}
                  hitSlop={{ top: 7, bottom: 7, left: 4, right: 4 }}
                  disabled={app.readerCacheBusy}
                  onPress={() => Alert.alert('清除已下载的剧本', '清除后需重新下载才能离线阅读。', [{ text: '取消', style: 'cancel' }, { text: '清除', style: 'destructive', onPress: () => void app.clearReaderCache() }])}
                  style={{ opacity: app.readerCacheBusy ? 0.45 : 1 }}
                >
                  <GlassSurface borderRadius={18} style={styles.smallBtn}>
                    <Text style={{ color: palette.ink2, fontSize: 13 }}>清除已下载的剧本</Text>
                  </GlassSurface>
                </ActionPressable>
              </View>
            </View>
            <View style={[styles.row, { borderTopColor: palette.line, flexWrap: 'wrap' }]}>
              <View style={styles.keyCol}>
                <Text style={[styles.keyText, { color: palette.ink }]}>本局体验记录</Text>
                <Text style={[styles.keySub, { color: palette.ink3 }]}>只记操作与性能，不含对话或笔迹</Text>
              </View>
              <View style={styles.offlineBtns}>
                {(['md', 'json'] as const).map(format => {
                  const title = format === 'md' ? '导出榜单' : '导出数据';
                  return <ActionPressable key={format} accessibilityRole="button" accessibilityLabel={title}
                    accessibilityState={{ disabled: exporting }} disabled={exporting}
                    onPress={() => void share(format)} testID={'experience-' + format}
                    style={{ minHeight: 48, minWidth: 68, justifyContent: 'center', alignItems: 'center' }}>
                    <Text style={{ color: palette.ink, fontSize: 14 }}>{title}</Text>
                  </ActionPressable>;
                })}
              </View>
            </View>
          </>
        ) : null}
      </ScrollView>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  shead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACE[2],
  },
  title: {
    fontSize: 20,
    fontWeight: '400',
    letterSpacing: 2.8,
  },
  sclose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollBody: {
    maxHeight: 420,
  },
  srows: {
    gap: SPACE[2],
  },
  srow: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
  },
  firstRow: {
    borderTopWidth: 0,
  },
  moreToggle: {
    borderTopWidth: 1,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  moreToggleText: {
    fontSize: 12,
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: SPACE[4],
    borderTopWidth: 1,
  },
  keyCol: {
    flex: 1,
  },
  keyText: {
    fontSize: 14,
  },
  keySub: {
    fontSize: 12,
    marginTop: 2,
  },
  wallpaperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: SPACE[4],
    borderTopWidth: 1,
  },
  wallpaperControls: {
    alignItems: 'flex-end',
    gap: 8,
  },
  wallpaperPreview: {
    width: 120,
    height: 68,
    borderRadius: 10,
  },
  wallpaperButtons: {
    flexDirection: 'row',
    gap: 8,
  },
  offlineBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  smallBtn: {
    height: 36,
    paddingHorizontal: SPACE[4],
    justifyContent: 'center',
    alignItems: 'center',
  },
});
