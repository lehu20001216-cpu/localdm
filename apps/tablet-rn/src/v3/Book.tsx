import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SONG, useV3 } from './theme';

const TONES = ['#6e2c1c', '#3f3a68', '#7c2f58', '#2c4258', '#3c4a2c', '#5a3a22'];

/**
 * 一本书的封面。没有图就用书名竖排在色布上，颜色按书名固定，和电脑书架同一套。
 * percent 是下好了多少：没下完的部分从上面盖住，越下越亮。
 */
export function Book({ title, source: latest, width, height, percent = 100, page }: {
  title: string; source: ImageSource | null; width: number; height: number; percent?: number; /** 图是书里的一页，从页头裁 */ page?: boolean;
}) {
  const { reduced } = useV3();
  // 同一地址就是同一张图：重连换了请求对象也不重新加载，断线时封面才不会掉
  const [source, setSource] = useState(latest);
  if (latest?.uri !== source?.uri) setSource(latest);
  // 没取到的隔 4、8、16 秒再取
  const [failed, setFailed] = useState<{ uri?: string; tries: number; resting: boolean }>();
  const missing = !!source && failed?.uri === source.uri;
  useEffect(() => {
    if (!failed?.resting) return;
    const timer = setTimeout(() => setFailed({ ...failed, resting: false }), 4000 * 2 ** Math.min(failed.tries - 1, 2));
    return () => clearTimeout(timer);
  }, [failed]);
  const left = useSharedValue(100 - percent);
  useEffect(() => { left.value = withTiming(100 - percent, { duration: reduced ? 1 : 420, easing: Easing.out(Easing.cubic) }); }, [left, percent, reduced]);
  const cover = useAnimatedStyle(() => ({ height: `${left.value}%` }));
  const letters = [...title];
  const size = Math.min(width * 0.15, (height - width * 0.2) / Math.max(1, letters.length) / 1.12);
  const shape = { width, height, borderTopLeftRadius: 5, borderBottomLeftRadius: 5, borderTopRightRadius: 10, borderBottomRightRadius: 10 };
  return (
    <View pointerEvents="none" style={[shape, { backgroundColor: TONES[letters.reduce((sum, x) => sum + x.codePointAt(0)!, 0) % TONES.length], boxShadow: '0 14px 34px rgba(20,32,26,.34)' }]}>
      <View style={[shape, { overflow: 'hidden' }]}>
        {(!source || missing) && <Text accessible={false} style={{ position: 'absolute', right: width * 0.1, top: width * 0.1, width: size * 1.2, textAlign: 'center', fontFamily: SONG, fontWeight: '700', fontSize: size, lineHeight: size * 1.12, color: '#f1f3ec' }}>{letters.join('\n')}</Text>}
        {source && !(missing && failed?.resting) && <Image source={source} contentFit="cover" contentPosition={page ? 'top' : 'center'} cachePolicy="memory-disk" transition={200} onLoad={() => { if (missing) setFailed(undefined); }}
          onError={() => setFailed({ uri: source.uri, tries: missing ? failed!.tries + 1 : 1, resting: true })} style={StyleSheet.absoluteFill} />}
        <View style={styles.spine} />
        <Animated.View style={[styles.left, cover]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  spine: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, backgroundColor: 'rgba(0,0,0,.12)' },
  left: { position: 'absolute', left: 0, right: 0, top: 0, backgroundColor: 'rgba(26,36,32,.86)' },
});
