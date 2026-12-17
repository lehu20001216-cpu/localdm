import { Image, type ImageSource } from 'expo-image';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';
import { gridCoverTitle, verticalColumns } from './fanLayout';
import { Icon, VerticalText } from './kit';
import { COVER, SHADOW, SONG, useV2 } from './theme';

/** 一张线索卡。字段和 ClueCard、cardView() 一一对应，见 src/v2/README.md。 */
export interface V2Clue {
  id: string;
  group: string;
  /** sourceOrder，从 1 数 */
  order: number;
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
}
export type CardNode = React.ComponentRef<typeof View>;
export type ClueImage = (id: string, side: 'front' | 'back', size: 'thumb' | 'full') => ImageSource | null;

/** 合着的单面卡没有图可给，也不能去请求正面图。 */
export const faceSide = (clue: V2Clue, turned: boolean): 'front' | 'back' | 'cover' =>
  clue.hasBack ? (turned ? 'back' : 'front') : turned ? 'front' : 'cover';
export const faceRatio = (clue: V2Clue) => clue.hasBack && clue.showBack ? clue.backRatio : clue.ratio;

/** 卡的一面：真图，或者写着组名的卡背。 */
export function ClueFace({ clue, side, image, size, height, radius, groupName, grid, allowRetry, onRetryInteract }: {
  clue: V2Clue; side: 'front' | 'back' | 'cover'; image: ClueImage; size: 'thumb' | 'full';
  height: number; radius: number; groupName: string; grid?: boolean; allowRetry?: boolean; onRetryInteract?: () => void;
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
  // 稿子里小卡、扇形、放大各有一档字号
  const normalFont = size === 'full' ? Math.min(height * 0.0933, 56 * s) : height * (height < 240 ? 0.126 : 0.1);
  const landscape = clue.ratio > 1;
  const font = grid ? Math.min(normalFont, height * clue.ratio * 0.5) : normalFont;
  const ink = COVER.ink;
  const canRetry = !cover && Boolean(source) && (allowRetry ?? size === 'full');
  return (
    <View style={[StyleSheet.absoluteFill, styles.center, { borderRadius: radius, overflow: 'hidden', backgroundColor: COVER.lo }]}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs><RadialGradient id="v2cover">
          <Stop offset="0" stopColor={COVER.hi} /><Stop offset="0.62" stopColor={COVER.mid} /><Stop offset="1" stopColor={COVER.lo} />
        </RadialGradient></Defs>
        <Ellipse cx="70%" cy="20%" rx="90%" ry="70%" fill="url(#v2cover)" />
      </Svg>
      <View style={[styles.rule, { borderColor: COVER.rule }]} />
      {cover
        ? landscape
          ? <Text numberOfLines={grid ? 1 : 2} ellipsizeMode="tail" style={{ fontFamily: SONG, fontWeight: '600', fontSize: font, color: ink, letterSpacing: font * 0.14, maxWidth: grid ? '74%' : '84%', textAlign: 'center' }}>{groupName}</Text>
          : <VerticalText columns={grid ? [gridCoverTitle(groupName, height, font * 1.14)] : verticalColumns(groupName, 7).slice(0, 3)} size={font} pitch={font * 1.14} columnWidth={font * 1.3} style={{ fontFamily: SONG, fontWeight: '600', color: ink }} />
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
  return (
    <Pressable testID={`grid-card-${clue.id}`} accessibilityRole="button"
      accessibilityLabel={`${groupName} 编号 ${clue.order}${clue.fresh || !clue.seen ? '，未读' : '，已看过'}${clue.hasBack && clue.showBack ? '，背面' : ''}${clue.bookmarked ? '，已收藏' : ''}`}
      onPress={() => onOpen(clue, node.current)}
      style={({ pressed }) => [styles.thumbWrap, { width },
        pressed && (reduced ? { opacity: 0.78 } : { transform: [{ scale: 0.97 }] })]}>
      <View ref={node} style={[{ height, width, borderRadius: radius },
        ring ? { boxShadow: `0 0 0 3px ${c.acc}` } : shadow && { boxShadow: SHADOW.card }]}>
        <ClueFace clue={clue} side={side} image={image} size="thumb" height={height} radius={radius} groupName={groupName} grid={grid} />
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
  errorWrap: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 16 },
  retryBtn: { minWidth: 72, minHeight: 36, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  retryText: { fontFamily: SONG, fontWeight: '600', fontSize: 15, lineHeight: 20 },
  rule: { position: 'absolute', left: '5%', right: '5%', top: '5%', bottom: '5%', borderWidth: 1, borderRadius: 6 },
  dot: { position: 'absolute', right: 9, top: 9, width: 9, height: 9, borderRadius: 5, boxShadow: SHADOW.dot },
  starBadge: { position: 'absolute', right: 4, bottom: 4, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: COVER.lo },
});
