import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withDecay, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { FlipBook, SIDE, type FlipBookProps } from './FlipBook';
import { Hold, IconButton, Shade, type IconName } from './kit';
import { placePage, type ContentBox } from './pageFlip';
import { INK, MARK, pageSize, SONG, useV3 } from './theme';

const PAPER = '#f6f6f1';
/** 熄灯后纸面压暗一点、偏暖，关灯看不刺眼 */
const NIGHT = 'rgba(117,115,44,.17)';

// ---------- 一页纸 ----------
export interface PaperProps {
  source: ImageSource | null;
  /** 原页宽高比 */
  ratio: number;
  /** 正文框；传了就裁掉白边 */
  box?: ContentBox | null;
  width: number;
  height: number;
  /** 放大读时按原图尺寸解码，不缩成屏幕大小 */
  full?: boolean;
  /** 笔迹等画在原页坐标里的东西：容器和整张原页一样大，裁不裁白边位置都不变 */
  children?: React.ReactNode;
}
export function Paper({ source, ratio, box, width, height, full, children }: PaperProps) {
  const { dim } = useV3();
  return (
    <View style={{ width, height, overflow: 'hidden', backgroundColor: PAPER }}>
      <View style={[styles.abs, placePage(box, ratio, width, height)]}>
        {source
          ? <Image source={source} contentFit="fill" allowDownscaling={!full} style={StyleSheet.absoluteFill} />
          : <View style={[StyleSheet.absoluteFill, styles.center]}><Text style={styles.missing}>这一页还没传过来</Text></View>}
        {children}
      </View>
      {dim && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: NIGHT }]} />}
    </View>
  );
}

// ---------- 没拆的那一页 ----------
export interface SealProps {
  pageNumber: number;
  width: number;
  height: number;
  onOpen: () => void;
  /** 一直拆到本阶段的停读页；不传就不出现第二个按钮 */
  toStop?: { pageNumber: number; onOpen: () => void } | null;
  busy?: boolean;
}
export function Seal({ pageNumber, width, height, onOpen, toStop, busy }: SealProps) {
  const { c } = useV3();
  const one = useSharedValue(0), all = useSharedValue(0);
  const digits = Math.round(width * 0.29);
  // 按住时墨色从下往上灌满大页码
  const ink = useAnimatedStyle(() => ({ height: digits * 1.2 * Math.max(one.value, all.value) }));
  const number = (opacity: number) => <Text allowFontScaling={false} style={[styles.number, { fontSize: digits, lineHeight: digits * 1.2, opacity }]}>{pageNumber}</Text>;
  const fold = Math.round(width * 0.18);
  return (
    <View testID="seal" style={[styles.seal, { width, height }]}>
      <Svg width={fold} height={fold} style={styles.fold}>
        <Path d={`M0 0H${fold}V${fold}Z`} fill={c.bg} />
        <Path d={`M0 0L${fold} ${fold}H8Q0 ${fold} 0 ${fold - 8}Z`} fill="#c6cbc2" />
      </Svg>
      <View accessibilityLabel={`第 ${pageNumber} 页，还没拆`} accessible>
        {number(0.42)}
        <Animated.View style={[styles.inkFill, ink]}><View style={styles.inkText}>{number(1)}</View></Animated.View>
      </View>
      <Hold testID="seal-one" look="paper" hint="想拆就拆" label="按住拆开这一页" onDone={onOpen} busy={busy} progress={one} />
      {toStop && <Hold testID="seal-all" look="line" label={`按住一直拆到第 ${toStop.pageNumber} 页`} onDone={toStop.onOpen} busy={busy} progress={all} holdMs={1200} />}
    </View>
  );
}

/** 拆开：封页斜着滑走，露出底下的内容，边上带一道荧光。放在要拆的那一页上面，挂上就开始。 */
export function SealOff({ width, height, onEnd, children }: { width: number; height: number; onEnd: () => void; children: React.ReactNode }) {
  const { reduced } = useV3();
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withTiming(1, { duration: reduced ? 1 : 780, easing: Easing.bezier(0.45, 0.05, 0.25, 1) }, done => { if (done) runOnJS(onEnd)(); });
    return () => cancelAnimation(p);
  }, [onEnd, p, reduced]);
  // 一块斜着的窗往下滑，窗里的封页反着转回来，看上去就是斜着揭开
  const tilt = '-18deg', size = Math.hypot(width, height) + 120;
  const x = (width - size) / 2, y = (height - size) / 2;
  const slide = useAnimatedStyle(() => ({ transform: [{ rotate: tilt }, { translateY: p.value * size }] }), [size]);
  const still = useAnimatedStyle(() => ({ transform: [{ translateY: -p.value * size }, { rotate: '18deg' }] }), [size]);
  return (
    <View testID="seal-off" pointerEvents="none" style={{ width, height, overflow: 'hidden' }}>
      <Animated.View style={[styles.abs, { left: x, top: y, width: size, height: size, overflow: 'hidden' }, slide]}>
        <Animated.View style={[styles.abs, { left: 0, top: 0, width: size, height: size }, still]}>
          <View style={[styles.abs, { left: -x, top: -y, width, height }]}>{children}</View>
        </Animated.View>
      </Animated.View>
      <Animated.View style={[styles.abs, { left: x, top: y, width: size, height: size }, slide]}>
        <View style={[styles.glow, { width: 110, height: size, left: size / 2 - 55, top: -size / 2 - 55 }]}>
          <Shade color={MARK} stops={[[0, 0], [0.88, 0.5], [1, 0]]} />
        </View>
      </Animated.View>
    </View>
  );
}

// ---------- 摊开的书 ----------
export interface BookProps extends Omit<FlipBookProps, 'page' | 'renderPage' | 'live'> {
  ratio: number;
  renderPage: (index: number, size: { width: number; height: number }) => React.ReactNode;
  live?: (size: { width: number; height: number }) => React.ReactNode;
}
export function Book({ ratio, renderPage, live, ...p }: BookProps) {
  const { main } = useV3();
  const { width, height } = pageSize(main, p.two, ratio);
  const size = useMemo(() => ({ width, height }), [width, height]);
  return (
    <View style={[styles.abs, { top: 2 + Math.max(0, (main.height - height - 41) / 2), left: (main.width - (p.two ? 2 : 1) * width) / 2 - SIDE - (p.two ? 7 : 0) }]}>
      <FlipBook {...p} page={size} renderPage={i => renderPage(i, size)} live={live?.(size)} />
    </View>
  );
}

// ---------- 放大读 ----------
export interface ZoomProps {
  index: number;
  count: number;
  ratio: number;
  /** 双击的是这一页的哪里，0 到 1 */
  from: { x: number; y: number };
  renderPage: (index: number, size: { width: number; height: number }) => React.ReactNode;
  renderThumb: (index: number, size: { width: number; height: number }) => React.ReactNode;
  onTurn: (index: number) => void;
  onExit: () => void;
  /** 左下角「回到整页」右边的工具，如笔、截取 */
  tools?: readonly { icon: IconName; label: string; on?: boolean; onPress: () => void }[];
  enabled?: boolean;
}

/** 双击一页放大：一根手指拖着看，拖过左右边就翻页，放大多少不变。 */
export function Zoom({ index, count, ratio, from, renderPage, renderThumb, onTurn, onExit, tools = [], enabled = true }: ZoomProps) {
  const { c, w, h, tall, top, bottom, left, right, reduced } = useV3();
  const width = Math.round(w * (tall ? 1.5 : 1.1)), height = Math.round(width / ratio);
  const scale = useSharedValue(1);
  const x = useSharedValue(0), y = useSharedValue(0);
  const held = useSharedValue({ x: 0, y: 0, scale: 1 });
  /** 上一次往哪边翻，新的一页就从那边进来 */
  const [side, setSide] = useState(0);

  const minX = (s: number) => { 'worklet'; return Math.min(0, w - width * s); };
  const minY = (s: number) => { 'worklet'; return Math.min(0, h - height * s); };
  const clamp = (v: number, lo: number) => { 'worklet'; return Math.max(lo, Math.min(0, v)); };

  useEffect(() => {
    const s = scale.value;
    if (side === 0) {
      x.value = clamp(w / 2 - from.x * width, minX(1));
      y.value = clamp(h / 2 - from.y * height, minY(1));
      return;
    }
    // 翻到下一页从左上角读起，翻回上一页停在右上角
    const rest = side > 0 ? 0 : minX(s);
    x.value = reduced ? rest : side > 0 ? w : -width * s;
    y.value = 0;
    if (!reduced) x.value = withTiming(rest, { duration: 260, easing: Easing.out(Easing.cubic) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在换页、转屏时重新摆
  }, [index, w, h]);

  const turn = (d: number) => { setSide(d); onTurn(index + d); };
  const pan = Gesture.Pan().enabled(enabled).maxPointers(1)
    .onTouchesDown((e, manager) => { 'worklet'; if (e.pointerType === PointerType.STYLUS) manager.fail(); })
    .onStart(() => { 'worklet'; cancelAnimation(x); cancelAnimation(y); held.value = { x: x.value, y: y.value, scale: scale.value }; })
    .onUpdate(e => {
      'worklet';
      const lo = minX(scale.value), nx = held.value.x + e.translationX;
      // 过了边继续拖会变沉
      x.value = nx > 0 ? nx * 0.45 : nx < lo ? lo + (nx - lo) * 0.45 : nx;
      y.value = clamp(held.value.y + e.translationY, minY(scale.value));
    })
    .onEnd(e => {
      'worklet';
      const lo = minX(scale.value), over = x.value > 0 ? x.value : x.value < lo ? x.value - lo : 0;
      const d = over > 0 ? -1 : 1;
      if (Math.abs(over) > 60 && index + d >= 0 && index + d < count) {
        x.value = withTiming(d > 0 ? -width * scale.value : w, { duration: reduced ? 1 : 180 }, done => { if (done) runOnJS(turn)(d); });
        return;
      }
      if (over) x.value = withSpring(d > 0 ? lo : 0, { damping: 26, stiffness: 220 });
      else x.value = withDecay({ velocity: e.velocityX, clamp: [lo, 0] });
      y.value = withDecay({ velocity: e.velocityY, clamp: [minY(scale.value), 0] });
    });
  const pinch = Gesture.Pinch().enabled(enabled)
    .onStart(() => { 'worklet'; cancelAnimation(x); cancelAnimation(y); held.value = { x: x.value, y: y.value, scale: scale.value }; })
    .onUpdate(e => {
      'worklet';
      const s = Math.max(1, Math.min(3, held.value.scale * e.scale)), k = s / scale.value;
      x.value = clamp(e.focalX - (e.focalX - x.value) * k, minX(s));
      y.value = clamp(e.focalY - (e.focalY - y.value) * k, minY(s));
      scale.value = s;
    });
  const twice = Gesture.Tap().enabled(enabled).numberOfTaps(2).maxDuration(260).onEnd((_, ok) => { 'worklet'; if (ok) runOnJS(onExit)(); });

  const sheet = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));
  const thumb = { width: 120, height: Math.round(120 / ratio) };
  return (
    <View testID="reader-zoom" style={[StyleSheet.absoluteFill, { backgroundColor: c.bg, overflow: 'hidden' }]}>
      <GestureDetector gesture={Gesture.Race(twice, Gesture.Simultaneous(pan, pinch))}>
        <View collapsable={false} style={StyleSheet.absoluteFill}>
          <Animated.View style={[styles.abs, { left: 0, top: 0, width, height, transformOrigin: 'top left' }, sheet]}>
            {renderPage(index, { width, height })}
          </Animated.View>
        </View>
      </GestureDetector>
      <View style={[styles.abs, styles.bar, { left: 18 + left, bottom: 18 + bottom, backgroundColor: c.bg }]}>
        <IconButton testID="zoom-exit" icon="shrink" label="回到整页" onPress={onExit} />
        {tools.map(t => <IconButton key={t.label} {...t} />)}
      </View>
      <View pointerEvents="none" style={[styles.abs, styles.map, thumb, { right: 18 + right, bottom: Math.max(18, 18 + bottom), marginTop: top }]}>
        {renderThumb(index, thumb)}
        <Window x={x} y={y} scale={scale} k={thumb.width / width} w={w} h={h} />
      </View>
    </View>
  );
}

/** 缩略图上框出正在看的那一块，框外压暗。 */
function Window({ x, y, scale, k, w, h }: { x: SharedValue<number>; y: SharedValue<number>; scale: SharedValue<number>; k: number; w: number; h: number }) {
  const box = useAnimatedStyle(() => {
    const s = k / scale.value;
    return { width: w * s, height: h * s, transform: [{ translateX: -x.value * s }, { translateY: -y.value * s }] };
  }, [k, w, h]);
  return <Animated.View style={[styles.abs, styles.window, box]} />;
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  center: { alignItems: 'center', justifyContent: 'center' },
  missing: { fontFamily: SONG, fontWeight: '600', fontSize: 20, color: '#4a5751' },
  seal: { backgroundColor: '#e4e6df', alignItems: 'center', justifyContent: 'center', gap: 20 },
  fold: { position: 'absolute', right: 0, top: 0 },
  number: { fontFamily: SONG, fontWeight: '400', color: INK, fontVariant: ['tabular-nums'], textAlign: 'center' },
  inkFill: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  inkText: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  glow: { position: 'absolute', transform: [{ rotate: '90deg' }] },
  bar: { flexDirection: 'row', padding: 6, borderRadius: 18, boxShadow: '0 10px 30px rgba(0,0,0,.35)' },
  map: { borderRadius: 6, overflow: 'hidden', boxShadow: '0 10px 30px rgba(0,0,0,.35)' },
  window: { left: 0, top: 0, boxShadow: '0 0 0 260px rgba(23,32,28,.4), inset 0 0 0 2px #17201c' },
});
