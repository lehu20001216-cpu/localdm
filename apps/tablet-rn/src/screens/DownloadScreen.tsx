import React, { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { AppIcon } from '../components/AppIcon';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { pageImageSource, roleIntroImageSource } from '../data/pageImages';
import {
  estimateReaderCacheSeconds,
  formatCoarseEta,
  readerCacheProgress,
} from '../data/readerCacheProgress';
import { useTheme } from '../theme/ThemeContext';

function formatMb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

export function DownloadScreen() {
  const app = useAppState();
  const palette = useTheme();
  const { width, height } = useWindowDimensions();
  const scale = Math.min(1, Math.min(width / 1180, height / 820));
  const coverW = Math.round(396 * scale);
  const coverH = Math.round(600 * scale);
  const gapW = Math.round(84 * scale);
  const panelW = Math.round(470 * scale);

  const cache = app.readerCache;
  const categories = readerCacheProgress(cache.authorizedPaths, cache.readyPaths);
  const totalBytes = app.downloadTotalBytes;
  const downloadedBytes = cache.usedBytes;
  const rawFraction =
    totalBytes > 0
      ? Math.min(1, downloadedBytes / totalBytes)
      : cache.total > 0
        ? cache.ready / cache.total
        : 0;

  // 单调递增，避免下载过程中数字来回跳
  const highWaterRef = useRef(0);
  if (downloadedBytes === 0 && cache.ready === 0) {
    highWaterRef.current = 0;
  }
  const targetPct = Math.max(highWaterRef.current, Math.min(100, Math.round(rawFraction * 100)));
  highWaterRef.current = targetPct;

  const animPct = useSharedValue(targetPct);
  const [displayPct, setDisplayPct] = useState(targetPct);

  useEffect(() => {
    animPct.value = withTiming(targetPct, { duration: 300 });
  }, [targetPct, animPct]);

  useAnimatedReaction(
    () => Math.round(animPct.value),
    (next, prev) => {
      if (next !== prev) {
        runOnJS(setDisplayPct)(next);
      }
    },
  );

  const barFillStyle = useAnimatedStyle(() => ({
    width: `${Math.max(0, Math.min(100, animPct.value))}%`,
  }));

  const seconds = estimateReaderCacheSeconds(
    Date.now() - app.downloadStartedAt,
    downloadedBytes,
    totalBytes,
    cache.ready,
    cache.total,
  );
  const etaText = formatCoarseEta(seconds);
  const myRole = app.myRole;
  const fallbackRole = myRole ?? app.catalog.roles[0] ?? null;
  const coverSrc =
    resolveImageSource(pageImageSource(app, 'role', 1)) ??
    (fallbackRole ? resolveImageSource(roleIntroImageSource(app, fallbackRole.roleId, fallbackRole.publicImageUrl)) : null);
  const shortage = app.downloadSpaceShortage;
  const disconnected = !app.online || (!cache.busy && (app.downloadFailed || cache.lastError !== null));

  useEffect(() => {
    if (!cache.complete) return;
    const timer = setTimeout(() => app.skipDownload(), 1000);
    return () => clearTimeout(timer);
  }, [app, cache.complete]);

  return (
    <View style={[styles.root, { backgroundColor: palette.bg, gap: gapW }]}>
      <View style={[styles.cover, { width: coverW, height: coverH, borderColor: palette.glassBorder }]}>
        {coverSrc ? (
          <Image source={coverSrc} style={StyleSheet.absoluteFill} contentFit="cover" />
        ) : (
          <View style={styles.coverFallback}>
            <Text style={[styles.coverFallbackTitle, { color: palette.brassHi }]}>
              《{app.catalog.storyTitle}》
            </Text>
            {myRole ? (
              <Text style={[styles.coverFallbackRole, { color: palette.ink2 }]}>
                {myRole.displayName}
              </Text>
            ) : null}
          </View>
        )}
        {!shortage && !cache.complete ? (
          <View style={[styles.shade, { height: `${Math.max(0, 100 - displayPct)}%` }]} />
        ) : null}
      </View>

      <View style={[styles.panel, { width: panelW, maxWidth: panelW }]}>
        {shortage ? (
          <>
            <Text style={[styles.title, { color: palette.ink }]}>平板空间不够</Text>
            <Text style={[styles.metaText, { color: palette.ink3 }]}>
              这本剧本需要 <Text style={{ color: palette.ink, fontWeight: '600' }}>{formatMb(shortage.requiredBytes)}</Text>
              ，平板只剩 <Text style={{ color: palette.ink, fontWeight: '600' }}>{formatMb(shortage.availableBytes)}</Text> 可用。
            </Text>
            <Text style={[styles.metaText, { color: palette.ink3, marginTop: 6 }]}>
              到 iPad「设置 › 通用 › iPad 储存空间」清一点，或者先不存、连着电脑看。
            </Text>
            <View style={styles.actionRow}>
              <Pressable
                onPress={() => void app.restartReaderDownload()}
                style={[styles.btn, { backgroundColor: palette.brass }]}
              >
                <Text style={[styles.btnText, { color: palette.on, fontWeight: '600' }]}>清理后重新检查</Text>
              </Pressable>
              <Pressable
                onPress={() => app.skipDownload()}
                style={[styles.btn, { borderColor: palette.glassBorder, borderWidth: 1, backgroundColor: palette.panel }]}
              >
                <Text style={[styles.btnText, { color: palette.ink }]}>连着电脑看</Text>
              </Pressable>
            </View>
          </>
        ) : cache.complete ? (
          <>
            <View style={[styles.okBig, { borderColor: palette.ok }]}>
              <AppIcon name="check" size={26} color={palette.ok} />
            </View>
            <Text style={[styles.title, { color: palette.ink, marginTop: 12 }]}>都存好了</Text>
            <Text style={[styles.metaText, { color: palette.ink3, marginBottom: 12 }]}>
              断网也能看角色本、手册、真相和线索。
            </Text>
            {renderCategoryRows(categories, palette)}
          </>
        ) : disconnected ? (
          <>
            <Text style={[styles.title, { color: palette.ink }]}>
              {app.online ? '下载暂停了' : '和电脑断开了'}
            </Text>
            <Text style={[styles.metaText, { color: palette.warn, marginBottom: 8 }]}>
              {!app.online
                ? `原因：${app.disconnectReason ?? '电脑端心跳超时或 Wi-Fi 已断开'}，连上后自动接着下。`
                : cache.lastError || '原因：资源传输中断，请点重试继续。'}
            </Text>
            <View style={styles.pctRow}>
              <Text style={[styles.percent, { color: palette.ink2 }]}>{displayPct}</Text>
              <Text style={[styles.percentUnit, { color: palette.ink2 }]}>%</Text>
            </View>
            <View style={[styles.bar, { backgroundColor: palette.line }]}>
              <Animated.View style={[{ height: '100%', backgroundColor: palette.ink3 }, barFillStyle]} />
            </View>
            <View style={styles.metaSp}>
              <Text style={{ color: palette.ink3, fontSize: 14 }}>
                {formatMb(downloadedBytes)}{totalBytes > 0 ? ` / ${formatMb(totalBytes)}` : ''} 已存好
              </Text>
              <Text style={{ color: palette.warn, fontSize: 14 }}>连上后自动接着下</Text>
            </View>
            <View style={styles.catList}>{renderCategoryRows(categories, palette)}</View>
            <View style={styles.actionRow}>
              <Pressable
                onPress={() => void app.restartReaderDownload()}
                style={[styles.btn, { backgroundColor: palette.brass }]}
              >
                <Text style={[styles.btnText, { color: palette.on, fontWeight: '600' }]}>重试</Text>
              </Pressable>
              <Pressable
                onPress={() => app.skipDownload()}
                style={[styles.btn, { borderColor: palette.glassBorder, borderWidth: 1, backgroundColor: palette.panel }]}
              >
                <Text style={[styles.btnText, { color: palette.ink }]}>先看已存的</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Text style={[styles.title, { color: palette.ink }]}>把剧本存到这台平板</Text>
            <View style={styles.pctRow}>
              <Text style={[styles.percent, { color: palette.brass }]}>{displayPct}</Text>
              <Text style={[styles.percentUnit, { color: palette.brass }]}>%</Text>
            </View>
            <View style={[styles.bar, { backgroundColor: palette.line }]}>
              <Animated.View style={[{ height: '100%', backgroundColor: palette.brass }, barFillStyle]} />
            </View>
            <View style={styles.metaSp}>
              <Text style={{ color: palette.ink3, fontSize: 14 }}>
                {formatMb(downloadedBytes)}{totalBytes > 0 ? ` / ${formatMb(totalBytes)}` : ''}
              </Text>
              {etaText ? <Text style={{ color: palette.ink3, fontSize: 14 }}>{etaText}</Text> : null}
            </View>
            <View style={styles.catList}>{renderCategoryRows(categories, palette)}</View>
            <Pressable
              onPress={() => app.skipDownload()}
              style={[styles.wideBtn, { backgroundColor: palette.brass }]}
            >
              <Text style={[styles.wideBtnText, { color: palette.on }]}>先进去看，后台接着下</Text>
            </Pressable>
          </>
        )}
      </View>
    </View>
  );
}

function renderCategoryRows(
  categories: ReturnType<typeof readerCacheProgress>,
  palette: ReturnType<typeof useTheme>,
) {
  return (['role', 'handbook', 'truth', 'cards'] as const).map((key) => {
    const label =
      key === 'role'
        ? '角色本'
        : key === 'handbook'
          ? '流程手册'
          : key === 'truth'
            ? '真相复盘'
            : '线索卡';
    const item = categories[key];
    const done = item.ready === item.total;
    const pct = item.total > 0 ? Math.min(100, (item.ready / item.total) * 100) : 100;
    return (
      <View key={key} style={styles.catRow}>
        <Text style={[styles.catLabel, { color: palette.ink2 }]}>{label}</Text>
        <View style={[styles.catTrack, { backgroundColor: palette.line }]}>
          <View style={[styles.catFill, { width: `${pct}%`, backgroundColor: palette.ok }]} />
        </View>
        <View style={styles.catRight}>
          {done ? (
            <View style={[styles.okSmall, { borderColor: palette.ok }]}>
              <AppIcon name="check" size={12} color={palette.ok} />
            </View>
          ) : (
            <Text style={{ color: palette.ink3, fontSize: 14, fontVariant: ['tabular-nums'] }}>
              {item.ready} / {item.total}
            </Text>
          )}
        </View>
      </View>
    );
  });
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  cover: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    backgroundColor: '#211217',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
  },
  coverFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 10,
  },
  coverFallbackTitle: {
    fontSize: 24,
    fontWeight: '600',
    textAlign: 'center',
  },
  coverFallbackRole: {
    fontSize: 15,
  },
  shade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  panel: {
    flex: 1,
    maxWidth: 470,
    gap: 12,
  },
  title: {
    fontSize: 26,
    fontWeight: '500',
  },
  pctRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  percent: {
    fontSize: 64,
    fontWeight: '300',
    lineHeight: 68,
    fontVariant: ['tabular-nums'],
  },
  percentUnit: {
    fontSize: 24,
    marginLeft: 4,
  },
  bar: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  metaSp: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaText: {
    fontSize: 14,
    lineHeight: 21,
  },
  catList: {
    gap: 10,
    marginTop: 4,
  },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  catLabel: {
    width: 72,
    fontSize: 14,
  },
  catTrack: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    overflow: 'hidden',
  },
  catFill: {
    height: '100%',
  },
  catRight: {
    width: 60,
    alignItems: 'flex-end',
  },
  okSmall: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  okBig: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wideBtn: {
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 14,
  },
  wideBtnText: {
    fontSize: 16,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  btn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: 15,
  },
});
