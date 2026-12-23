import type { ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { Book } from './Book';
import { IconButton, Seg, T, Tap } from './kit';
import { useV3 } from './theme';

export interface SwapBook { id: string; title: string; players: number; cover: ImageSource | null }

/** 换本（t46）：从底下升起来的一排封面。 */
export function Swap({ books, onPick, onClose }: { books: readonly SwapBook[]; onPick: (book: SwapBook) => void; onClose: () => void }) {
  const { c, w, h, bottom, left, right, reduced } = useV3();
  const [size, setSize] = useState('');
  const sizes = useMemo(() => [...new Set(books.map(b => b.players))].filter(n => n > 0).sort((a, b) => a - b), [books]);
  const shown = size ? books.filter(b => b.players === +size) : books;
  const narrow = w < 700, height = Math.min(560, h * 0.88), cover = Math.min(338, height - (narrow ? 230 : 186));
  const y = useSharedValue(1);
  useEffect(() => { y.value = withTiming(0, { duration: reduced ? 1 : 320, easing: Easing.out(Easing.cubic) }); }, [reduced, y]);
  const rise = useAnimatedStyle(() => ({ transform: [{ translateY: y.value * height }] }), [height]);
  useAndroidBack(62, true, () => { onClose(); return true; });
  const seg = sizes.length > 1 && <Seg testID="story-picker-filter" label="几个人玩" value={size} onChange={setSize} items={[['', '全部'], ...sizes.map(n => [String(n), `${n} 人`] as const)]} />;
  return (
    <WebDialogContainer visible onClose={onClose} accessibilityLabel="换哪本" testID="story-picker-modal" accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 60 }]}>
      <Pressable accessibilityLabel="关闭换哪本" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]} />
      <Animated.View style={[styles.sheet, { height: height + bottom, paddingBottom: 34 + bottom, paddingLeft: left, backgroundColor: c.sf }, rise]}>
        <View style={[styles.head, { paddingRight: 26 + right }]}>
          <T song bold size={30} style={{ lineHeight: 42 }}>换哪本</T>
          {!narrow && <T size={17} dim={2} style={{ flexShrink: 1 }}>这局会先存着，大家重新选角色</T>}
          <View style={{ flex: 1 }} />
          {!narrow && seg}
          <IconButton testID="story-picker-close-btn" icon="x" label="关闭" onPress={onClose} />
        </View>
        {narrow && seg && <View style={{ paddingLeft: 40, marginTop: -8, marginBottom: 16 }}>{seg}</View>}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 28, paddingLeft: 40, paddingRight: 40 + right }}>
          {shown.map(book => (
            <Tap key={book.id} testID={`story-pick-${book.id}`} accessibilityLabel={`${book.title}，${book.players} 人`} onPress={() => onPick(book)}>
              <Book title={book.title} source={book.cover} width={cover * 0.68} height={cover} />
              <T dim={2} style={{ marginTop: 12 }}>{`${book.players} 人`}</T>
            </Tap>
          ))}
        </ScrollView>
      </Animated.View>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 30, borderTopLeftRadius: 28, borderTopRightRadius: 28, boxShadow: '0 -20px 60px rgba(0,0,0,.35)' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 22, paddingLeft: 40, marginBottom: 24 },
});
