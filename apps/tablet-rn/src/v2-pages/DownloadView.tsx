import { Image, type ImageSource } from 'expo-image';
import React, { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Glow, TextButton, Toast } from '../v2/kit';
import { COVER, SONG, fade, useV2 } from '../v2/theme';
import { AdminNoticeBanner, StoryCoverArt, V2RoundButton } from './kitExtra';

export type DownloadViewStatus = 'downloading' | 'shortage' | 'disconnected' | 'done';

export interface DownloadStackItem {
  key: string;
  label: string;
  progress: number;
  empty?: boolean;
  image: ImageSource | null;
  paletteIndex?: number;
}

export interface DownloadViewProps {
  status: DownloadViewStatus;
  useAppBackground?: boolean;
  localOnly?: boolean;
  interruptedOnline?: boolean;
  marker?: React.ReactNode;
  percent: number;
  availableMb?: number;
  requiredMb?: number;
  stacks: readonly DownloadStackItem[];
  onRecheck?: () => void;
  onRetry?: () => void;
  onEnter?: () => void;
  adminNotice?: boolean;
  tip?: string | null;
  onDismissTip?: () => void;
}

const GREY_NIGHT = { filter: 'grayscale(1) brightness(0.3)' } as object;
const GREY_DAY = { filter: 'grayscale(1) opacity(0.28)' } as object;

function StackPreview({
  item,
  width,
  height,
  isDay,
  accColor,
  inkColor,
  ink2Color,
  gapBottom,
}: {
  item: DownloadStackItem;
  width: number;
  height: number;
  isDay: boolean;
  accColor: string;
  inkColor: string;
  ink2Color: string;
  gapBottom: number;
}) {
  const [failed, setFailed] = useState<ImageSource | null>(null);
  const pct = Math.max(0, Math.min(100, item.progress));
  const complete = pct >= 100;
  const activeLine = pct > 0 && pct < 100;
  const hasImg = Boolean(item.image && failed !== item.image);
  const clipH = Math.round((height * pct) / 100);

  return (
    <View
      testID={`download-stack-${item.key}`}
      accessible
      accessibilityLabel={item.empty ? item.label + '无需下载' : `${item.label}已存 ${Math.round(pct)}%`}
      style={{ width, alignItems: 'center' }}
    >
      <View style={[styles.stackMedia, { width, height, marginBottom: gapBottom }]}>
        {/* 底层暗化未下载部分 */}
        {hasImg && item.image ? (
          <Image
            source={item.image}
            contentFit="cover"
            transition={0}
            cachePolicy="none"
            onError={() => setFailed(item.image)}
            style={[
              StyleSheet.absoluteFill,
              { borderRadius: 6 },
              Platform.OS === 'web'
                ? isDay
                  ? GREY_DAY
                  : GREY_NIGHT
                : { opacity: isDay ? 0.28 : 0.3 },
            ]}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { opacity: 0.32 }]}>
            <StoryCoverArt
              title={item.label}
              source={null}
              paletteIndex={item.paletteIndex ?? 0}
              radius={6}
              titleSize={24}
              titleTop={16}
              titleRight={14}
            />
          </View>
        )}

        {/* 上层自底向上亮起的已存部分 */}
        {pct > 0 && (
          <View style={[styles.clipMask, { height: clipH }]}>
            <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}>
              {hasImg && item.image ? (
                <Image
                  source={item.image}
                  contentFit="cover"
                  transition={0}
                  cachePolicy="none"
                  style={[StyleSheet.absoluteFill, { borderRadius: 6 }]}
                />
              ) : (
                <StoryCoverArt
                  title={item.label}
                  source={null}
                  paletteIndex={item.paletteIndex ?? 0}
                  radius={6}
                  titleSize={24}
                  titleTop={16}
                  titleRight={14}
                />
              )}
            </View>
          </View>
        )}

        {/* 进度扫描金线 */}
        {activeLine && (
          <View
            pointerEvents="none"
            style={[
              styles.scanLine,
              {
                bottom: clipH,
                backgroundColor: accColor,
                boxShadow: `0 0 18px 2px ${accColor}`,
              },
            ]}
          />
        )}
      </View>

      <Text
        numberOfLines={1}
        style={[
          styles.stackLabel,
          { color: complete ? inkColor : ink2Color },
        ]}
      >
        {item.empty ? item.label + ' · 无需下载' : item.label}
      </Text>
    </View>
  );
}

/** 第 8 页：离线下载与存储检查（对应设计稿 down 与 DownloadScreen.tsx）。 */
export function DownloadView(p: DownloadViewProps) {
  const { c, s, tall, dt, db, dark, insets } = useV2();
  const isDay = !dark;

  const pct = p.status === 'done' ? 100 : Math.max(0, Math.min(100, Math.round(p.percent)));
  const availMb = Math.max(0, Math.round(p.availableMb ?? 12));
  const reqMb = Math.max(0, Math.round(p.requiredMb ?? 49));
  const gapMb = Math.max(1, reqMb - availMb);

  const isPercentHero = p.status === 'downloading' || p.status === 'disconnected';
  const heroLabel =
    p.status === 'done'
      ? '都存好了'
      : p.status === 'shortage'
        ? `还差 ${gapMb} MB`
        : `${pct}%`;

  const subtitle =
    p.status === 'done'
      ? p.localOnly ? '本次网页已存好，关闭页面后需重新下载' : '断网也能看本局已存的材料'
      : p.status === 'shortage'
        ? `可用 ${availMb} MB　需要 ${reqMb} MB`
        : p.status === 'disconnected'
          ? p.interruptedOnline ? '下载中断了，请重试' : '和电脑断开了，连上后接着下'
          : p.localOnly ? '存好后本次网页断网也能翻看' : '存好后断网也能翻看全部材料';

  const leftPad = Math.round((tall ? 152 : 76) * s);
  const headTop = Math.round((tall ? 100 : 78) * s) + dt;
  const stacksTop = Math.round((tall ? 296 : 296) * s) + dt;
  const cardW = Math.round((tall ? 220 : 200) * s);
  const cardH = Math.round((tall ? 280 : 284) * s);

  return (
    <View testID="download-view" style={styles.root}>
      {!p.useAppBackground && <Glow />}

      {/* 顶部大标题与说明 .dl0 */}
      <View
        testID="download-header"
        style={[
          styles.header,
          {
            left: leftPad,
            top: headTop,
            right: Math.round(60 * s),
          },
        ]}
      >
        {isPercentHero ? (
          <Text
            testID="download-hero-title"
            accessibilityLabel={heroLabel}
            style={[
              styles.heroPercent,
              {
                fontSize: Math.round(108 * s),
                lineHeight: Math.round(108 * 1.15 * s),
                color: c.ink,
              },
            ]}
          >
            {pct}
            <Text style={{ fontSize: Math.round(44 * s) }}>%</Text>
          </Text>
        ) : (
          <Text
            testID="download-hero-title"
            style={[
              styles.heroText,
              {
                fontSize: Math.round(64 * s),
                lineHeight: Math.round(64 * 1.9 * s),
                letterSpacing: Math.round(64 * 0.04 * s),
                color: c.ink,
              },
            ]}
          >
            {heroLabel}
          </Text>
        )}

        <Text
          testID="download-subtitle"
          style={[
            styles.subtitle,
            {
              fontSize: Math.round(21 * s),
              marginTop: Math.round((isPercentHero ? 2 : 10) * s),
              color: c.ink2,
            },
          ]}
        >
          {subtitle}
        </Text>
      </View>

      {/* 四叠真实材料 .stk */}
      <View
        testID="download-stacks"
        style={[
          styles.stacksWrap,
          {
            left: leftPad,
            top: stacksTop,
            width: tall ? Math.round(530 * s) : undefined,
            flexWrap: tall ? 'wrap' : 'nowrap',
            rowGap: tall ? Math.round(30 * s) : 0,
            columnGap: Math.round((tall ? 90 : 40) * s),
          },
        ]}
      >
        {p.stacks.map((item, idx) => (
          <StackPreview
            key={item.key}
            item={{ ...item, paletteIndex: item.paletteIndex ?? idx }}
            width={cardW}
            height={cardH}
            isDay={isDay}
            accColor={c.acc}
            inkColor={c.ink}
            ink2Color={c.ink2}
            gapBottom={Math.round(20 * s)}
          />
        ))}
      </View>

      {/* 右下动作栏 .dlg */}
      <View
        testID="download-actions"
        style={[
          styles.actionsRow,
          {
            right: Math.round((tall ? 100 : 52) * s),
            bottom: Math.max(Math.round((tall ? 34 : 42) * s) + db, (insets?.bottom ?? 0) + 12),
            gap: Math.round(34 * s),
          },
        ]}
      >
        {p.marker}
        {p.status === 'shortage' && (
          <TextButton
            testID="download-recheck-btn"
            text="清理后重新检查"
            onPress={p.onRecheck}
          />
        )}
        {p.status === 'disconnected' && (
          <TextButton
            testID="download-retry-btn"
            text="重试"
            onPress={p.onRetry}
          />
        )}
        <V2RoundButton
          testID="download-enter-btn"
          text={p.status === 'done' ? '开始' : '先进去'}
          accessibilityLabel={p.status === 'done' ? '开始阅读' : '先进去玩'}
          size={Math.round(112 * s)}
          fontSize={Math.round(24 * s)}
          onPress={p.onEnter}
        />
      </View>

      {p.tip ? <Toast text={p.tip} bottom={120 + db} onPress={p.onDismissTip} /> : null}
      <AdminNoticeBanner visible={Boolean(p.adminNotice)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    position: 'absolute',
  },
  heroPercent: {
    fontFamily: SONG,
    fontWeight: '500',
    letterSpacing: -1,
  },
  heroText: {
    fontFamily: SONG,
    fontWeight: '500',
  },
  subtitle: {
    fontFamily: SONG,
    fontWeight: '500',
  },
  stacksWrap: {
    position: 'absolute',
    flexDirection: 'row',
  },
  stackMedia: {
    position: 'relative',
    borderRadius: 6,
  },
  clipMask: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    borderRadius: 6,
  },
  scanLine: {
    position: 'absolute',
    left: -8,
    right: -8,
    height: 2,
  },
  stackLabel: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 19,
    textAlign: 'center',
  },
  actionsRow: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
  },
});
