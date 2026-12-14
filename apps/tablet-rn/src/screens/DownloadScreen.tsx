import { ActionPressable } from '../components/ActionPressable';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useContext, useEffect, useMemo } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { readerCacheProgress } from '../data/readerCacheProgress';
import { useAppReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeContext';
import { FONT, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { LEADING, SPACE, TYPE_SCALE, COLORS, alpha as designAlpha, dur } from '../theme/design';
import { DESIGN_TRANSITION_EXTRA, easingSpec } from '../theme/designEasing';
import { designAnimation, designTransition } from '../theme/designAnimation';
import { designGlowFromRule } from '../theme/designEquivalents';
import { DesignGlowLayer } from '../components/DesignOverlayLayers';
import { MotionView } from '../theme/cssMotion';
import { APP_COLORS } from '../theme/appColors';

interface TrackCat {
  key: string;
  label: string;
  pct: number;
  done: number;
  total: number;
  broken?: boolean;
}

const DEFAULT_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

function formatMb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/** 每一叠只表示对应分类的本机缓存进度。用抽象纸张代替封面，防止在授权前显示任何内容。 */
function ManuscriptPreview({
  swept,
  progress,
  reducedMotion,
}: {
  swept: boolean;
  progress: number;
  reducedMotion: boolean;
}) {
  const palette = useTheme();
  // 设计稿 `#t2s3.done .paper::after { animation: t2_sweep 1.2s cubic-bezier(.2,.8,.2,1) forwards }`：
  //  0%{transform:translateX(-120%) skewX(-18deg);opacity:0} 20%{opacity:1} 80%{opacity:1}
  //  100%{transform:translateX(220%) skewX(-18deg);opacity:0}
  // 关键帧原文直接搬（translateX 的百分比与 skewX 都是 RN 能表达的），
  // 原来手写的进度值 × 像素宽度已经不需要了，扫光层宽度由跳变改为 follow 自身宽度。
  const sweepMotion = useMemo(
    () =>
      swept && !reducedMotion
        ? designAnimation('t2_sweep', '#t2s3.done .paper::after', { reducedMotion })
        : null,
    [reducedMotion, swept],
  );

  const ink = palette.paperInk;

  return (
    <View
      style={[
        styles.paper,
        {
          backgroundColor: palette.high,
          borderColor: Platform.OS === 'web' ? 'transparent' : designAlpha(palette.ink, 0.08),
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: `0 32px 64px -26px ${designAlpha(APP_COLORS.black, 0.78)}, 0 0 0 1px ${designAlpha(palette.ink, 0.08)}`,
            } as unknown as Record<string, unknown>)
          : {},
      ]}
    >
      <View style={[styles.ln, { backgroundColor: designAlpha(palette.ink, .06) }]} />
      <View style={[styles.paperTint, { backgroundColor: palette.paper, height: `${progress}%` }]} />
      <View style={styles.ln}>
        <View style={[styles.lnHead, { backgroundColor: designAlpha(ink, .34) }]} />
        {[100, 92, 82, 98, 68].map((width) => (
          <View key={width} style={[styles.lnBar, { backgroundColor: designAlpha(ink,.16), width: `${width}%` }]} />
        ))}
      </View>

      <MotionView pointerEvents="none" style={[styles.sweepWrap, { opacity: swept ? 1 : 0 }, sweepMotion ?? null]}>
        <LinearGradient
          colors={[
            'transparent',
            designAlpha(palette.brass, 0.34),
            'transparent',
          ]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </MotionView>
    </View>
  );
}

/**
 * 保留空间不足、重检和断点续传逻辑。正常进度以四叠材料并列，窄屏自然换行。
 */
export function DownloadScreen() {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const insets = useContext(SafeAreaInsetsContext) ?? DEFAULT_INSETS;
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < winH;
  const isWeb = Platform?.OS === 'web';

  const cache = app.readerCache;
  const categories = readerCacheProgress(cache.authorizedPaths, cache.readyPaths);
  const totalBytes = app.downloadTotalBytes;
  const downloadedBytes = cache.usedBytes;
  const shortage = app.downloadSpaceShortage;
  const realDisconnected =
    !app.online || (!cache.busy && (app.downloadFailed || cache.lastError !== null));

  // 真实状态驱动的三种缓存界面：空间不足 → 断线 → 正常进度
  const mode: 'progress' | 'shortage' | 'offline' = shortage
    ? 'shortage'
    : realDisconnected
      ? 'offline'
      : 'progress';

  const isComplete = cache.complete && (!shortage || shortage.availableBytes >= shortage.requiredBytes);
  const displayPct = app.downloadPercent;
  const downloadedMb = Math.round(downloadedBytes / (1024 * 1024));

  // 空间不足：有缺口时是 short；清理后重检期间 checking；差额补上后 ok/done
  const shortageState: 'short' | 'checking' | 'ok' | 'done' = shortage
    ? shortage.availableBytes >= shortage.requiredBytes
      ? isComplete
        ? 'done'
        : 'ok'
      : cache.busy
        ? 'checking'
        : 'short'
    : isComplete
      ? 'done'
      : 'ok';
  const shortageSavePct = displayPct;

  // 设计稿 t2s3/t2s4 的容量条与圆点都用「主题 ink/brass + 固定百分比」：日夜只换主题色本身，不换透明度。
  const themeInk = palette.ink;
  const themeBrass = palette.brass;

  const handleRecheckShortage = () => {
    playSfx('tap');
    void app.restartReaderDownload();
  };

  const handleRetryOffline = () => {
    playSfx('tap');
    void app.restartReaderDownload();
  };

  // 设计稿 `#t2s5 .status .arc svg { animation: t2_spin 1.1s linear infinite }`
  // （离线等待细弧整圈旋转，原文 `to{transform:rotate(360deg)}`）。
  const spinArcStyle = designAnimation('t2_spin', '#t2s5 .status .arc svg', { reducedMotion });
  // 设计稿 `#t2s4 .need .over { animation: t2_warnpulse 1.8s ease-in-out infinite }`：
  //  0%,100%{opacity:.78;box-shadow:0 0 0 0 warn35%} 50%{opacity:1;box-shadow:0 0 18px 2px warn55%}
  // opacity 走设计稿关键帧；`box-shadow` 按裁决第 2 条用「常驻辉光层 + 透明度」等效。
  const overPulseStyle = designAnimation('t2_warnpulse', '#t2s4 .need .over', { reducedMotion });
  const overGlowStyle = designGlowFromRule('t2_warnpulse', 0.55, { reducedMotion });

  // 设计稿里 t2s3/t2s4/t2s5 的进度条都是「宽度过渡」：
  //   .cat .trk i { width .35s cubic-bezier(.2,.8,.2,1) }
  //   .sbar i     { width .25s linear }
  //   .avail      { width .75s cubic-bezier(.3,1.2,.4,1) }
  //   .mainbar .solid { width .4s cubic-bezier(.2,.8,.2,1) }
  const catBarMotion = designTransition(['width'], {
    duration: dur('common.settle350'),
    timingFunction: [easingSpec('common.settle350')],
    reducedMotion,
  });
  const savingBarMotion = designTransition(['width'], {
    duration: DESIGN_TRANSITION_EXTRA.savingStepWidth.duration,
    timingFunction: [DESIGN_TRANSITION_EXTRA.savingStepWidth.timingFunction],
    reducedMotion,
  });
  const availBarMotion = designTransition(['width'], {
    duration: DESIGN_TRANSITION_EXTRA.capAvailWidth.duration,
    timingFunction: [DESIGN_TRANSITION_EXTRA.capAvailWidth.timingFunction],
    reducedMotion,
  });
  const mainBarMotion = designTransition(['width'], {
    duration: dur('common.settle400'),
    timingFunction: [easingSpec('common.settle400')],
    reducedMotion,
  });

  const catList: TrackCat[] = [
    {
      key: 'role',
      label: '角色本',
      pct: categories.role.total > 0 ? Math.round((categories.role.ready / categories.role.total) * 100) : 0,
      done: categories.role.ready,
      total: categories.role.total,
    },
    {
      key: 'handbook',
      label: '流程手册',
      pct: categories.handbook.total > 0 ? Math.round((categories.handbook.ready / categories.handbook.total) * 100) : 0,
      done: categories.handbook.ready,
      total: categories.handbook.total,
      broken: mode === 'offline' && categories.handbook.ready < categories.handbook.total,
    },
    {
      key: 'truth',
      label: '真相复盘',
      pct: categories.truth.total > 0 ? Math.round((categories.truth.ready / categories.truth.total) * 100) : 0,
      done: categories.truth.ready,
      total: categories.truth.total,
      broken: mode === 'offline' && categories.truth.ready < categories.truth.total,
    },
    {
      key: 'cards',
      label: '线索卡',
      pct: categories.cards.total > 0 ? Math.round((categories.cards.ready / categories.cards.total) * 100) : 0,
      done: categories.cards.ready,
      total: categories.cards.total,
      broken: mode === 'offline' && categories.cards.ready < categories.cards.total,
    },
  ];

  const topPad = insets.top > 0 ? insets.top + 14 : 0;
  const sideLeft = Math.max(36, insets.left + 20);
  const sideRight = Math.max(36, insets.right + 20);
  const bottomPad = insets.bottom > 0 ? insets.bottom + 12 : 0;
  const safeW = winW - sideLeft - sideRight;
  const columns = isPortrait || safeW < 760 ? 2 : 4;
  const stackWidth = Math.max(100, Math.min(196, Math.floor((safeW - SPACE[6] * (columns - 1)) / columns)));

  const shortageOk = shortageState === 'ok' || shortageState === 'done';
  const availMb = shortage
    ? Math.max(1, Math.round(shortage.availableBytes / (1024 * 1024)))
    : shortageOk
      ? 120
      : 38;
  const needMb = shortage
    ? Math.max(1, Math.round(shortage.requiredBytes / (1024 * 1024)))
    : 84;
  const gapMb = Math.max(0, needMb - availMb);

  return (
    <ScrollView
      testID="download-root"
      style={styles.root}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        flexGrow: 1, justifyContent: 'center', alignItems: 'center',
        paddingTop: topPad + SPACE[6], paddingLeft: sideLeft, paddingRight: sideRight,
      }}
    >
      <View
        testID="download-panel"
        style={{
          width: '100%', maxWidth: mode === 'progress' ? stackWidth * columns + SPACE[6] * (columns - 1) : 640,
          paddingBottom: bottomPad + SPACE[6],
        }}
      >
        {mode === 'progress' ? (
          <>
            <Text style={[styles.ttl, { color: palette.ink, fontFamily: FONT.serif }]}>
              {isComplete ? '都存好了' : '把剧本存到这台平板'}
            </Text>
            <Text
              style={[
                styles.sub,
                { color: isComplete ? palette.ink2 : palette.ink3, fontFamily: FONT.sans },
              ]}
            >
              {isComplete ? '断网也能看角色本、手册、真相和线索' : '存好后断网也能翻看全部材料'}
            </Text>

            <View style={styles.pctRow}>
                <Text style={[styles.pctBig, { color: palette.ink, fontFamily: FONT.serif }, FONT.tabularNums]}>
                  {displayPct}
                  <Text style={[styles.pctUnit, { color: palette.ink2 }]}>%</Text>
                </Text>
                {totalBytes > 0 ? <Text style={[styles.mbText, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
                  {`${formatMb(downloadedBytes).replace(' MB', '')} / ${formatMb(totalBytes)}`}
                </Text> : null}
            </View>

            <View style={styles.stacks}>
              {catList.map((c) => {
                const complete = c.total > 0 && c.done >= c.total;
                const progress = Math.max(0, Math.min(100, c.pct));
                return (
                  <View key={c.key} style={{ width: stackWidth, gap: SPACE[3] }}
                    accessible accessibilityRole="progressbar"
                    accessibilityLabel={c.label}
                    accessibilityValue={{ text: c.done + ' / ' + c.total }}>
                    <View style={[styles.stackShadow, { backgroundColor: palette.line }]} />
                    <ManuscriptPreview swept={complete} progress={progress} reducedMotion={reducedMotion} />
                    <View style={{ gap: SPACE[1] }}>
                      <Text style={{ color: complete ? palette.ink : palette.ink2, fontSize: TYPE_SCALE.prose, fontFamily: FONT.serif }}>
                        {c.label}
                      </Text>
                      <Text style={[FONT.tabularNums, { color: palette.ink2, fontSize: TYPE_SCALE.body }]}>{c.done} / {c.total}</Text>
                    </View>
                    <View style={[styles.trk, { backgroundColor: designAlpha(themeInk, .12) }]}>
                      <MotionView style={[styles.trkFill, { width: `${progress}%`, backgroundColor: palette.brass }, catBarMotion ?? null]} />
                    </View>
                  </View>
                );
              })}
            </View>

            <View style={styles.actionsRow}>
              <ActionPressable
                testID="download-skip-btn"
                accessibilityRole="button"
                accessibilityLabel={isComplete ? '开始阅读' : '先进去看'}
                onPress={() => {
                  playSfx('tap');
                  app.skipDownload();
                }}
                style={
                  isComplete
                    ? [
                        styles.ctaBtn,
                        { backgroundColor: palette.brass },
                        isWeb
                          ? ({
                              boxShadow: `0 6px 20px -6px ${designAlpha(palette.isDark ? COLORS.night.brass : COLORS.day.brass, 0.7)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                            } as unknown as Record<string, unknown>)
                          : {},
                      ]
                    : undefined
                }
              >
                {isComplete ? (
                  <Text style={[styles.ctaBtnText, { color: palette.on, fontFamily: FONT.sans }]}>
                    开始阅读
                  </Text>
                ) : (
                  <GlassSurface borderRadius={999} style={styles.ghostBtn}>
                    <Text style={[styles.ghostBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                      先进去玩
                    </Text>
                  </GlassSurface>
                )}
              </ActionPressable>
            </View>
          </>
        ) : mode === 'shortage' ? (
          <>
            <Text style={[styles.ttl, { color: palette.ink, fontFamily: FONT.disp }]}>
              {shortageState === 'done'
                ? '都存好了'
                : shortageOk
                  ? '空间已够，正在存入'
                  : '平板空间不够'}
            </Text>
            <Text style={[styles.shortMeta, { color: palette.ink2, fontFamily: FONT.sans }, FONT.tabularNums]}>
              可用 {availMb} MB · 需要 {needMb} MB ·{' '}
              <Text style={{ color: shortageOk ? palette.brass : palette.warn, fontWeight: '500' }}>
                {shortageOk ? '装得下' : `还差 ${gapMb} MB`}
              </Text>
            </Text>

            <GlassSurface borderRadius={20} style={styles.capBox}>
              <View style={[styles.capTrack, { backgroundColor: designAlpha(themeInk, 0.07) }]}>
                <View
                  style={[
                    styles.capUsed,
                    { backgroundColor: designAlpha(themeInk, 0.2) },
                  ]}
                >
                  <Text style={[styles.usedText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                    已用
                  </Text>
                </View>

                <MotionView
                  style={[
                    styles.capAvail,
                    {
                      width: shortageOk ? '54%' : '20%',
                      backgroundColor: shortageOk
                        ? designAlpha(themeBrass, 0.16)
                        : designAlpha(themeInk, 0.1),
                      borderRightColor: shortageOk ? palette.brass : palette.ink3,
                      borderTopRightRadius: shortageOk ? 10 : 0,
                      borderBottomRightRadius: shortageOk ? 10 : 0,
                    },
                    availBarMotion ?? null,
                  ]}
                />

                <View
                  style={[
                    styles.capNeed,
                    {
                      borderColor: shortageOk ? palette.brass : palette.warn,
                      borderStyle: shortageOk ? 'solid' : 'dashed',
                    },
                    Platform.OS === 'web' && shortageOk
                      ? ({
                          boxShadow: `0 0 22px -6px ${designAlpha(themeBrass, 0.55)}`,
                        } as unknown as Record<string, unknown>)
                      : null,
                  ]}
                >
                  {!shortageOk ? (
                    <View style={styles.capOverWrap}>
                      <MotionView
                        style={[
                          styles.capOver,
                          { backgroundColor: `${palette.warn}55` },
                          overPulseStyle,
                        ]}
                      />
                      <DesignGlowLayer
                        animation={overGlowStyle}
                        color={`${palette.warn}8C`}
                        borderRadius={4}
                        spread={2}
                      />
                    </View>
                  ) : null}
                  {shortageOk && shortageSavePct > 0 ? (
                    <MotionView
                      style={[styles.capNeedFill, { width: `${shortageSavePct}%` }, savingBarMotion ?? null]}
                    >
                      <LinearGradient
                        colors={[`${palette.brass}8C`, palette.brass]}
                        start={{ x: 0, y: 0.5 }}
                        end={{ x: 1, y: 0.5 }}
                        style={StyleSheet.absoluteFill}
                      />
                    </MotionView>
                  ) : null}
                </View>
              </View>

              <View style={styles.capLegend}>
                <Text style={[styles.legendText, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
                  剩余 {availMb} MB
                </Text>
                <Text
                  style={[
                    styles.legendText,
                    { color: shortageOk ? palette.brass : palette.warn, fontFamily: FONT.sans },
                    FONT.tabularNums,
                  ]}
                >
                  需要 {needMb} MB
                </Text>
              </View>
            </GlassSurface>

            <View style={styles.savingWrap}>
                <View style={styles.savingRow}>
                  <Text style={[styles.savingLbl, { color: palette.ink2, fontFamily: FONT.sans }]}>
                    {shortageState === 'done' ? '已全部存入' : '剧本下载进度'}
                  </Text>
                  <Text style={[styles.savingLbl, { color: palette.ink2, fontFamily: FONT.sans }, FONT.tabularNums]}>
                    {shortageSavePct}%
                  </Text>
                </View>
                <View style={[styles.savingTrack, { backgroundColor: designAlpha(themeInk, 0.12) }]}>
                  <MotionView
                    style={[
                      styles.savingFill,
                      { width: `${shortageSavePct}%`, backgroundColor: palette.brass },
                      savingBarMotion ?? null,
                    ]}
                  />
                </View>
              </View>

            <View style={styles.actionsRow}>
              <ActionPressable
                testID="download-recheck-btn"
                accessibilityRole="button"
                accessibilityLabel={
                  shortageState === 'checking'
                    ? '检查中'
                    : shortageState === 'ok'
                      ? '正在存入'
                      : shortageState === 'done'
                        ? '都存好了'
                        : '清理后重新检查'
                }
                onPress={handleRecheckShortage}
                style={[
                  styles.ctaBtn,
                  { backgroundColor: palette.brass },
                  isWeb
                    ? ({
                        boxShadow: `0 6px 20px -6px ${designAlpha(palette.isDark ? COLORS.night.brass : COLORS.day.brass, 0.7)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                      } as unknown as Record<string, unknown>)
                    : {},
                ]}
              >
                <Text style={[styles.ctaBtnText, { color: palette.on, fontFamily: FONT.sans }]}>
                  {shortageState === 'checking'
                    ? '检查中…'
                    : shortageState === 'ok'
                      ? '正在存入'
                      : shortageState === 'done'
                        ? '都存好了'
                        : '清理后重新检查'}
                </Text>
              </ActionPressable>

              <ActionPressable
                testID="download-skip-btn"
                accessibilityRole="button"
                accessibilityLabel="先进去玩"
                onPress={() => {
                  playSfx('tap');
                  app.skipDownload();
                }}
              >
                {/* 设计稿 `.stage .ghost`：999 圆角 + ink 16% 细描边，无玻璃投影/模糊。 */}
                <View style={[styles.ghostBtn, { borderColor: designAlpha(themeInk, 0.16) }]}>
                  <Text style={[styles.ghostBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                    先进去玩
                  </Text>
                </View>
              </ActionPressable>
            </View>
          </>
        ) : (
          <>
            {/* t2s5: 离线断点续传 */}
            <View
              style={[
                styles.statusBadge,
                {
                  borderColor: app.online ? palette.brass : palette.inkFaint,
                  backgroundColor: app.online
                    ? palette.isDark
                      ? designAlpha(COLORS.night.brass, 0.12)
                      : designAlpha(COLORS.night.accent, 0.10)
                    : palette.inkFaint,
                },
              ]}
            >
              {app.online ? (
                <View style={[styles.goldDot, { backgroundColor: palette.brass }]} />
              ) : (
                <MotionView style={[styles.arcBox, spinArcStyle ?? null]}>
                  <Svg width={14} height={14} viewBox="0 0 16 16">
                    <Circle
                      cx={8}
                      cy={8}
                      r={6}
                      fill="none"
                      stroke={palette.warn}
                      strokeWidth={2.2}
                      strokeLinecap="round"
                      strokeDasharray="26 14"
                    />
                  </Svg>
                </MotionView>
              )}
              <Text
                style={[
                  styles.statusText,
                  { color: app.online ? palette.ink : palette.ink2, fontFamily: FONT.sans },
                ]}
              >
                {app.online ? '已重新连上' : '连上后接着下'}
              </Text>
            </View>

            <Text style={[styles.ttl, { color: palette.ink, fontFamily: FONT.disp }]}>
              {app.online ? '已连上，接着存' : '和电脑断开了'}
            </Text>

            <View style={[styles.pctRow, { marginTop: SPACE[6] }]}>
              <Text style={[styles.pctBig, { color: palette.ink, fontFamily: FONT.serif }, FONT.tabularNums]}>
                {displayPct}
                <Text style={[styles.pctUnit, { color: palette.ink2 }]}>%</Text>
              </Text>
              <Text style={[styles.mbText, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
                {totalBytes > 0 ? downloadedMb + ' / ' + Math.max(1, Math.round(totalBytes / (1024 * 1024))) + ' MB 已存好' : cache.ready + ' / ' + cache.total + ' 项已存好'}
              </Text>
            </View>

            {/* 断点主进度条：已下实线 + 断线虚线 */}
            <View style={styles.mainBreakRow}>
              <MotionView
                style={[
                  styles.mainSolid,
                  {
                    width: `${displayPct}%`,
                    backgroundColor: app.online ? palette.brass : palette.ink3,
                  },
                  mainBarMotion ?? null,
                ]}
              />
              <View
                style={[
                  styles.mainDash,
                  {
                    borderColor: app.online ? palette.inkFaint : `${palette.warn}A6`,
                  },
                ]}
              />
            </View>

            <View style={[styles.catsGrid, { gap: SPACE[4], marginTop: 0, marginBottom: 32 }]}>
              {catList.map((c) => {
                const ok = !c.broken && c.pct >= 100;
                return (
                  <View key={c.key} style={[styles.catRow, { gap: SPACE[4] }]}>
                    <Text style={[styles.catLbl, { color: palette.ink2, fontFamily: FONT.sans, fontSize: 14, lineHeight: 22.4 }]}>
                      {c.label}
                    </Text>
                    <View style={styles.breakTrk}>
                      <MotionView
                        style={[
                          styles.breakSolid,
                          {
                            width: `${c.pct}%`,
                            backgroundColor:
                              ok || app.online ? palette.brass : palette.ink3,
                          },
                          catBarMotion ?? null,
                        ]}
                      />
                      {c.broken ? (
                        <View
                          style={[
                            styles.breakDash,
                            {
                              borderColor: app.online
                                ? palette.inkFaint
                                : `${palette.warn}A6`,
                            },
                          ]}
                        />
                      ) : null}
                    </View>
                    {c.broken ? (
                      <Text
                        style={[
                          styles.catFrac,
                          { color: palette.ink3, fontFamily: FONT.sans },
                          FONT.tabularNums,
                        ]}
                      >
                        {`${c.done}/${c.total}`}
                      </Text>
                    ) : (
                      <View style={styles.catRight}>
                        <View
                          style={[
                            styles.goldDot,
                            { backgroundColor: palette.brass },
                            isWeb ? ({ boxShadow: `0 0 10px ${designAlpha(themeBrass, 0.7)}` } as unknown as Record<string, unknown>) : {},
                          ]}
                        />
                      </View>
                    )}
                  </View>
                );
              })}
            </View>

            <View style={styles.actionsRow}>
              <ActionPressable
                testID="download-retry-btn"
                accessibilityRole="button"
                accessibilityLabel={app.online ? (displayPct >= 60 ? '继续存入' : '续传中') : '重试'}
                onPress={handleRetryOffline}
                style={[
                  styles.ctaBtn,
                  { backgroundColor: palette.brass },
                  isWeb
                    ? ({
                        boxShadow: `0 6px 20px -6px ${designAlpha(palette.isDark ? COLORS.night.brass : COLORS.day.brass, 0.7)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.35)}`,
                      } as unknown as Record<string, unknown>)
                    : {},
                ]}
              >
                <Text style={[styles.ctaBtnText, { color: palette.on, fontFamily: FONT.sans }]}>
                  {app.online ? (displayPct >= 60 ? '继续存入' : '续传中') : '重试'}
                </Text>
              </ActionPressable>

              <ActionPressable
                testID="download-skip-btn"
                accessibilityRole="button"
                accessibilityLabel="先进去玩"
                onPress={() => {
                  playSfx('tap');
                  app.skipDownload();
                }}
              >
                <GlassSurface borderRadius={999} style={styles.ghostBtn}>
                  <Text style={[styles.ghostBtnText, { color: palette.ink2, fontFamily: FONT.sans }]}>
                    先进去玩
                  </Text>
                </GlassSurface>
              </ActionPressable>
            </View>
          </>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  stacks: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center',
    gap: SPACE[6], marginVertical: SPACE[6],
  },
  stackShadow: {
    position: 'absolute', top: -SPACE[1], left: SPACE[1], right: SPACE[1],
    height: SPACE[6], opacity: .46, borderRadius: SHAPE.sm,
  },
  paperTint: {
    position: 'absolute', bottom: 0, left: 0, right: 0,
  },
  paper: {
    width: '100%',
    aspectRatio: .75,
    borderRadius: SHAPE.sm,
    borderWidth: Platform.OS === 'web' ? 0 : 1,
    overflow: 'hidden',
    position: 'relative',
  },
  ln: {
    position: 'absolute',
    top: '15%',
    bottom: '15%',
    left: '12%',
    right: '12%',
  },
  lnHead: {
    width: '28%',
    height: '8%',
    borderRadius: SPACE[1],
    marginBottom: '18%',
  },
  lnBar: {
    height: '3%',
    borderRadius: SPACE[1],
    marginBottom: '8%',
  },
  sweepWrap: {
    position: 'absolute',
    top: -60,
    bottom: -60,
    left: 0,
    width: 176,
  },
  ttl: {
    fontSize: TYPE_SCALE.title,
    lineHeight: 44,
    letterSpacing: 1,
    fontWeight: '600',
  },
  sub: {
    marginTop: 8,
    fontSize: TYPE_SCALE.prose,
    lineHeight: LEADING.body,
  },
  pctRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACE[3],
    marginTop: SPACE[6],
    marginBottom: 12,
  },
  pctBig: {
    fontWeight: '500',
    fontSize: TYPE_SCALE.display * 2,
    lineHeight: 96,
  },
  pctUnit: {
    fontSize: 24,
    lineHeight: 24,
    fontWeight: '300',
    marginLeft: 4,
  },
  mbText: {
    fontSize: TYPE_SCALE.body,
    lineHeight: LEADING.control,
  },
  catsGrid: {
    gap: SPACE[4],
    // 设计稿 `.pctrow{margin:26px 0 12px}` 与 `.cats{margin:28px 0 38px}` 相邻边距塌陷为 28，
    // RN 不塌陷，故此处补 28-12。
    marginTop: 16,
    marginBottom: 40,
  },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  catLbl: {
    width: 88,
    fontSize: 15,
    lineHeight: 24,
  },
  trk: {
    width: '100%',
    height: SPACE[1],
    borderRadius: 3,
    overflow: 'hidden',
  },
  trkFill: {
    height: '100%',
    borderRadius: 3,
  },
  // 设计稿 `#t2s5 .cat{grid-template-columns:88px 1fr 44px}`：右侧那个 44px 列。
  catRight: {
    width: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  catDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: SPACE[4],
  },
  ctaBtn: {
    height: 48,
    paddingHorizontal: SPACE[6],
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaBtnText: {
    fontSize: 15,
    fontWeight: '600',
  },
  ghostBtn: {
    height: 48,
    paddingHorizontal: SPACE[6],
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ghostBtnText: {
    fontSize: 15,
  },
  shortMeta: {
    marginTop: SPACE[2],
    marginBottom: 32,
    fontSize: 15,
    lineHeight: 24,
  },
  capBox: {
    paddingVertical: SPACE[6],
    paddingHorizontal: 24,
    marginBottom: 28,
  },
  capTrack: {
    height: 40,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  capUsed: {
    width: '38%',
    height: '100%',
    borderTopLeftRadius: 10,
    borderBottomLeftRadius: 10,
    justifyContent: 'center',
    paddingLeft: 12,
  },
  usedText: {
    fontSize: 12,
  },
  capAvail: {
    height: '100%',
    borderRightWidth: 1.5,
    borderRightColor: designAlpha(APP_COLORS.white, 0.3),
    borderStyle: 'dashed',
  },
  capNeed: {
    position: 'absolute',
    left: '38%',
    top: -5,
    bottom: -5,
    width: '44%',
    borderRadius: 11,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  capOverWrap: {
    position: 'relative',
    flex: 1,
  },
  capOver: {
    position: 'absolute',
    right: 0,
    top: 1,
    bottom: 1,
    width: '54.5%',
    borderTopRightRadius: 9,
    borderBottomRightRadius: 9,
  },
  capNeedFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 9,
  },
  capLegend: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  legendText: {
    fontSize: 13,
    lineHeight: 20.8,
  },
  savingWrap: {
    height: 48,
    marginBottom: 24,
  },
  savingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: SPACE[2],
  },
  savingLbl: {
    fontSize: 14,
    lineHeight: 22.4,
  },
  savingTrack: {
    height: 3,
    borderRadius: 3,
    overflow: 'hidden',
  },
  savingFill: {
    height: '100%',
  },
  statusBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
    paddingVertical: SPACE[2],
    paddingHorizontal: SPACE[4],
    borderRadius: 999,
    borderWidth: 1,
    marginBottom: 20,
  },
  arcBox: {
    width: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goldDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  statusText: {
    fontSize: 13,
    lineHeight: 20.8,
  },
  mainBreakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 6,
    marginBottom: 28,
  },
  mainSolid: {
    height: 4,
    borderRadius: 4,
  },
  mainDash: {
    flex: 1,
    height: 0,
    borderTopWidth: 2,
    borderStyle: 'dashed',
    marginLeft: 4,
  },
  breakTrk: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 4,
  },
  breakSolid: {
    height: 3,
    borderRadius: 3,
  },
  breakDash: {
    flex: 1,
    height: 0,
    borderTopWidth: 1.5,
    borderStyle: 'dashed',
    marginLeft: 3,
  },
  catFrac: {
    width: 44,
    textAlign: 'right',
    fontSize: 12,
  },
});
