import { Image } from 'expo-image';
import React from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { GlassModal } from './GlassModal';
import { GlassSurface } from './GlassSurface';
import { SegmentedControl } from './SegmentedControl';
import { useAppState } from '../data/AppStateContext';
import type { GlassStylePref, NightMode, TalkMode, ThemeModePref } from '../data/models';
import { useTheme } from '../theme/ThemeContext';

/**
 * 阅读设置抽屉（对照 a-glass/07.png）：
 * 原稿夜读、界面深浅、玻璃质感、背景壁纸与离线阅读管理。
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

  const totalOffline = app.readerCache.total;
  const readyOffline = app.readerCache.ready;

  return (
    <GlassModal visible={visible} onClose={onClose} variant="sheet">
      <Text style={[styles.title, { color: palette.ink }]}>阅读设置</Text>
      <Text style={[styles.lead, { color: palette.ink3 }]}>只影响这台平板</Text>

      <View style={[styles.row, { borderTopColor: palette.line }]}>
        <View style={styles.keyCol}>
          <Text style={[styles.keyText, { color: palette.ink }]}>原稿夜读</Text>
          <Text style={[styles.keySub, { color: palette.ink3 }]}>白纸太亮时用</Text>
        </View>
        <SegmentedControl<NightMode>
          options={[
            { value: 'off', label: '原样' },
            { value: 'dim', label: '压暗' },
            { value: 'invert', label: '反白' },
          ]}
          value={app.night}
          onChange={(v) => app.setNightMode(v)}
        />
      </View>

      <View style={[styles.row, { borderTopColor: palette.line }]}>
        <View style={styles.keyCol}>
          <Text style={[styles.keyText, { color: palette.ink }]}>界面</Text>
        </View>
        <SegmentedControl<ThemeModePref>
          options={[
            { value: 'dark', label: '深色' },
            { value: 'light', label: '浅色' },
            { value: 'system', label: '跟随系统' },
          ]}
          value={app.themePref}
          onChange={(v) => app.setThemePref(v)}
        />
      </View>

      <View style={[styles.row, { borderTopColor: palette.line }]}>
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

      <View style={[styles.row, { borderTopColor: palette.line }]}>
        <View style={styles.keyCol}>
          <Text style={[styles.keyText, { color: palette.ink }]}>说话方式</Text>
        </View>
        <SegmentedControl<TalkMode>
          options={[
            { value: 'hold', label: '按住说话' },
            { value: 'tap', label: '点按开关' },
          ]}
          value={app.talkMode}
          onChange={(v) => app.setTalkMode(v)}
        />
      </View>

      <View style={[styles.wallpaperRow, { borderTopColor: palette.line }]}>
        <View style={styles.keyCol}>
          <Text style={[styles.keyText, { color: palette.ink }]}>背景壁纸</Text>
          <Text style={[styles.keySub, { color: palette.ink3 }]}>只保存在这台 iPad</Text>
        </View>
        <View style={styles.wallpaperControls}>
          {wallpaperUri ? (
            <Image source={{ uri: wallpaperUri }} contentFit="cover" style={styles.wallpaperPreview} />
          ) : (
            <View style={[styles.wallpaperPreview, { backgroundColor: palette.deep, alignItems: 'center', justifyContent: 'center' }]}>
              <Text style={{ color: palette.ink3, fontSize: 12 }}>默认</Text>
            </View>
          )}
          <View style={styles.wallpaperButtons}>
            <Pressable onPress={onChooseWallpaper} disabled={wallpaperBusy}>
              <GlassSurface borderRadius={17} style={styles.smallBtn}>
                <Text style={{ color: palette.ink, fontSize: 13 }}>{wallpaperBusy ? '处理中…' : '选照片'}</Text>
              </GlassSurface>
            </Pressable>
            {wallpaperUri ? (
              <Pressable onPress={onResetWallpaper} disabled={wallpaperBusy}>
                <GlassSurface borderRadius={17} style={styles.smallBtn}>
                  <Text style={{ color: palette.ink2, fontSize: 13 }}>恢复默认</Text>
                </GlassSurface>
              </Pressable>
            ) : null}
          </View>
          {wallpaperError ? (
            <Text style={[styles.keySub, { color: palette.warn, maxWidth: 260 }]}>{wallpaperError}</Text>
          ) : null}
        </View>
      </View>

      <View style={[styles.row, { borderTopColor: palette.line }]}>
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
            <Pressable onPress={() => app.cancelReaderCache()}>
              <GlassSurface borderRadius={17} style={styles.smallBtn}>
                <Text style={{ color: palette.ink, fontSize: 13 }}>取消下载</Text>
              </GlassSurface>
            </Pressable>
          ) : (
            <Pressable
              disabled={!app.readerCacheCanPrepare}
              onPress={() => void app.restartReaderDownload()}
              style={{ opacity: app.readerCacheCanPrepare ? 1 : 0.45 }}
            >
              <GlassSurface borderRadius={17} style={styles.smallBtn}>
                <Text style={{ color: palette.ink, fontSize: 13 }}>
                  {app.readerCache.complete ? '检查已存' : '重新下载'}
                </Text>
              </GlassSurface>
            </Pressable>
          )}
          <Pressable
            disabled={app.readerCacheBusy}
            onPress={() => Alert.alert('清除已下载的剧本', '清除后需重新下载才能离线阅读。', [{ text: '取消', style: 'cancel' }, { text: '清除', style: 'destructive', onPress: () => void app.clearReaderCache() }])}
            style={{ opacity: app.readerCacheBusy ? 0.45 : 1 }}
          >
            <GlassSurface borderRadius={17} style={styles.smallBtn}>
              <Text style={{ color: palette.ink2, fontSize: 13 }}>清除已下载的剧本</Text>
            </GlassSurface>
          </Pressable>
        </View>
      </View>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 24,
    fontWeight: '400',
    letterSpacing: 2,
    marginBottom: 4,
  },
  lead: {
    fontSize: 13,
    marginBottom: 16,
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
  wallpaperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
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
    height: 34,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
