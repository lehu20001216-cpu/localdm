import React, { useEffect } from 'react';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { estimateReaderCacheSeconds, readerCacheProgress } from '../data/readerCacheProgress';
import { useTheme } from '../theme/ThemeContext';

export function DownloadScreen() {
  const app = useAppState();
  const palette = useTheme();
  const cache = app.readerCache;
  const progress = cache.total ? cache.ready / cache.total : 0;
  const categories = readerCacheProgress(cache.authorizedPaths, cache.readyPaths);
  const seconds = estimateReaderCacheSeconds(Date.now() - app.downloadStartedAt, cache.usedBytes, 0, cache.ready, cache.total);
  const estimatedBytes = cache.ready ? cache.usedBytes * cache.total / cache.ready : 0;
  const cover = app.imageSource('/tablet/role/source/1', 'role_1');

  useEffect(() => {
    if (!cache.complete) return;
    const timer = setTimeout(() => app.skipDownload(), 1000);
    return () => clearTimeout(timer);
  }, [app, cache.complete]);

  return <View style={[styles.root, { backgroundColor: palette.bg }]}>
    <View style={styles.cover}>
      {cover.kind === 'uri' && <Image source={{ uri: cover.uri, headers: cover.headers }} style={StyleSheet.absoluteFill} contentFit="contain" />}
      <View style={[styles.shade, { height: `${(1 - progress) * 100}%` }]} />
    </View>
    <GlassSurface style={styles.panel}>
      <Text style={[styles.title, { color: palette.ink }]}>{!app.online ? '和电脑断开了' : cache.complete ? '✓ 都存好了' : '把剧本存到这台平板'}</Text>
      {cache.complete ? <Text style={{ color: palette.ink2 }}>断网也能看角色本、手册、真相和线索。主持人之后发的新线索，连着网会自动存下来。</Text> : <>
        <Text style={[styles.percent, { color: app.online ? palette.brass : palette.ink3 }]}>{Math.round(progress * 100)}%</Text>
        <View style={[styles.bar, { backgroundColor: palette.line }]}><View style={{ width: `${progress * 100}%`, height: '100%', backgroundColor: app.online ? palette.brass : palette.ink3 }} /></View>
        <Text style={{ color: palette.ink2 }}>{(cache.usedBytes / 1048576).toFixed(1)} MB / 约 {(estimatedBytes / 1048576).toFixed(1)} MB · {!app.online ? '连上后自动接着下' : seconds === null ? '正在估算' : `还要约 ${seconds} 秒`}</Text>
        {([['role', '角色本'], ['handbook', '流程手册'], ['truth', '真相复盘'], ['cards', '线索卡']] as const).map(([key, label]) => <Text key={key} style={{ color: categories[key].ready === categories[key].total ? palette.ok : palette.ink2, marginTop: 10 }}>{label}　{categories[key].ready} / {categories[key].total}{categories[key].ready === categories[key].total ? ' ✓' : ''}</Text>)}
        {cache.lastError && <Text style={{ color: palette.warn }}>{cache.lastError}</Text>}
        {!cache.busy && app.online && <Pressable onPress={() => void app.restartReaderDownload()}><Text style={[styles.button, { color: palette.brass }]}>重试</Text></Pressable>}
        <Pressable onPress={() => app.skipDownload()}><Text style={[styles.button, { color: palette.brass }]}>{app.online ? '先进去看，后台接着下' : '先看已存的'}</Text></Pressable>
      </>}
      <Text style={{ color: palette.ink3, marginTop: 18 }}>不需要时可以在「阅读设置」里一键清除。</Text>
    </GlassSurface>
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', padding: 36, gap: 32 },
  cover: { width: '38%', height: '85%', overflow: 'hidden', backgroundColor: '#211217' },
  shade: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.65)' },
  panel: { width: '50%', padding: 30 }, title: { fontSize: 26, marginBottom: 16 }, percent: { fontSize: 52 },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden', marginBottom: 12 }, button: { fontSize: 16, marginTop: 20 },
});
