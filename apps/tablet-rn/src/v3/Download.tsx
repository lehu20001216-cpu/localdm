import type { ImageSource } from 'expo-image';
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { LiveStatusRegion, MainRegion, ScreenHeading, Toast } from '../v2/kit';
import { Book } from './Book';
import { Button, IconButton, Mark, T, TextTap } from './kit';
import { SONG, useV3 } from './theme';

export interface DownloadBook {
  key: string;
  label: string;
  percent: number;
  /** 这本剧本没有这一样 */
  none?: boolean;
  image: ImageSource | null;
}

export interface DownloadProps {
  state: 'downloading' | 'done' | 'offline' | 'failed' | 'shortage';
  books: readonly DownloadBook[];
  /** 装不下时还差多少、清掉旧剧本能腾出多少（MB） */
  shortMb?: number;
  freeMb?: number;
  /** 角色本齐了就能先看，其余接着下 */
  canRead: boolean;
  onRead: () => void;
  onRetry: () => void;
  onClean: () => void;
  /** 只在浏览器里放着，关掉就没了 */
  webOnly?: boolean;
  busy?: boolean;
  tip?: string;
  onDismissTip: () => void;
  onSettings: () => void;
}

/** 下载（t08）、存好了（t09）、装不下（t51）：四样东西四本书，下好多少亮多少。 */
export function Download(p: DownloadProps) {
  const { c, w, h, tall, top, bottom, left, right } = useV3();
  const s = Math.max(0.5, Math.min(1.25, tall ? Math.min(w / 820, h / 1180) : Math.min(w / 1194, h / 834)));
  const lead = 42 * Math.max(0.64, s), bw = (tall ? 236 : 216) * s, bh = bw * 308 / 216;
  const missing = p.books.find(b => !b.none && b.percent < 100)?.label ?? '有几样';
  const [marked, rest] = p.state === 'done' ? ['', p.webOnly ? '都下好了' : '都存好了，断网也能翻']
    : p.state === 'shortage' ? [`还差 ${p.shortMb ?? 0} MB`, `，${missing}存不下`]
    : p.state === 'offline' ? ['和电脑断开了', '，连上接着下']
    : p.state === 'failed' ? ['有几页没下来', '，再试一次就好']
    : p.canRead ? ['角色本能看了', '，其余接着下'] : ['', '正在下你的角色本'];
  const note = p.state === 'shortage' ? '不清也能玩，看卡时要连着电脑' : p.state === 'downloading' && !p.webOnly ? '存好以后断网也能翻' : '';
  return (
    <View testID="download-view" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: top + 88 * s, paddingLeft: left + 66 * s, paddingRight: right + 40, paddingBottom: 130 + bottom }}>
        <MainRegion>
          <LiveStatusRegion mode={p.state === 'offline' || p.state === 'failed' || p.state === 'shortage' ? 'alert' : 'status'} testID="download-status" style={styles.lead}>
            <ScreenHeading level={1} visuallyHidden>{marked + rest}</ScreenHeading>
            {!!marked && <View aria-hidden style={{ marginLeft: -8 }}><Mark size={lead}>{marked}</Mark></View>}
            <View aria-hidden><T style={{ fontFamily: SONG, fontWeight: '700', fontSize: lead, lineHeight: lead * 1.6 }}>{rest}</T></View>
          </LiveStatusRegion>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: tall ? (w - left - right - 132 * s) / 2 - bw : 40 * s, rowGap: 34 * s, marginTop: 30 * s }}>
            {p.books.map(b => {
              const said = b.none ? '这本没有' : b.percent >= 100 ? '存好了' : b.percent > 0 ? `${b.percent}%` : '排着队';
              return (
                <View key={b.key} testID={`download-book-${b.key}`} accessible accessibilityLabel={`${b.label}，${said}`} style={{ width: bw }}>
                  <Book page title={b.label} source={b.image} width={bw} height={bh} percent={b.none ? 0 : b.percent} />
                  <T song bold size={22 * Math.max(0.8, s)} style={{ marginTop: 16 * s }}>{b.label}</T>
                  <T dim={2} style={{ marginTop: 4 }}>{said}</T>
                </View>
              );
            })}
          </View>
        </MainRegion>
      </ScrollView>
      <View pointerEvents="box-none" style={[styles.foot, { left: left + 66 * s, right: right + 36, bottom: 36 + bottom }]}>
        {!!note && <T size={17} dim={2} style={{ flexShrink: 1 }}>{note}</T>}
        <View style={{ flex: 1 }} />
        {p.state === 'done' ? <Button testID="download-enter" big label="翻开角色本" onPress={p.onRead} />
          : p.state === 'downloading' ? p.canRead && <Button testID="download-enter" big label="先看本" onPress={p.onRead} />
          : <>
            {(p.canRead || p.state === 'shortage') && <TextTap testID="download-enter" label="先看本" size={18} onPress={p.onRead} />}
            {p.state === 'shortage' && p.freeMb
              ? <Button testID="download-clean" big label={p.busy ? '正在清' : `清掉旧剧本，腾出 ${p.freeMb} MB`} disabled={p.busy} onPress={p.onClean} />
              : <Button testID="download-retry" big label={p.state === 'shortage' ? '再看看装不装得下' : '再试一次'} disabled={p.busy} onPress={p.onRetry} />}
          </>}
      </View>
      <View style={{ position: 'absolute', right: right + 20, top: top + 16 }}><IconButton testID="download-settings-btn" icon="set" label="设置" onPress={p.onSettings} /></View>
      {!!p.tip && <Toast testID="download-tip" text={p.tip} label={`${p.tip}，关闭提示`} bottom={130 + bottom} onPress={p.onDismissTip} />}
    </View>
  );
}

const styles = StyleSheet.create({
  lead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  foot: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 22 },
});
