import type { ImageSource } from 'expo-image';
import React, { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useAndroidBack } from '../components/androidSystemUi';
import { WaveBars } from '../v2-pages/kitExtra';
import { Button, Face, Icon, Seg, T, TextTap } from './kit';
import { micProps, type MicHandlers } from './mic';
import { INK, MARK, RAIL_TALL, useV3, V3Provider } from './theme';

export type HoldMode = 'text' | 'voice';
const MODES = [['text', '变成字'], ['voice', '直接发录音']] as const;
const SEG = { bottom: 118, height: 48, text: 84, width: 206 };
const AWAY = 90;

/** 手指滑到哪了：往上是取消，滑到那两个选项上是换一种发法。 */
export function holdZone(from: { x: number; y: number }, at: { x: number; y: number }, seg: { left: number; top: number }): 'stay' | 'away' | HoldMode {
  const x = at.x - seg.left, y = at.y - seg.top;
  if (x >= -8 && x <= SEG.width + 24 && y >= -14 && y <= SEG.height + 14) return x < SEG.text ? 'text' : 'voice';
  return from.y - at.y > AWAY ? 'away' : 'stay';
}

/** 两个选项在哪，手势和画面用同一份。 */
export function segAt(v: { h: number; tall: boolean; left: number; bottom: number }) {
  return { left: (v.tall ? 40 : 130) + v.left, top: v.h - SEG.bottom - v.bottom - SEG.height };
}

export interface HoldToTalkProps {
  /** listen 正在听，write 正在写成字，review 写好了等一下就发，fail 没成 */
  phase: 'listen' | 'write' | 'review' | 'fail';
  /** 写好的话；没录成时是原因 */
  text: string;
  /** 话写好了但没发出去的原因，这时还能改或再发一次 */
  problem?: string;
  /** 前面有谁在等，没人就不说 */
  ahead: { text: string; name: string; face: ImageSource | null } | null;
  mode: HoldMode;
  onMode: (mode: HoldMode) => void;
  /** 手指已经滑到取消那边 */
  away?: boolean;
  /** 点一下开始的，手已经离开屏幕 */
  free?: boolean;
  seconds: number;
  /** 多久后自动发，没有就等玩家点 */
  sendIn?: number | null;
  sending?: boolean;
  /** 选了直接发录音，但原声没存下来 */
  voiceLost?: boolean;
  mic: MicHandlers;
  onCancel: () => void;
  onEdit: () => void;
  onSend: () => void;
}

/** 按住说：盖在当前页上的一层，松手就问。亮灯时也是深色。 */
export function HoldToTalk(p: HoldToTalkProps) {
  return <V3Provider dim reduced={useV3().reduced}><Layer {...p} /></V3Provider>;
}

function Layer(p: HoldToTalkProps) {
  const v = useV3();
  const { c, w, h, tall, left, right, bottom, reduced } = v;
  const seg = segAt(v), sideRight = (tall ? 40 : 120) + right, listening = p.phase === 'listen', heard = p.phase === 'review' || !!p.problem, passed = p.phase === 'fail' && !heard;
  const micBottom = (tall ? (RAIL_TALL - 60) / 2 : 20) + bottom;
  const micSide = tall ? { right: 28 + right } : { left: 14 + left };
  const shown = useSharedValue(0);
  useEffect(() => { shown.value = withTiming(1, { duration: reduced ? 1 : 160 }); }, [reduced, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  useAndroidBack(70, true, () => { p.onCancel(); return true; });
  const words = listening ? (p.away ? '松手就不问了' : '请说') : p.phase === 'write' ? '正在写成字' : p.text;
  const size = words.length > 60 ? 28 : words.length > 24 || w < 700 ? 36 : 48;
  return (
    <Animated.View testID="hold-to-talk" pointerEvents={passed ? 'box-none' : 'auto'} accessibilityViewIsModal={!passed} style={[StyleSheet.absoluteFill, { zIndex: 80 }, fade]}>
      <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs><LinearGradient id="hold-veil" x1="0" y1="1" x2="0" y2="0">
          <Stop offset="0.42" stopColor="#141c19" stopOpacity={0.97} /><Stop offset="1" stopColor="#141c19" stopOpacity={0.6} />
        </LinearGradient></Defs>
        <Rect width="100%" height="100%" fill="url(#hold-veil)" />
      </Svg>
      <View pointerEvents={passed ? 'none' : 'auto'} style={[styles.words, { left: seg.left, right: sideRight, bottom: h - seg.top + 24, maxHeight: seg.top - 60 }]}>
        {p.ahead && p.phase !== 'fail' && (
          <View testID="hold-ahead" accessible accessibilityLabel={p.ahead.text} style={styles.ahead}>
            <Face source={p.ahead.face} name={p.ahead.name} size={38} /><T size={19} dim={2} style={{ flexShrink: 1 }}>{p.ahead.text}</T>
          </View>
        )}
        <ScrollView showsVerticalScrollIndicator={false} style={{ flexGrow: 0 }}>
          <View accessibilityLiveRegion="polite"><T testID="hold-text" song size={size} style={{ lineHeight: size * 1.5, opacity: listening || p.phase === 'write' ? 0.42 : 1 }}>{words}</T></View>
        </ScrollView>
        {(p.problem || (heard && p.voiceLost)) && <T testID="hold-problem" size={17} dim={2} style={{ marginTop: 10 }}>{p.problem || '录音没存下来，这次只发文字'}</T>}
      </View>
      {listening ? <>
        <View style={[styles.abs, seg]}><Seg testID="hold-mode" label="怎么发给大家" items={MODES} value={p.mode} onChange={p.onMode} /></View>
        <View testID="hold-mic" {...(p.free ? micProps({ ...p.mic, onDown: () => {}, onUp: p.mic.onToggle }) : { pointerEvents: 'none' })} accessibilityLabel="说完了"
          style={[styles.abs, styles.mic, micSide, { bottom: micBottom }, p.away ? { backgroundColor: c.sf } : styles.lit]}><Icon name={p.away ? 'x' : 'mic'} size={25} color={p.away ? c.fg : INK} /></View>
        <View style={[styles.abs, styles.row, { bottom: micBottom + 5, height: 50, gap: w < 700 ? 16 : 28 }, tall ? { left: seg.left, right: 28 + 60 + 40 + right } : { left: 134 + left, right: sideRight }]}>
          <WaveBars seed={7} maxCount={120} height={44} running={!p.away} color={p.away ? c.fg3 : c.fg} />
          <T testID="hold-clock" bold size={18} style={{ fontVariant: ['tabular-nums'] }}>{`${Math.floor(p.seconds / 60)}:${String(p.seconds % 60).padStart(2, '0')}`}</T>
          {w >= 700 && <T size={18} dim={2}>{p.away ? '滑回来接着说' : p.free ? '说完点一下话筒' : '松手就问，往上滑取消'}</T>}
          {p.free && <TextTap testID="hold-cancel" label="取消" onPress={p.onCancel} />}
        </View>
      </> : (
        <View pointerEvents="box-none" style={[styles.abs, styles.row, { left: seg.left - (heard ? 0 : 12), top: seg.top - 6, gap: 14 }]}>
          {heard && <Button testID="hold-send" label={p.sending ? '正在发' : p.problem ? '再发一次' : '现在就问'} disabled={p.sending} onPress={p.onSend} />}
          {heard && <TextTap testID="hold-edit" label="改一下" disabled={p.sending} onPress={p.onEdit} />}
          <TextTap testID="hold-cancel" label={passed ? '知道了' : '不问了'} disabled={p.sending} onPress={p.onCancel} />
        </View>
      )}
      {/* 没录成时下面那只真的话筒能直接再按，这里只是把它点亮 */}
      {passed && <View pointerEvents="none" style={[styles.abs, styles.mic, micSide, { bottom: micBottom, backgroundColor: c.btn }]}><Icon name="mic" size={25} color={c.btnf} /></View>}
      {p.sendIn != null && !p.sending && <SendIn key={p.text} ms={p.sendIn} left={seg.left} bottom={h - seg.top - 78} width={Math.min(420, w - seg.left - sideRight)} />}
    </Animated.View>
  );
}

/** 自动发出去之前还剩多久，走完就发。 */
function SendIn({ ms, left, bottom, width }: { ms: number; left: number; bottom: number; width: number }) {
  const { c } = useV3();
  const at = useSharedValue(1);
  useEffect(() => { at.value = withTiming(0, { duration: ms, easing: Easing.linear }); }, [at, ms]);
  const bar = useAnimatedStyle(() => ({ width: at.value * width }), [width]);
  return <View testID="hold-countdown" pointerEvents="none" style={[styles.abs, styles.track, { left, bottom, width, backgroundColor: c.ln }]}><Animated.View style={[styles.track, { backgroundColor: MARK }, bar]} /></View>;
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  row: { flexDirection: 'row', alignItems: 'center' },
  words: { position: 'absolute', justifyContent: 'flex-end' },
  ahead: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 18 },
  mic: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  lit: { backgroundColor: MARK, boxShadow: '0 0 0 14px rgba(230,211,90,0.22), 0 0 0 30px rgba(230,211,90,0.1)' },
  track: { height: 3, borderRadius: 2 },
});
