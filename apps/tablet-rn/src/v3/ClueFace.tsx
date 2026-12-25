import { Image } from 'expo-image';
import React, { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ownerText, ratioOf, sideOf, type Clue, type ClueImage, type Side } from './clueLayout';
import { Face, Icon, T, Tap } from './kit';
import { INK, MARK, useV3 } from './theme';

export const COVER = '#24382f';
const COVER_INK = '#dfe5dc';
export interface Box { x: number; y: number; w: number; h: number }

/** 卡的一面，铺满外面给的尺寸。合着的写组名或是谁的，不写编号以外的内容，免得提前露底。 */
export function ClueFace({ clue, side, size, width, image, label, radius = 9, attempt = 0, shown = width, onFail }: {
  clue: Clue; side: Side; size: 'thumb' | 'full'; width: number; image: ClueImage; /** 合着时写的字 */ label: string; radius?: number;
  /** 被右边那张压着时，左边还露出多宽，字只写在露出来的地方 */ shown?: number;
  /** 加一就重新取一次图 */ attempt?: number; onFail?: () => void;
}) {
  const source = side === 'cover' ? null : image(clue.id, side, size);
  const key = `${clue.id}-${side}-${attempt}`;
  const [failed, setFailed] = useState<string | null>(null);
  if (source && failed !== key) return (
    <View style={[StyleSheet.absoluteFill, styles.clip, { borderRadius: radius, backgroundColor: '#26322d' }]}>
      {/* 原件扫描带一圈白边，四边各裁一点 */}
      <Image key={key} source={source} contentFit="cover" cachePolicy="memory-disk" recyclingKey={key} transition={0}
        onError={() => { setFailed(key); onFail?.(); }} style={styles.scan} />
    </View>
  );
  const font = Math.max(12, Math.min(30, width * 0.12, shown * 0.17));
  return (
    <View style={[StyleSheet.absoluteFill, styles.cover, { borderRadius: radius, gap: font * 0.7 }, shown < width && { paddingLeft: 12, paddingRight: width - shown + 6 }]}>
      <View style={[styles.rule, { borderRadius: Math.max(2, radius - 4) }]} />
      {width > 90 && <>
        {side === 'cover' && clue.owner && <Face source={clue.owner.face} name={clue.owner.name} size={Math.min(width * 0.36, shown * 0.6)} />}
        <T song size={font} lines={3} style={{ color: COVER_INK, textAlign: 'center', lineHeight: font * 1.45 }}>
          {side !== 'cover' ? '图没传过来' : clue.owner ? ownerText(clue.owner) : label}
        </T>
      </>}
    </View>
  );
}

/** 列表里的一张卡。点它从原地放大。 */
export const ClueThumb = React.memo(function ClueThumb({ clue, height, image, groupName, label, shown, plain, faded, ring, onOpen, onPeek }: {
  clue: Clue; height: number; image: ClueImage; groupName: string; label?: string; shown?: number;
  /** 标题已经写了是谁的，卡上不再写 */ plain?: boolean; faded?: boolean; ring?: boolean;
  onOpen: (clue: Clue, from: Box | null) => void;
  /** 点一下另有用处时，长按看大图 */ onPeek?: (clue: Clue, from: Box | null) => void;
}) {
  const { c } = useV3();
  const node = useRef<React.ComponentRef<typeof View>>(null);
  const side = sideOf(clue, clue.showBack), width = height * ratioOf(clue), covered = side === 'cover';
  const at = (act: typeof onOpen) => () => {
    if (!node.current) return act(clue, null);
    node.current.measureInWindow((x, y, w, h) => act(clue, w > 0 ? { x, y, w, h } : null));
  };
  return (
    <Tap testID={`clue-${clue.id}`} onPress={at(onOpen)} onLongPress={onPeek && at(onPeek)} style={{ width, height, borderRadius: 9 }}
      accessibilityLabel={[`${groupName}，第 ${clue.order} 张`, clue.owner && ownerText(clue.owner), covered && '没翻过', clue.fresh && '新来的', clue.seen && '看过', clue.bookmarked && '收藏了', clue.hasBack && clue.showBack && '背面'].filter(Boolean).join('，')}>
      <View ref={node} collapsable={false} style={[{ width, height, borderRadius: 9, opacity: faded ? 0.6 : 1 }, styles.shadow, ring && { boxShadow: `0 0 0 3px ${c.bg}, 0 0 0 6px ${MARK}` }]}>
        <ClueFace clue={clue} side={side} size="thumb" width={width} image={image} label={label ?? groupName} shown={shown} />
      </View>
      {!plain && !covered && clue.owner && width >= 130 && (
        <View pointerEvents="none" style={styles.whose}>
          <Face source={clue.owner.face} name={clue.owner.name} size={28} />
          <T size={15} lines={1} style={{ color: COVER_INK, flexShrink: 1 }}>{ownerText(clue.owner)}</T>
        </View>
      )}
      {(clue.bookmarked || (clue.seen && !clue.fresh)) && (
        <View pointerEvents="none" style={styles.badge}>
          {clue.seen && !clue.fresh && <T size={13} style={{ color: COVER_INK }}>看过</T>}
          {clue.bookmarked && <Icon name="starFill" size={15} color={MARK} />}
        </View>
      )}
      {clue.fresh && <View testID={`fresh-${clue.id}`} pointerEvents="none" style={styles.fresh} />}
    </Tap>
  );
});

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  scan: { position: 'absolute', left: '-2.75%', right: '-2.75%', top: '-2.75%', bottom: '-2.75%' },
  cover: { backgroundColor: COVER, alignItems: 'center', justifyContent: 'center', padding: '9%', overflow: 'hidden' },
  rule: { position: 'absolute', left: 6, right: 6, top: 6, bottom: 6, borderWidth: 1, borderColor: 'rgba(236,238,230,.28)' },
  shadow: { boxShadow: '0 10px 26px rgba(0,0,0,.36)' },
  whose: { position: 'absolute', left: 8, right: 8, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 4, borderRadius: 20, backgroundColor: 'rgba(20,28,25,.92)' },
  badge: { position: 'absolute', left: 8, top: 8, flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 8, borderRadius: 13, backgroundColor: 'rgba(20,28,25,.88)' },
  fresh: { position: 'absolute', left: -4, top: -4, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: INK, backgroundColor: MARK },
});
