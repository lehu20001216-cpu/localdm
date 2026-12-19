import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, Line, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Glow, MainRegion, ScreenHeading, TextButton, Toast, useLiveAnnouncement } from '../v2/kit';
import { COVER, SONG, mix, useV2 } from '../v2/theme';
import { AdminNoticeBanner, V2RoundButton } from './kitExtra';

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

const HANDBOOK_LINES: ReadonlyArray<readonly [number, number, number]> = [
  [26, 62, 148],
  [26, 73, 148],
  [26, 84, 136],
  [26, 95, 148],
  [26, 106, 118],
  [26, 126, 148],
  [26, 137, 148],
  [26, 148, 142],
  [26, 159, 148],
  [26, 170, 96],
  [26, 190, 148],
  [26, 201, 144],
  [26, 212, 148],
  [26, 223, 124],
  [26, 234, 88],
];

const TRUTH_LINES: ReadonlyArray<readonly [number, number, number, boolean?]> = [
  [22, 34, 72, true],
  [22, 48, 156],
  [22, 58, 156],
  [22, 68, 144],
  [22, 78, 156],
  [22, 88, 126],
  [22, 106, 86, true],
  [22, 120, 156],
  [22, 130, 152],
  [22, 140, 156],
  [22, 150, 138],
  [22, 160, 156],
  [22, 170, 108],
  [22, 188, 68, true],
  [22, 202, 156],
  [22, 212, 156],
  [22, 222, 146],
  [22, 232, 156],
  [22, 242, 114],
];

/** 四叠材料无实图时的逼真内页/封底缩略图，对齐第二版下载页设计稿。 */
function MaterialPageThumbnail({ kind, paper, paperInk }: { kind: string; paper: string; paperInk: string }) {
  const inkHi = mix(paperInk, 0.72);
  const inkMid = mix(paperInk, 0.42);
  const inkSoft = mix(paperInk, 0.24);
  const inkRule = mix(paperInk, 0.16);

  if (kind === 'cards') {
    return (
      <View testID="download-material-thumb-cards" style={[StyleSheet.absoluteFill, styles.thumbFrame]}>
        <Svg width="100%" height="100%" viewBox="0 0 200 284" preserveAspectRatio="none">
          <Defs>
            <RadialGradient id="v2dlCard" cx="55%" cy="22%" r="85%">
              <Stop offset="0" stopColor={COVER.hi} stopOpacity={0.7} />
              <Stop offset="0.55" stopColor={COVER.mid} stopOpacity={0.96} />
              <Stop offset="1" stopColor={COVER.lo} stopOpacity={1} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={200} height={284} rx={6} fill="url(#v2dlCard)" />
          <Rect x={10} y={10} width={180} height={264} rx={4} fill="none" stroke={COVER.rule} strokeWidth={1} />
          {/* 顶部线索标题印记 */}
          <Rect x={48} y={42} width={104} height={12} rx={3} fill={mix(COVER.ink, 0.62)} />
          <Rect x={76} y={64} width={48} height={7} rx={2} fill={mix(COVER.ink, 0.34)} />
          {/* 中央证物框与正文行 */}
          <Rect x={24} y={92} width={152} height={116} rx={4} fill={mix(COVER.lo, 0.45)} stroke={COVER.rule} strokeWidth={1} />
          <Rect x={38} y={112} width={124} height={7} rx={2} fill={mix(COVER.ink, 0.45)} />
          <Rect x={38} y={128} width={118} height={7} rx={2} fill={mix(COVER.ink, 0.38)} />
          <Rect x={38} y={144} width={124} height={7} rx={2} fill={mix(COVER.ink, 0.38)} />
          <Rect x={38} y={160} width={110} height={7} rx={2} fill={mix(COVER.ink, 0.38)} />
          <Rect x={38} y={176} width={82} height={7} rx={2} fill={mix(COVER.ink, 0.32)} />
          {/* 底部编号印记 */}
          <Line x1={64} y1={236} x2={136} y2={236} stroke={COVER.rule} strokeWidth={1} />
          <Rect x={82} y={246} width={36} height={5} rx={2} fill={mix(COVER.ink, 0.25)} />
        </Svg>
      </View>
    );
  }

  if (kind === 'role') {
    return (
      <View testID="download-material-thumb-role" style={[StyleSheet.absoluteFill, styles.thumbFrame]}>
        <Svg width="100%" height="100%" viewBox="0 0 200 284" preserveAspectRatio="none">
          <Defs>
            <RadialGradient id="v2dlRoleArt" cx="50%" cy="38%" r="72%">
              <Stop offset="0" stopColor={COVER.hi} stopOpacity={0.86} />
              <Stop offset="0.62" stopColor={COVER.mid} stopOpacity={0.96} />
              <Stop offset="1" stopColor={COVER.lo} stopOpacity={1} />
            </RadialGradient>
          </Defs>
          {/* 暖纸封底与左侧书脊微影 */}
          <Rect x={0} y={0} width={200} height={284} rx={6} fill={paper} />
          <Rect x={0} y={0} width={8} height={284} fill={mix(paperInk, 0.06)} />
          <Rect x={14} y={14} width={172} height={256} rx={3} fill="none" stroke={inkRule} strokeWidth={1} />
          {/* 顶部书名排版区 */}
          <Rect x={66} y={28} width={68} height={4.5} rx={2} fill={inkSoft} />
          <Rect x={38} y={40} width={124} height={13} rx={2.5} fill={inkHi} />
          <Line x1={58} y1={62} x2={142} y2={62} stroke={inkRule} strokeWidth={1} />
          {/* 中央精装书封版画框 */}
          <Rect x={28} y={76} width={144} height={124} rx={3} fill="url(#v2dlRoleArt)" stroke={inkRule} strokeWidth={1} />
          <Rect x={35} y={83} width={130} height={110} rx={2} fill="none" stroke={COVER.rule} strokeWidth={0.9} />
          {/* 古典藏书票菱形徽章与细线纹饰 */}
          <Line x1={100} y1={95} x2={100} y2={181} stroke={COVER.rule} strokeWidth={0.8} />
          <Line x1={49} y1={138} x2={151} y2={138} stroke={COVER.rule} strokeWidth={0.8} />
          <Path d="M100 105 L127 138 L100 171 L73 138 Z" fill={mix(COVER.lo, 0.35)} stroke={mix(COVER.ink, 0.42)} strokeWidth={1} />
          <Path d="M100 115 L119 138 L100 161 L81 138 Z" fill="none" stroke={COVER.rule} strokeWidth={0.85} />
          <Circle cx={100} cy={138} r={10} fill={mix(COVER.ink, 0.16)} stroke={mix(COVER.ink, 0.46)} strokeWidth={0.9} />
          <Circle cx={100} cy={138} r={2.5} fill={mix(COVER.ink, 0.6)} />
          {/* 角色名与底部出版落款 */}
          <Rect x={72} y={214} width={56} height={7.5} rx={2} fill={inkMid} />
          <Rect x={84} y={228} width={32} height={4.5} rx={2} fill={inkSoft} />
          <Line x1={28} y1={246} x2={172} y2={246} stroke={inkRule} strokeWidth={1} />
          <Rect x={28} y={255} width={30} height={4} rx={2} fill={inkSoft} />
          <Rect x={74} y={255} width={52} height={4} rx={2} fill={inkSoft} />
          <Rect x={142} y={255} width={30} height={4} rx={2} fill={inkSoft} />
        </Svg>
      </View>
    );
  }

  if (kind === 'truth') {
    return (
      <View testID="download-material-thumb-truth" style={[StyleSheet.absoluteFill, styles.thumbFrame]}>
        <Svg width="100%" height="100%" viewBox="0 0 200 284" preserveAspectRatio="none">
          <Rect x={0} y={0} width={200} height={284} rx={6} fill={paper} />
          <Line x1={22} y1={22} x2={178} y2={22} stroke={inkRule} strokeWidth={1} />
          {TRUTH_LINES.map(([x, y, w, heading], idx) => (
            <Rect
              key={idx}
              x={x}
              y={y}
              width={w}
              height={heading ? 7 : 4.5}
              rx={2}
              fill={heading ? inkHi : inkSoft}
            />
          ))}
          <Rect x={92} y={264} width={16} height={4} rx={2} fill={inkSoft} />
        </Svg>
      </View>
    );
  }

  // handbook (流程手册) 及默认内页样式
  return (
    <View testID="download-material-thumb-handbook" style={[StyleSheet.absoluteFill, styles.thumbFrame]}>
      <Svg width="100%" height="100%" viewBox="0 0 200 284" preserveAspectRatio="none">
        <Rect x={0} y={0} width={200} height={284} rx={6} fill={paper} />
        {/* 居中章标题 */}
        <Rect x={76} y={28} width={48} height={9} rx={2} fill={inkHi} />
        <Line x1={42} y1={48} x2={158} y2={48} stroke={inkRule} strokeWidth={1} />
        {HANDBOOK_LINES.map(([x, y, w], idx) => (
          <Rect key={idx} x={x} y={y} width={w} height={5} rx={2} fill={inkSoft} />
        ))}
        <Line x1={26} y1={256} x2={174} y2={256} stroke={inkRule} strokeWidth={1} />
        <Rect x={90} y={264} width={20} height={4} rx={2} fill={inkSoft} />
      </Svg>
    </View>
  );
}

function imageSourceKey(source: ImageSource | null): string | null {
  if (!source) return null;
  if (typeof source === 'string') return source;
  if (typeof source === 'number') return `asset:${source}`;
  if (typeof source === 'object' && 'uri' in source && typeof source.uri === 'string' && source.uri.length > 0) {
    return source.uri;
  }
  return null;
}

function StackPreview({
  item,
  width,
  height,
  isDay,
  accColor,
  inkColor,
  ink2Color,
  paperColor,
  paperInkColor,
  gapBottom,
}: {
  item: DownloadStackItem;
  width: number;
  height: number;
  isDay: boolean;
  accColor: string;
  inkColor: string;
  ink2Color: string;
  paperColor: string;
  paperInkColor: string;
  gapBottom: number;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const imageKey = imageSourceKey(item.image);
  const pct = Math.max(0, Math.min(100, item.progress));
  const complete = pct >= 100;
  const activeLine = pct > 0 && pct < 100;
  const hasImg = Boolean(item.image && (imageKey === null || failedUri !== imageKey));
  const handleImageError = () => {
    if (imageKey !== null) setFailedUri(imageKey);
  };
  const clipH = Math.round((height * pct) / 100);
  const dimStyle = Platform.OS === 'web'
    ? isDay
      ? GREY_DAY
      : GREY_NIGHT
    : { opacity: isDay ? 0.28 : 0.3 };

  return (
    <View
      testID={`download-stack-${item.key}`}
      accessible
      accessibilityLabel={item.empty ? item.label + '无需下载' : `${item.label}已存 ${Math.round(pct)}%`}
      style={{ width, alignItems: 'center' }}
    >
      <View
        style={[
          styles.stackMedia,
          {
            width,
            height,
            marginBottom: gapBottom,
            boxShadow: isDay
              ? '0 10px 26px rgba(60,38,24,.14), 0 0 0 0.5px rgba(90,50,30,.14)'
              : '0 14px 34px rgba(0,0,0,.42), 0 0 0 0.5px rgba(255,255,255,.12)',
          },
        ]}
      >
        {/* 底层暗化未下载部分 */}
        {hasImg && item.image ? (
          <Image
            source={item.image}
            alt=""
            accessibilityLabel=""
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no"
            contentFit="cover"
            transition={0}
            cachePolicy="memory-disk"
            recyclingKey={imageKey ?? undefined}
            onError={handleImageError}
            style={[
              StyleSheet.absoluteFill,
              { borderRadius: 6 },
              dimStyle,
            ]}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, dimStyle]}>
            <MaterialPageThumbnail kind={item.key} paper={paperColor} paperInk={paperInkColor} />
          </View>
        )}

        {/* 上层自底向上亮起的已存部分 */}
        {pct > 0 && (
          <View
            style={[
              styles.clipMask,
              {
                height: clipH,
                borderTopLeftRadius: complete ? 6 : 0,
                borderTopRightRadius: complete ? 6 : 0,
              },
            ]}
          >
            <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}>
              {hasImg && item.image ? (
                <Image
                  source={item.image}
                  alt=""
                  accessibilityLabel=""
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  contentFit="cover"
                  transition={0}
                  cachePolicy="memory-disk"
                  recyclingKey={imageKey ?? undefined}
                  onError={handleImageError}
                  style={[StyleSheet.absoluteFill, { borderRadius: 6 }]}
                />
              ) : (
                <MaterialPageThumbnail kind={item.key} paper={paperColor} paperInk={paperInkColor} />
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

  const { announce: announcePolite, LiveRegion: politeLiveRegion } = useLiveAnnouncement({
    mode: 'status',
    minIntervalMs: 1200,
    testID: 'download-live-status',
  });
  const { announce: announceAlert, LiveRegion: alertLiveRegion } = useLiveAnnouncement({
    mode: 'alert',
    minIntervalMs: 0,
    testID: 'download-live-alert',
  });
  const lastMilestoneRef = useRef<number | null>(null);
  const lastStatusRef = useRef<DownloadViewStatus | null>(null);

  useEffect(() => {
    const statusChanged = lastStatusRef.current !== p.status;
    lastStatusRef.current = p.status;

    if (p.status === 'shortage' || p.status === 'disconnected') {
      lastMilestoneRef.current = null;
      announceAlert(`${heroLabel}，${subtitle}`, { force: true });
      return;
    }

    if (p.status === 'done') {
      lastMilestoneRef.current = 100;
      announcePolite(`${heroLabel}，${subtitle}`, { force: true });
      return;
    }

    // downloading：仅在 25% 整档里程碑（0/25/50/75/100）播报，避免每 1% 刷屏
    const milestone = Math.floor(pct / 25) * 25;
    if (statusChanged || lastMilestoneRef.current !== milestone) {
      lastMilestoneRef.current = milestone;
      announcePolite(`正在下载剧本 ${milestone}%`, { force: statusChanged });
    }
  }, [p.status, pct, heroLabel, subtitle, announcePolite, announceAlert]);

  const leftPad = Math.round((tall ? 152 : 76) * s);
  const headTop = Math.round((tall ? 100 : 78) * s) + dt;
  const stacksTop = Math.round((tall ? 296 : 296) * s) + dt;
  const cardW = Math.round((tall ? 220 : 200) * s);
  const cardH = Math.round((tall ? 280 : 284) * s);

  return (
    <MainRegion testID="download-view" style={styles.root}>
      {!p.useAppBackground && <Glow />}
      {politeLiveRegion}
      {alertLiveRegion}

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
          <ScreenHeading
            level={1}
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
          </ScreenHeading>
        ) : (
          <ScreenHeading
            level={1}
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
          </ScreenHeading>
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
            paperColor={c.paper}
            paperInkColor={c.paperInk}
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
          text={p.status === 'done' ? '开始' : p.status === 'downloading' ? '下载中' : '未完成'}
          accessibilityLabel={p.status === 'done' ? '开始阅读' : '等待下载完成'}
          disabled={p.status !== 'done'}
          size={Math.round(112 * s)}
          fontSize={Math.round(24 * s)}
          onPress={p.onEnter}
        />
      </View>

      {p.tip ? <Toast text={p.tip} bottom={120 + db} onPress={p.onDismissTip} /> : null}
      <AdminNoticeBanner visible={Boolean(p.adminNotice)} />
    </MainRegion>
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
  thumbFrame: {
    borderRadius: 6,
    overflow: 'hidden',
  },
  clipMask: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    borderBottomLeftRadius: 6,
    borderBottomRightRadius: 6,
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
