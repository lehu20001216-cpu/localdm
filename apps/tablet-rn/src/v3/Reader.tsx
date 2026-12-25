import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedStyle, useSharedValue, withDecay, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { FlipBook, SIDE, type FlipBookProps } from './FlipBook';
import { Hold, IconButton, Mark, Shade, TextTap, type IconName } from './kit';
import { placePage, type ContentBox } from './pageFlip';
import { INK, MARK, PAPER, pageSize, SONG, useV3 } from './theme';

/** 纸色：原色、米黄、柔光（压暗一点、偏暖，关灯看不刺眼）、夜读（黑底浅字）。 */
export type Tone = 'orig' | 'eye' | 'soft' | 'night';
export const TINT: Partial<Record<Tone, string>> = { eye: 'rgba(222,190,122,.28)', soft: 'rgba(117,115,44,.17)' };

/** 盖在纸面上的颜色。夜读先整张反色，再压到暖灰，照片和红笔也跟着反。 */
function Toned({ tone }: { tone: Tone }) {
  if (tone === 'night') return (
    <>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#ffffff', mixBlendMode: 'difference' }]} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#1e2623', mixBlendMode: 'lighten' }]} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#e2dccb', mixBlendMode: 'multiply' }]} />
    </>
  );
  return TINT[tone] ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: TINT[tone] }]} /> : null;
}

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
  tone?: Tone;
  label?: string;
  /** 图画出来了 */
  onReady?: () => void;
  /** 盖在已经画好的同一页上面给人写字：没有底色，也不提示没传过来 */
  bare?: boolean;
  /** 图没到时纸上写什么 */
  empty?: string;
}
export function Paper({ source, ratio, box, width, height, full, children, tone = 'orig', label, onReady, bare, empty = '这一页还没传过来' }: PaperProps) {
  const [shown, setShown] = useState(false);
  // 下面那页已经画好了，图到之前先不盖反色，免得闪一下白
  const toned = !bare || (shown && !!source);
  return (
    <View pointerEvents={bare ? 'box-none' : 'auto'} style={{ width, height, overflow: 'hidden', backgroundColor: bare ? undefined : PAPER, isolation: 'isolate' }}>
      <View pointerEvents={bare ? 'box-none' : 'auto'} style={[styles.abs, placePage(box, ratio, width, height)]}>
        {source
          ? <Image source={source} contentFit="fill" allowDownscaling={!full} cachePolicy="memory-disk" accessibilityLabel={label} alt={label}
              onDisplay={() => { setShown(true); onReady?.(); }} style={StyleSheet.absoluteFill} />
          : !bare && <View style={[StyleSheet.absoluteFill, styles.center]}><Text style={styles.missing}>{empty}</Text></View>}
        {children}
      </View>
      {toned && <Toned tone={tone} />}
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
  /** 摊开时在左边：折角折在外侧，不挨着书脊 */
  left?: boolean;
}
export function Seal({ pageNumber, width, height, onOpen, toStop, busy, left }: SealProps) {
  const { c } = useV3();
  // 窄窗里一页比按钮还窄时整体缩一点
  const fit = Math.min(1, (width - 24) / 300);
  const one = useSharedValue(0), all = useSharedValue(0);
  const digits = Math.round(width * 0.29);
  // 按住时墨色从下往上灌满大页码
  const ink = useAnimatedStyle(() => ({ height: digits * 1.2 * Math.max(one.value, all.value) }));
  const number = (opacity: number) => <Text allowFontScaling={false} style={[styles.number, { fontSize: digits, lineHeight: digits * 1.2, opacity }]}>{pageNumber}</Text>;
  const fold = Math.round(width * 0.18);
  return (
    <View testID="seal" style={[styles.seal, { width, height }]}>
      <Svg width={fold} height={fold} style={[styles.fold, left ? { left: 0, transform: [{ scaleX: -1 }] } : { right: 0 }]}>
        <Path d={`M0 0H${fold}V${fold}Z`} fill={c.bg} />
        <Path d={`M0 0L${fold} ${fold}H8Q0 ${fold} 0 ${fold - 8}Z`} fill="#c6cbc2" />
      </Svg>
      <View accessibilityLabel={`第 ${pageNumber} 页，还没拆`} accessible>
        {number(0.42)}
        <Animated.View style={[styles.inkFill, ink]}><View style={styles.inkText}>{number(1)}</View></Animated.View>
      </View>
      <View style={{ gap: 20, transform: [{ scale: fit }] }}>
        <Hold testID="seal-one" look="paper" hint="想拆就拆" label="按住拆开这一页" onDone={onOpen} busy={busy} progress={one} />
        {toStop && <Hold testID="seal-all" look="line" label={`按住一直拆到第 ${toStop.pageNumber} 页`} onDone={toStop.onOpen} busy={busy} progress={all} holdMs={1200} />}
      </View>
    </View>
  );
}

/** 再往后还没拆的页，只有页码。 */
export function Blank({ pageNumber, width, height }: { pageNumber: number; width: number; height: number }) {
  const digits = Math.round(width * 0.29);
  return (
    <View accessible accessibilityLabel={`第 ${pageNumber} 页，还没拆`} style={[styles.seal, { width, height }]}>
      <Text allowFontScaling={false} style={[styles.number, { fontSize: digits, lineHeight: digits * 1.2, opacity: 0.2 }]}>{pageNumber}</Text>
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
  /** 这一页还没拆：翻到时摆在正中，封条上的按钮才看得到 */
  sealed?: boolean;
  /** 双击的是这一页的哪里，0 到 1 */
  from: { x: number; y: number };
  renderPage: (index: number, size: { width: number; height: number }) => React.ReactNode;
  renderThumb: (index: number, size: { width: number; height: number }) => React.ReactNode;
  onTurn: (index: number) => void;
  onExit: () => void;
  /** 左下角「回到整页」右边的工具，如笔、截取 */
  tools?: readonly { icon: IconName; label: string; on?: boolean; onPress: () => void; testID?: string }[];
  /** 正在用手指写字：一根手指留给笔，两根手指拖动和缩放 */
  drawing?: boolean;
  /** 右下角的小图。拿着笔时收起来，不挡工具条 */
  map?: boolean;
  /** 正在截取：拖出一块，松手出现能做的事。rect 是这页纸上的位置，0 到 1 */
  capture?: { busy?: boolean; actions: readonly { key: string; label: string }[]; onAction: (key: string, rect: ContentBox) => void; onClose: () => void } | null;
}

/** 双击一页放大：一根手指拖着看，拖过左右边就翻页，放大多少不变。 */
export function Zoom({ index, count, ratio, sealed = false, from, renderPage, renderThumb, onTurn, onExit, tools = [], drawing = false, map = true, capture }: ZoomProps) {
  const { c, w, h, tall, top, bottom, left, right, reduced } = useV3();
  const width = Math.round(w * (tall ? 1.5 : 1.1)), height = Math.round(width / ratio);
  const scale = useSharedValue(1);
  const x = useSharedValue(0), y = useSharedValue(0);
  const held = useSharedValue({ x: 0, y: 0, scale: 1, fx: 0, fy: 0 });
  const enabled = !capture;
  /** 上一次往哪边翻，新的一页就从那边进来 */
  const [side, setSide] = useState(0);
  const placed = useRef(index);

  const minX = (s: number) => { 'worklet'; return Math.min(0, w - width * s); };
  const minY = (s: number) => { 'worklet'; return Math.min(0, h - height * s); };
  const clamp = (v: number, lo: number) => { 'worklet'; return Math.max(lo, Math.min(0, v)); };

  useEffect(() => {
    const s = scale.value, moved = placed.current !== index;
    placed.current = index;
    if (sealed) {
      const cx = (w - width * s) / 2;
      x.value = moved && !reduced ? (side > 0 ? w : -width * s) : cx;
      y.value = (h - height * s) / 2;
      if (moved && !reduced) x.value = withTiming(cx, { duration: 260, easing: Easing.out(Easing.cubic) });
      return;
    }
    if (side === 0) {
      x.value = clamp(w / 2 - from.x * width, minX(1));
      y.value = clamp(h / 2 - from.y * height, minY(1));
      return;
    }
    // 翻到下一页从左上角读起，翻回上一页停在右上角
    const rest = side > 0 ? 0 : minX(s);
    // 刚拆开的就在原地，从正中挪到开头
    if (moved) x.value = reduced ? rest : side > 0 ? w : -width * s;
    y.value = moved || reduced ? 0 : withTiming(0, { duration: 260 });
    if (reduced) x.value = rest;
    else x.value = withTiming(rest, { duration: 260, easing: Easing.out(Easing.cubic) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在换页、拆开、转屏时重新摆
  }, [index, sealed, w, h]);

  const turn = (d: number) => { setSide(d); onTurn(index + d); };
  const pan = Gesture.Pan().enabled(enabled && !drawing).maxPointers(1)
    .onTouchesDown((e, manager) => { 'worklet'; if (e.pointerType === PointerType.STYLUS) manager.fail(); })
    .onStart(() => { 'worklet'; cancelAnimation(x); cancelAnimation(y); held.value = { x: x.value, y: y.value, scale: scale.value, fx: 0, fy: 0 }; })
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
    .onStart(e => { 'worklet'; cancelAnimation(x); cancelAnimation(y); held.value = { x: x.value, y: y.value, scale: scale.value, fx: e.focalX, fy: e.focalY }; })
    .onUpdate(e => {
      'worklet';
      // 两根手指中间那个点一直压着同一个字，所以也能拖
      const from = held.value, s = Math.max(1, Math.min(3, from.scale * e.scale)), k = s / from.scale;
      x.value = clamp(e.focalX - (from.fx - from.x) * k, minX(s));
      y.value = clamp(e.focalY - (from.fy - from.y) * k, minY(s));
      scale.value = s;
    });
  const twice = Gesture.Tap().enabled(enabled && !drawing).numberOfTaps(2).maxDuration(260).onEnd((_, ok) => { 'worklet'; if (ok) runOnJS(onExit)(); });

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
      {capture && <Capture {...capture} toPage={r => ({
        x: (r.x - x.value) / (width * scale.value), y: (r.y - y.value) / (height * scale.value), width: r.width / (width * scale.value), height: r.height / (height * scale.value),
      })} />}
      {!capture && <View style={[styles.abs, styles.bar, { left: 18 + left, bottom: 18 + bottom, backgroundColor: c.bg }]}>
        <IconButton testID="zoom-exit" icon="shrink" label="回到整页" onPress={onExit} />
        {tools.map(t => <IconButton key={t.label} {...t} />)}
      </View>}
      {map && <View pointerEvents="none" style={[styles.abs, styles.map, thumb, { right: 18 + right, bottom: Math.max(18, 18 + bottom), marginTop: top }]}>
        {renderThumb(index, thumb)}
        <Window x={x} y={y} scale={scale} k={thumb.width / width} w={w} h={h} />
      </View>}
    </View>
  );
}

/** 截取：在放大的页上拖一块，下面跟着出现能做的事。没拖之前框是空的，只提示一句。 */
function Capture({ busy, actions, onAction, onClose, toPage }: NonNullable<ZoomProps['capture']> & { toPage: (r: ContentBox) => ContentBox }) {
  const { c, w, h, top, bottom } = useV3();
  const [rect, setRect] = useState<ContentBox | null>(null);
  const [dragging, setDragging] = useState(false);
  const move = (x: number, y: number, dx: number, dy: number) => setRect({ x: Math.max(0, Math.min(x, x + dx)), y: Math.max(0, Math.min(y, y + dy)), width: Math.abs(dx), height: Math.abs(dy) });
  const done = () => { setDragging(false); setRect(r => (r && r.width > 24 && r.height > 24 ? r : null)); };
  const pan = Gesture.Pan().enabled(!busy).maxPointers(1).minDistance(2)
    .onStart(() => { 'worklet'; runOnJS(setDragging)(true); })
    .onUpdate(e => { 'worklet'; runOnJS(move)(e.x - e.translationX, e.y - e.translationY, e.translationX, e.translationY); })
    .onFinalize(() => { 'worklet'; runOnJS(done)(); });
  // 条子放在框的下面，放不下就放上面
  const low = !!rect && rect.y + rect.height + 84 > h - bottom;
  return (
    <View testID="capture" style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={pan}>
        <View collapsable={false} style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: rect ? undefined : 'rgba(12,17,15,.42)' }]}>
          {rect && <View testID="capture-rect" style={[styles.abs, styles.crop, { left: rect.x, top: rect.y, width: rect.width, height: rect.height }]} />}
        </View>
      </GestureDetector>
      {!rect && <View pointerEvents="none" style={[styles.abs, styles.say, { top: 24 + top }]}><Mark size={20}>拖出要截的那一块</Mark></View>}
      {!dragging && (
        <View pointerEvents="box-none" style={[styles.abs, styles.acts, !rect ? { bottom: 18 + bottom } : low ? { top: Math.max(12 + top, rect.y - 72) } : { top: rect.y + rect.height + 14 }]}>
          <View accessibilityRole="toolbar" accessibilityLabel="截下来做什么" style={[styles.bar, styles.actRow, { backgroundColor: c.sf, maxWidth: w - 24 }]}>
            {rect && actions.map(a => <TextTap key={a.key} testID={`capture-${a.key}`} label={a.label} bold disabled={busy} onPress={() => onAction(a.key, toPage(rect))} />)}
            <TextTap testID="capture-cancel" label="算了" disabled={busy} onPress={onClose} />
          </View>
        </View>
      )}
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
  fold: { position: 'absolute', top: 0 },
  number: { fontFamily: SONG, fontWeight: '400', color: INK, fontVariant: ['tabular-nums'], textAlign: 'center' },
  inkFill: { position: 'absolute', left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  inkText: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  glow: { position: 'absolute', transform: [{ rotate: '90deg' }] },
  bar: { flexDirection: 'row', padding: 6, borderRadius: 18, boxShadow: '0 10px 30px rgba(0,0,0,.35)' },
  map: { borderRadius: 6, overflow: 'hidden', boxShadow: '0 10px 30px rgba(0,0,0,.35)' },
  crop: { borderRadius: 4, boxShadow: '0 0 0 3000px rgba(12,17,15,.42), inset 0 0 0 3px #e6d35a' },
  say: { left: 0, right: 0, alignItems: 'center' },
  acts: { left: 0, right: 0, alignItems: 'center' },
  actRow: { flexWrap: 'wrap', justifyContent: 'center' },
  window: { left: 0, top: 0, boxShadow: '0 0 0 260px rgba(23,32,28,.4), inset 0 0 0 2px #f1f2ec, inset 0 0 0 4px #17201c' },
});
