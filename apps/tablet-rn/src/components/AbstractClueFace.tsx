import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ClueCard } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { SPACE, COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { formatClueCoverNumber, resolveClueGroupLabel } from '../utils/clueIndex';

/**
 * 无外部卡图资源时的线框/文字牌面绘制，供线索墙（轮播、网格）与全屏看卡共用：
 * - 正面（轮播/全屏）：米白线框原稿纸面（对齐 sG / t5s1 / t5s2 / t5s5 / t5s6）
 * - 正面（网格 compact）：左上组别编号 + 名称 + 底部线框
 * - 背面：深酒红渐变双细框 + 居中分组编号、卡名与摘要线条
 * - 单面卡弹回背面（singleSideBack）：极简细框居中「单 面」
 */
export function AbstractClueFace({
  card,
  back,
  coverNumber,
  compact = false,
  fullscreen = false,
  wireframeBack = false,
  singleSideBack = false,
  highlightQuery = '',
  gridVariant = 'grid',
  artVariant = 'wall',
}: {
  card: ClueCard;
  back: boolean;
  /** 组内唯一展示序号（缺省时回退到 card.sourceOrder） */
  coverNumber?: number;
  compact?: boolean;
  fullscreen?: boolean;
  /** 轮播侧翼卡或网格卡套用暗色卡面时仍保持线框/左上排版（对照 sG / t5s3 / t5s4 / t5s5） */
  wireframeBack?: boolean;
  singleSideBack?: boolean;
  highlightQuery?: string;
  /**
   * compact（网格）卡面的两组设计稿原文：设计稿自身前后不一致，只能按场景取一组。
   * - `grid`：`#t5s4 .gface.f{padding:18px 20px}` + `h4{21px/1.2;margin:6px 0 12px}` + `.lines{gap:8px}` + 第二条 70%
   * - `search`：`#t5s3 .scard{padding:20px 22px}` + `h4{22px/1.2;margin:8px 0 14px}` + `.lines{gap:9px}` + 第二条 74%
   */
  gridVariant?: 'grid' | 'search';
  /**
   * 轮播大卡的两组设计稿原文（与 gridVariant 同理，设计稿自身前后不一致）：
   * - `arrival`：`#sG .pg .art{border-color: paperInk 70%}` + `i.h{width:34%}`（frags/b1tab.html:75-77）
   * - `wall`：`#t5s1..#t5s6 .pg .art{border-color: paperInk 65%}` + `i.h{width:36%}`（LocalDM…html:3579-3581）
   */
  artVariant?: 'arrival' | 'wall';
}) {
  const palette = useTheme();
  // 设计稿 compact 卡面的两组原文（见 gridVariant 注释）；背面同理：
  // `#t5s3 .scard{padding:20px 22px}`、背面线条色 ink 14%；`#t5s4 .gface{padding:18px 20px}`、背面线条色 ink 12%（颜色由 designAlpha 合成）。
  const gridSearch = gridVariant === 'search';
  const backSearch = gridSearch;
  const gridPadX = gridSearch ? 22 : 20;
  const gridPadY = gridSearch ? 20 : 18;
  const backPadX = backSearch ? 22 : 20;
  const backPadY = backSearch ? 20 : 18;
  const gridLine2 = gridSearch ? '74%' : '70%';
  const orderText = formatClueCoverNumber(coverNumber ?? card.sourceOrder ?? 1);
  const cleanGroupLabel = card.groupName
    ? resolveClueGroupLabel(card.groupName, undefined, card.groupDisplayName)
    : '线索卡';
  const eyeline = `${cleanGroupLabel} · ${orderText}`;
  const term = highlightQuery.trim();
  const renderHighlightedTitle = () => {
    if (!term) return card.displayName;
    const idx = card.displayName.toLowerCase().indexOf(term.toLowerCase());
    if (idx < 0) return card.displayName;
    const before = card.displayName.slice(0, idx);
    const match = card.displayName.slice(idx, idx + term.length);
    const after = card.displayName.slice(idx + term.length);
    return (
      <>
        {before}
        <Text style={{ color: palette.brass }}>{match}</Text>
        {after}
      </>
    );
  };

  if (singleSideBack) {
    return (
      <View
        style={[
          StyleSheet.absoluteFill,
          styles.centerBox,
          { backgroundColor: palette.panel },
        ]}
      >
        <View
          style={[
            styles.singleSideFrame,
            { borderColor: designAlpha(palette.ink, 0.16) },
          ]}
        >
          <Text style={[styles.singleSideText, { color: palette.ink3, fontFamily: FONT.sans }]}>单  面</Text>
        </View>
      </View>
    );
  }

  if (back) {
    if (wireframeBack && compact) {
      return (
        <LinearGradient
          colors={[APP_COLORS.nightHigh, APP_COLORS.nightBg]}
          start={{ x: 0.15, y: 0 }}
          end={{ x: 0.85, y: 1 }}
          style={[StyleSheet.absoluteFill, styles.centerBox]}
        >
          <View
            testID={`abstract-back-${card.cardId}`}
            style={[styles.backCoverBody, { paddingHorizontal: backPadX, paddingVertical: backPadY, gap: SPACE[1] }]}
          >
            <Text
              testID={`abstract-back-number-${card.cardId}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
              ellipsizeMode="clip"
              style={[styles.backNumberSm, { fontFamily: FONT.serif }, FONT.tabularNums]}
            >
              {orderText}
            </Text>
            <Text
              testID={`abstract-back-group-${card.cardId}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
              ellipsizeMode="tail"
              style={[styles.backGroupSm, { fontFamily: FONT.sans }]}
            >
              {cleanGroupLabel}
            </Text>
          </View>
        </LinearGradient>
      );
    }
    if (wireframeBack) {
      return (
        <LinearGradient
          colors={[APP_COLORS.nightHigh, APP_COLORS.nightBg]}
          start={{ x: 0.15, y: 0 }}
          end={{ x: 0.85, y: 1 }}
          style={StyleSheet.absoluteFill}
        >
          <View
            style={{
              position: 'absolute',
              top: 16,
              left: 16,
              right: 16,
              bottom: 16,
              borderRadius: 4,
              borderWidth: 1.5,
              borderColor: designAlpha(COLORS.night.ink, 0.14),
              paddingHorizontal: SPACE[6],
              paddingVertical: SPACE[6],
            }}
          >
            <View style={{ width: '18%', height: 7, borderRadius: 4, backgroundColor: designAlpha(COLORS.night.ink, 0.10) }} />
            <View style={{ width: '36%', height: 36, borderRadius: 4, backgroundColor: designAlpha(COLORS.night.ink, 0.10), marginTop: 16, marginBottom: SPACE[6] }} />
            <View style={{ width: '100%', height: 8, borderRadius: 4, backgroundColor: designAlpha(COLORS.night.ink, 0.10), marginBottom: 12 }} />
            <View style={{ width: '100%', height: 8, borderRadius: 4, backgroundColor: designAlpha(COLORS.night.ink, 0.10), marginBottom: 12 }} />
            <View style={{ width: '100%', height: 8, borderRadius: 4, backgroundColor: designAlpha(COLORS.night.ink, 0.10), marginBottom: 12 }} />
            <View style={{ width: '70%', height: 8, borderRadius: 4, backgroundColor: designAlpha(COLORS.night.ink, 0.10) }} />
          </View>
        </LinearGradient>
      );
    }
    return (
      <LinearGradient
        colors={[APP_COLORS.nightHigh, APP_COLORS.nightBg]}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 1 }}
        style={[StyleSheet.absoluteFill, styles.centerBox]}
      >
        {compact ? (
          <View
            testID={`abstract-back-${card.cardId}`}
            style={[styles.backCoverBody, { paddingHorizontal: backPadX, paddingVertical: backPadY, gap: SPACE[1] }]}
          >
            <Text
              testID={`abstract-back-number-${card.cardId}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
              ellipsizeMode="clip"
              style={[styles.backNumberSm, { fontFamily: FONT.serif }, FONT.tabularNums]}
            >
              {orderText}
            </Text>
            <Text
              testID={`abstract-back-group-${card.cardId}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
              ellipsizeMode="tail"
              style={[styles.backGroupSm, { fontFamily: FONT.sans }]}
            >
              {cleanGroupLabel}
            </Text>
          </View>
        ) : (
          <View testID={`abstract-back-${card.cardId}`} style={styles.backFrame}>
            <Text
              testID={`abstract-back-number-${card.cardId}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
              ellipsizeMode="clip"
              style={[styles.backNumber, { fontFamily: FONT.serif }, FONT.tabularNums]}
            >
              {orderText}
            </Text>
            <View style={styles.backDivider} />
            <Text
              testID={`abstract-back-group-${card.cardId}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.65}
              ellipsizeMode="tail"
              style={[styles.backGroup, { fontFamily: FONT.sans }]}
            >
              {cleanGroupLabel}
            </Text>
          </View>
        )}
      </LinearGradient>
    );
  }

  const lineInk = palette.paperInk ?? COLORS.night.paperInk;
  if (compact) {
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.paper }]}>
        <View
          style={[
            styles.gridFrontInner,
            { paddingHorizontal: gridPadX, paddingVertical: gridPadY },
          ]}
        >
          <View>
            <Text
              numberOfLines={1}
              style={[styles.gridEyeline, { color: designAlpha(lineInk, 0.6), fontFamily: FONT.sans }, FONT.tabularNums]}
            >
              {eyeline}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.gridTitle,
                gridSearch ? styles.gridTitleSearch : null,
                { color: lineInk, fontFamily: FONT.serif },
              ]}
            >
              {renderHighlightedTitle()}
            </Text>
          </View>
          <View style={[styles.gridBottomLines, gridSearch ? { gap: SPACE[2] } : null]}>
            <View style={[styles.gridLine, { width: '100%', backgroundColor: designAlpha(lineInk, 0.18) }]} />
            <View style={[styles.gridLine, { width: gridLine2, backgroundColor: designAlpha(lineInk, 0.18) }]} />
          </View>
        </View>
      </View>
    );
  }

  const artInset = fullscreen ? 24 : 16;
  const artPadX = fullscreen ? 40 : 26;
  const artPadY = fullscreen ? 34 : 22;
  const artArrival = artVariant === 'arrival';
  const kWidth = fullscreen ? '16%' : '18%';
  const kHeight = fullscreen ? 9 : 7;
  const hWidth = fullscreen ? '32%' : artArrival ? '34%' : '36%';
  const hHeight = fullscreen ? 48 : 34;
  const hTop = fullscreen ? 22 : 16;
  const hBottom = fullscreen ? 36 : 26;
  const barHeight = fullscreen ? 10 : 8;
  const barRadius = fullscreen ? 5 : 4;
  const barGap = fullscreen ? 18 : 12;

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.paper }]}>
      <View
        style={{
          position: 'absolute',
          top: artInset,
          left: artInset,
          right: artInset,
          bottom: artInset,
          borderRadius: 4,
          borderWidth: 1.5,
          borderColor: designAlpha(lineInk, artArrival ? 0.7 : 0.65),
          paddingHorizontal: artPadX,
          paddingVertical: artPadY,
        }}
      >
        <View style={{ width: kWidth, height: kHeight, borderRadius: barRadius, backgroundColor: designAlpha(lineInk, 0.22) }} />
        <View style={{ width: hWidth, height: hHeight, borderRadius: barRadius, backgroundColor: designAlpha(lineInk, 0.55), marginTop: hTop, marginBottom: hBottom }} />
        <View style={{ width: '100%', height: barHeight, borderRadius: barRadius, backgroundColor: designAlpha(lineInk, 0.22), marginBottom: barGap }} />
        <View style={{ width: '100%', height: barHeight, borderRadius: barRadius, backgroundColor: designAlpha(lineInk, 0.22), marginBottom: barGap }} />
        <View style={{ width: '100%', height: barHeight, borderRadius: barRadius, backgroundColor: designAlpha(lineInk, 0.22), marginBottom: barGap }} />
        <View style={{ width: '70%', height: barHeight, borderRadius: barRadius, backgroundColor: designAlpha(lineInk, 0.22) }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  centerBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  backFrame: {
    position: 'absolute',
    top: 16,
    left: 16,
    right: 16,
    bottom: 16,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: designAlpha(COLORS.night.ink, 0.16),
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[4],
    gap: 10,
  },
  backCoverBody: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backNumber: {
    fontSize: 40,
    lineHeight: 46,
    fontWeight: '700',
    letterSpacing: 1,
    textAlign: 'center',
    color: COLORS.night.ink,
    maxWidth: '100%',
  },
  backDivider: {
    width: '28%',
    height: 1,
    backgroundColor: designAlpha(COLORS.night.ink, 0.2),
  },
  backGroup: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    letterSpacing: 1,
    textAlign: 'center',
    color: designAlpha(COLORS.night.ink, 0.84),
    maxWidth: '100%',
  },
  backNumberSm: {
    fontSize: 24,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: 1,
    textAlign: 'center',
    color: COLORS.night.ink,
    maxWidth: '100%',
  },
  backGroupSm: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 1,
    textAlign: 'center',
    color: designAlpha(COLORS.night.ink, 0.82),
    maxWidth: '100%',
  },
  singleSideFrame: {
    position: 'absolute',
    top: 28,
    left: 28,
    right: 28,
    bottom: 28,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  singleSideText: {
    fontSize: 13,
    letterSpacing: 4.5,
  },
  gridFrontInner: {
    flex: 1,
    // 设计稿 `#t5s4 .gface{padding:18px 20px}`
    paddingHorizontal: 20,
    paddingVertical: SPACE[4],
    justifyContent: 'space-between',
  },
  gridEyeline: {
    fontSize: 11,
    lineHeight: 17.6,
    letterSpacing: 1.98,
  },
  gridTitle: {
    // 设计稿 `#t5s4 .gface.f h4{margin:6px 0 12px;font:400 21px/1.2 "Noto Serif SC",serif;letter-spacing:.08em}`
    fontSize: 21,
    lineHeight: 25.2,
    letterSpacing: 1.68,
    fontWeight: '400',
    marginTop: SPACE[2],
    marginBottom: 12,
  },
  // 设计稿 `#t5s3 .scard h4{margin:8px 0 14px;font:400 22px/1.2 ...}`
  gridTitleSearch: {
    fontSize: 22,
    lineHeight: 26.4,
    letterSpacing: 1.76,
    marginTop: 8,
    marginBottom: SPACE[4],
  },
  gridBottomLines: {
    gap: 8,
    marginTop: 'auto',
  },
  gridLine: {
    height: 6,
    borderRadius: 3,
  },
});
