import { Image, type ImageSource } from 'expo-image';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';
import { formatClueCoverNumber, resolveClueGroupLabel } from '../utils/clueIndex';
import { Icon } from './kit';
import { COVER, SHADOW, SONG, useV2 } from './theme';

/** 一张线索卡。字段和 ClueCard、cardView() 一一对应，见 src/v2/README.md。 */
export interface V2Clue {
  id: string;
  group: string;
  /** sourceOrder，从 1 数 */
  order: number;
  /** 组内唯一展示序号（缺省时使用 order）；当同组 sourceOrder 冲突或无效时由视图层分配 1..N */
  coverNumber?: number;
  /** 正面宽高比 */
  ratio: number;
  /** 背面宽高比，没有背面时同正面 */
  backRatio: number;
  hasBack: boolean;
  /** cardView(id).showBack。单面卡：false 是合着的卡背，true 是翻开后的正面；双面卡：false 正面，true 背面 */
  showBack: boolean;
  /** hasInspectedCard(id)，管「没翻开过 / 已翻开过」 */
  opened: boolean;
  /** cardView(id).seen，只由「标为已看过」改 */
  seen: boolean;
  /** 刚发来、还没看 */
  fresh: boolean;
  /** 本座私密收藏，独立于 seen */
  bookmarked?: boolean;
  /** 专属线索归属角色 ID（无归属为 null/undefined） */
  recipientRoleId?: string | null;
}
export type CardNode = React.ComponentRef<typeof View>;
export type ClueImage = (id: string, side: 'front' | 'back', size: 'thumb' | 'full') => ImageSource | null;

/** 合着的单面卡没有图可给，也不能去请求正面图。 */
export const faceSide = (clue: V2Clue, turned: boolean): 'front' | 'back' | 'cover' =>
  clue.hasBack ? (turned ? 'back' : 'front') : turned ? 'front' : 'cover';
export const faceRatio = (clue: V2Clue) => clue.hasBack && clue.showBack ? clue.backRatio : clue.ratio;

/** 卡的一面：真图，或者展示唯一序号与清洗后分组名的兜底卡背（严禁输出原始路径或正文剧透）。 */
export function ClueFace({ clue, side, image, size, height, radius, groupName, grid, autoGrow, allowRetry, onRetryInteract }: {
  clue: V2Clue; side: 'front' | 'back' | 'cover'; image: ClueImage; size: 'thumb' | 'full';
  height: number; radius: number; groupName: string; grid?: boolean; autoGrow?: boolean; allowRetry?: boolean; onRetryInteract?: () => void;
}) {
  const { s } = useV2();
  const source = side === 'cover' ? null : image(clue.id, side, size);
  const [failed, setFailed] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const uri = source?.uri ?? null;
  const cover = side === 'cover';
  const imageKey = `${clue.id}-${side}-${retryCount}`;
  const faceAlt = side === 'back' ? `${groupName} 线索卡第 ${clue.order} 张背面` : `${groupName} 线索卡第 ${clue.order} 张`;
  if (!cover && source && (uri === null || failed !== uri)) {
    return (
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden', backgroundColor: COVER.mid }]}>
        {/* 原件扫描带一圈白边，四边各裁 2.6%，对应设计稿 object-view-box */}
        <Image key={imageKey} source={source} alt={faceAlt} accessibilityLabel={faceAlt}
          contentFit="cover" cachePolicy="memory-disk" transition={0} recyclingKey={imageKey}
          onError={() => setFailed(uri)} style={{ position: 'absolute', left: '-2.75%', right: '-2.75%', top: '-2.75%', bottom: '-2.75%' }} />
      </View>
    );
  }
  const cardWidth = height * faceRatio(clue);
  const minDim = Math.max(24, Math.min(height, cardWidth));
  const coverLabel = resolveClueGroupLabel(groupName || clue.group, undefined, groupName);
  const coverSeq = formatClueCoverNumber(clue.coverNumber ?? clue.order);
  const showCoverLabel = height >= 56;
  const showDivider = !grid && height >= 140;
  const numberFont = size === 'full'
    ? Math.round(Math.min(minDim * 0.24, 92 * s))
    : grid
      ? Math.round(Math.max(18, Math.min(minDim * 0.28, 34 * s)))
      : height < 70
        ? Math.round(Math.max(12, minDim * 0.36))
        : Math.round(Math.max(20, Math.min(minDim * 0.26, 66 * s)));
  const numberLineHeight = Math.round(numberFont * 1.12);
  const labelFont = size === 'full'
    ? Math.round(Math.max(14, Math.min(minDim * 0.065, 24 * s)))
    : grid
      ? Math.round(Math.max(11, Math.min(minDim * 0.11, 14 * s)))
      : Math.round(Math.max(11, Math.min(minDim * 0.085, 20 * s)));
  const labelLineHeight = Math.round(labelFont * 1.3);
  const padX = Math.max(6, Math.round(cardWidth * 0.11));
  const padY = Math.max(4, Math.round(height * 0.09));
  const coverGap = size === 'full' ? Math.round(14 * s) : grid ? 4 : Math.max(4, Math.round(minDim * 0.04));
  const ink = COVER.ink;
  const canRetry = !cover && Boolean(source) && (allowRetry ?? size === 'full');
  const growCover = Boolean(autoGrow && cover);
  return (
    <View style={[growCover ? { width: '100%', minHeight: height } : StyleSheet.absoluteFill, styles.center, { borderRadius: radius, overflow: 'hidden', backgroundColor: COVER.lo }]}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs><RadialGradient id="v2cover">
          <Stop offset="0" stopColor={COVER.hi} /><Stop offset="0.62" stopColor={COVER.mid} /><Stop offset="1" stopColor={COVER.lo} />
        </RadialGradient></Defs>
        <Ellipse cx="70%" cy="20%" rx="90%" ry="70%" fill="url(#v2cover)" />
      </Svg>
      <View style={[styles.rule, { borderColor: COVER.rule }]} />
      {cover
        ? (
          <View
            testID={`clue-cover-${clue.id}`}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            aria-hidden
            style={[styles.coverBody, { paddingHorizontal: padX, paddingVertical: padY, gap: coverGap }]}
          >
            <Text
              testID={`clue-cover-number-${clue.id}`}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.5}
              ellipsizeMode="clip"
              style={[
                styles.coverNumber,
                { fontSize: numberFont, lineHeight: numberLineHeight, color: ink },
              ]}
            >
              {coverSeq}
            </Text>
            {showDivider && <View style={[styles.coverDivider, { backgroundColor: COVER.rule }]} />}
            {showCoverLabel && (
              <Text
                testID={`clue-cover-group-${clue.id}`}
                numberOfLines={2}
                ellipsizeMode="tail"
                style={[
                  styles.coverGroup,
                  { fontSize: labelFont, lineHeight: labelLineHeight, color: ink },
                ]}
              >
                {coverLabel}
              </Text>
            )}
          </View>
        )
        : (
          <View style={styles.errorWrap}>
            <Text testID={`clue-image-error-${clue.id}`} style={{ fontFamily: SONG, fontSize: Math.max(13, height * 0.035), color: ink, textAlign: 'center' }}>
              图片没加载出来
            </Text>
            {canRetry && (
              <Pressable
                testID={`clue-image-retry-${clue.id}`}
                accessibilityRole="button"
                accessibilityLabel="重试加载图片"
                onPressIn={() => onRetryInteract?.()}
                onPress={e => {
                  e?.stopPropagation?.();
                  onRetryInteract?.();
                  setFailed(null);
                  setRetryCount(n => n + 1);
                }}
                style={({ pressed }) => [
                  styles.retryBtn,
                  { borderColor: COVER.rule, backgroundColor: pressed ? COVER.hi : COVER.mid },
                ]}
              >
                <Text style={[styles.retryText, { color: ink }]}>重试</Text>
              </Pressable>
            )}
          </View>
        )}
    </View>
  );
}

/** 扇形和平铺里的缩略卡。翻开了但还没标已看过、或刚发来的，右上角有一个圆点；卡面保持整洁，已看过与编号位于卡面下方正常流中，不遮挡卡面正文也不越界裁切。 */
export const ClueThumb = React.memo(function ClueThumb({ clue, height, radius, image, groupName, grid, shadow, ring, onOpen }: {
  clue: V2Clue; height: number; radius: number; image: ClueImage; groupName: string; grid?: boolean; shadow?: boolean; ring?: boolean;
  onOpen: (clue: V2Clue, node: CardNode | null) => void;
}) {
  const { c, reduced } = useV2();
  const node = React.useRef<CardNode>(null);
  const side = faceSide(clue, clue.showBack);
  const dot = clue.fresh || (side !== 'cover' && !clue.seen);
  const showSeen = clue.seen && !clue.fresh;
  const width = height * faceRatio(clue);
  const safeGroupName = resolveClueGroupLabel(groupName || clue.group, undefined, groupName);
  const hasOwner = typeof clue.recipientRoleId === 'string' && clue.recipientRoleId.trim().length > 0;
  return (
    <Pressable testID={`grid-card-${clue.id}`} accessibilityRole="button"
      accessibilityLabel={`${safeGroupName} 编号 ${clue.order}${hasOwner ? '，专属线索' : ''}${clue.fresh || !clue.seen ? '，未读' : '，已看过'}${clue.hasBack && clue.showBack ? '，背面' : ''}${clue.bookmarked ? '，已收藏' : ''}`}
      onPress={() => onOpen(clue, node.current)}
      style={({ pressed }) => [
        styles.thumbWrap,
        { width },
        // 始终给数组：iOS 新架构下 transform 从数组变 undefined 可能触发崩溃
        { transform: [{ scale: pressed && !reduced ? 0.97 : 1 }] },
        pressed && reduced ? { opacity: 0.78 } : null,
      ]}>
      <View ref={node} style={[{ minHeight: height, width, borderRadius: radius },
        side !== 'cover' && { height },
        ring ? { boxShadow: `0 0 0 3px ${c.acc}` } : shadow && { boxShadow: SHADOW.card }]}>
        <ClueFace clue={clue} side={side} image={image} size="thumb" height={height} radius={radius} groupName={safeGroupName} grid={grid} autoGrow={side === 'cover'} />
        {hasOwner && (
          <View
            pointerEvents="none"
            testID={`owner-badge-${clue.id}`}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            aria-hidden
            style={[styles.ownerBadge, { backgroundColor: c.pop, borderColor: c.hair }]}
          >
            <Text style={[styles.ownerBadgeText, { color: c.acc }]}>专属</Text>
          </View>
        )}
        {clue.bookmarked && <View pointerEvents="none" testID={`bookmark-mark-${clue.id}`} style={styles.starBadge}><Icon name="starFill" size={12} color={c.acc} /></View>}
        {dot && <View testID={`fresh-${clue.id}`} style={[styles.dot, { backgroundColor: c.acc }]} />}
      </View>
      {(grid || showSeen) && (
        <View pointerEvents="none" style={[styles.captionRow, shadow ? styles.captionWall : styles.captionGrid]}>
          {grid && (
            <Text testID={`grid-number-${clue.id}`} style={[styles.captionText, { color: c.ink3 }]}>
              {clue.order}
            </Text>
          )}
          {showSeen && (
            <Text testID={`${shadow ? 'wall' : 'grid'}-seen-mark-${clue.id}`} style={[styles.captionSeen, { color: c.ink3 }]}>
              已看过
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  thumbWrap: { alignItems: 'center' },
  captionRow: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  captionWall: { marginTop: 6 },
  captionGrid: { marginTop: 4 },
  captionText: { fontFamily: SONG, fontWeight: '500', fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  captionSeen: { fontFamily: SONG, fontWeight: '500', fontSize: 11, lineHeight: 16, opacity: 0.82 },
  center: { alignItems: 'center', justifyContent: 'center' },
  coverBody: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  coverNumber: { fontFamily: SONG, fontWeight: '700', textAlign: 'center', letterSpacing: 1, fontVariant: ['tabular-nums'], maxWidth: '100%' },
  coverDivider: { width: '28%', height: 1, opacity: 0.9 },
  coverGroup: { fontFamily: SONG, fontWeight: '500', textAlign: 'center', letterSpacing: 1, opacity: 0.88, maxWidth: '100%' },
  errorWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 16 },
  retryBtn: { minWidth: 72, minHeight: 36, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  retryText: { fontFamily: SONG, fontWeight: '600', fontSize: 15, lineHeight: 20 },
  rule: { position: 'absolute', left: '5%', right: '5%', top: '5%', bottom: '5%', borderWidth: 1, borderRadius: 6 },
  dot: { position: 'absolute', right: 9, top: 9, width: 9, height: 9, borderRadius: 5, boxShadow: SHADOW.dot },
  starBadge: { position: 'absolute', right: 4, bottom: 4, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: COVER.lo },
  ownerBadge: { position: 'absolute', left: 6, top: 6, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  ownerBadgeText: { fontFamily: SONG, fontSize: 10, fontWeight: '600', lineHeight: 13 },
});
