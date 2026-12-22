import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector, PointerType } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { type KeyDownEventLike, webKeyProps } from '../v2/kit';
import { Shade, Tap } from './kit';
import { angularVelocity, dragAngle, firstPageOf, settleAngle, spreadOf, springStep } from './pageFlip';
import { useV3 } from './theme';

/** 当前这一对的前后各留两张纸，图片一直挂着，翻的时候只改角度。 */
const SPARE = 2;
const DEPTH = 5200;
/** 书两侧也能起手、能点的宽度 */
export const SIDE = 32;

interface Flight { to: number; v: number }
interface Pose {
  /** 正在动的那几张的角度；不在里面的按 at 推出来 */
  angle: Record<number, number>;
  run: Record<number, Flight>;
  /** 已经翻过去几张（落定后的目标） */
  at: number;
  /** 手指正捏着哪一张，-1 是没有 */
  held: number;
}
function angleOf(pose: Pose, leaf: number) {
  'worklet';
  return pose.angle[leaf] ?? (leaf < pose.at ? 180 : 0);
}

export interface FlipBookProps {
  /** 总页数，封面也算 */
  count: number;
  /** 当前页，从 0 数；两页并排时是这一对里靠前的那页 */
  index: number;
  onIndex: (index: number) => void;
  two: boolean;
  page: { width: number; height: number };
  /**
   * 画一页。这里画出来的东西会被拍成一张图片常驻，翻的时候直接转这张图，
   * 所以笔迹也要画在里面；要点的按钮（封页）也可以放。
   */
  renderPage: (index: number) => React.ReactNode;
  /** 最多能翻到哪页，比如还没拆的那一页。默认最后一页 */
  last?: number;
  /** 能写字的画布，盖在落定的这一对上面；翻动时自动藏起来 */
  live?: React.ReactNode;
  /** 正在用手指写字时关掉手势 */
  enabled?: boolean;
  /** 拿着笔时鼠标也是用来写的，不翻页 */
  mouseWrites?: boolean;
  /** 点左右边缘翻页 */
  tapToFlip?: boolean;
  /** 直接换页，不要翻的动作 */
  swap?: boolean;
  /** 夜读：书口跟着变暗 */
  night?: boolean;
  /** 双击放大。x、y 是点在这一页上的位置，0 到 1 */
  onZoom?: (index: number, x: number, y: number) => void;
}

export function FlipBook({ count, index, onIndex, two, page, renderPage, last = count - 1, live, enabled = true, mouseWrites = false, tapToFlip = false, swap = false, night = false, onZoom }: FlipBookProps) {
  const reduced = useV3().reduced || swap;
  const { width: W, height: H } = page;
  const spread = spreadOf(Math.min(index, last), two);
  const end = spreadOf(last, two);
  const pose = useSharedValue<Pose>({ angle: {}, run: {}, at: spread, held: -1 });
  /** 界面线程已经挂好图片、画布也对得上的那一对 */
  const mounted = useSharedValue(spread);
  const letGo = useSharedValue(0);
  const drag = useSharedValue({ start: 0, x: 0, forward: true, picked: false, heading: 0 });

  // 每一对换新的时候 React 才重新渲染一次，发生在落定以后
  const told = useRef(spread);
  const latest = useRef({ onIndex, onZoom });
  useEffect(() => { latest.current = { onIndex, onZoom }; });
  const tell = useCallback((next: number) => {
    if (told.current === next) return;
    told.current = next;
    latest.current.onIndex(firstPageOf(next, two));
  }, [two]);
  const zoom = useCallback((i: number, x: number, y: number) => latest.current.onZoom?.(i, x, y), []);

  /** 松手或点按：第 k 张飞到 to。每张各飞各的，可以连着翻，也可以半路抓回来。 */
  const fly = useCallback((k: number, to: number, v: number) => {
    'worklet';
    let idle = true;
    pose.modify(p => {
      'worklet';
      idle = Object.keys(p.run).length === 0;
      p.angle[k] = angleOf(p, k);
      p.at = to === 180 ? k + 1 : k;
      p.held = -1;
      // 减弱动态效果时直接到位
      if (reduced) { delete p.angle[k]; delete p.run[k]; }
      else p.run[k] = { to, v };
      return p;
    });
    if (reduced) { runOnJS(tell)(pose.value.at); return; }
    if (!idle) return;
    let before = 0;
    const tick = (now: number) => {
      const dt = before ? Math.min(0.032, (now - before) / 1000) : 0.016;
      before = now;
      let landed = false, flying = false;
      pose.modify(p => {
        'worklet';
        for (const key of Object.keys(p.run)) {
          const n = Number(key), f = p.run[n]!;
          const next = springStep(angleOf(p, n), f.v, f.to, dt);
          if (next.done) { delete p.run[n]; delete p.angle[n]; landed = true; }
          else { p.angle[n] = next.angle; f.v = next.velocity; flying = true; }
        }
        return p;
      });
      if (landed) runOnJS(tell)(pose.value.at);
      if (flying) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [pose, reduced, tell]);

  /** 往后或往前要动的是哪一张；图片还没挂好的不动，宁可不翻也不翻出白页 */
  const leafFor = useCallback((forward: boolean) => {
    'worklet';
    const k = forward ? pose.value.at : pose.value.at - 1;
    const ready = k >= mounted.value - SPARE && k < mounted.value + SPARE;
    return k >= 0 && k < end && ready ? k : -1;
  }, [end, mounted, pose]);

  const step = useCallback((forward: boolean) => {
    'worklet';
    const k = leafFor(forward);
    if (k >= 0) fly(k, forward ? 180 : 0, 0);
  }, [fly, leafFor]);

  // 外面改了页（跳页、换成一页一页）：相邻的照样翻，远的直接到
  const layout = useRef(two);
  useEffect(() => {
    const before = told.current, same = layout.current === two;
    told.current = spread;
    layout.current = two;
    mounted.value = spread;
    if (same && before === spread) return;
    if (same && Math.abs(spread - before) === 1) fly(Math.min(before, spread), spread > before ? 180 : 0, 0);
    else pose.value = { angle: {}, run: {}, at: spread, held: -1 };
  }, [fly, mounted, pose, spread, two]);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan().enabled(enabled).maxPointers(1).activeOffsetX([-6, 6]).failOffsetY([-24, 24])
      .onTouchesDown((e, manager) => {
        'worklet';
        // 笔随时能写，不翻页
        if (e.pointerType === PointerType.STYLUS || (mouseWrites && e.pointerType === PointerType.MOUSE)) manager.fail();
      })
      .onStart(() => {
        'worklet';
        drag.value = { start: 0, x: 0, forward: true, picked: false, heading: 0 };
      })
      .onUpdate(e => {
        'worklet';
        // 刚激活时位移是 0，看不出往哪边，等真正动了再定翻哪一张
        if (!drag.value.picked) {
          if (Math.abs(e.translationX) < 1) return;
          const forward = e.translationX < 0, k = leafFor(forward);
          drag.value = { start: k < 0 ? 0 : angleOf(pose.value, k), x: e.translationX, forward, picked: true, heading: 0 };
          if (k < 0) return;
          pose.modify(p => {
            'worklet';
            p.angle[k] = angleOf(p, k);
            delete p.run[k];
            p.held = k;
            return p;
          });
        }
        const k = pose.value.held;
        if (k < 0) return;
        const a = dragAngle(drag.value.start, e.translationX - drag.value.x, W), was = angleOf(pose.value, k);
        if (a !== was) drag.value = { ...drag.value, heading: a > was ? 1 : -1 };
        pose.modify(p => {
          'worklet';
          p.angle[k] = a;
          return p;
        });
      })
      .onFinalize(e => {
        'worklet';
        if (drag.value.picked) letGo.value = Date.now();
        drag.value = { ...drag.value, picked: false };
        const k = pose.value.held;
        if (k < 0) return;
        const a = angleOf(pose.value, k), raw = angularVelocity(e.velocityX, a, W);
        // 拖过去又拖回来时，系统给的速度可能还是前一段的，和最后的走向相反就不算
        const v = raw * drag.value.heading > 0 ? raw : 0;
        fly(k, settleAngle(a, v, drag.value.forward ? 1 : -1), v);
      });
    const twice = Gesture.Tap().enabled(enabled).numberOfTaps(2).maxDuration(260).onEnd((e, ok) => {
      'worklet';
      if (!ok) return;
      const x = e.x - SIDE, right = two && x >= W;
      if (x < 0 || x > (two ? 2 * W : W)) return;
      const i = two ? pose.value.at * 2 - (right ? 0 : 1) : pose.value.at;
      if (i >= 0 && i < count) runOnJS(zoom)(i, (x - (right ? W : 0)) / W, e.y / H);
    });
    const once = Gesture.Tap().enabled(enabled && tapToFlip).maxDuration(260).onEnd((e, ok) => {
      'worklet';
      const at = (e.x - SIDE) / (two ? 2 * W : W);
      if (ok && (at < 0.28 || at > 0.72)) step(at > 0.5);
    });
    return Gesture.Race(pan, Gesture.Exclusive(twice, once));
  }, [H, W, count, drag, enabled, fly, leafFor, letGo, mouseWrites, pose, step, tapToFlip, two, zoom]);

  /** 从书边起手拖完，松手时按钮也会收到一次点击，不能再多翻一页 */
  const press = (forward: boolean) => { if (Date.now() - letGo.value > 350) step(forward); };
  const onKey = (e: KeyDownEventLike) => {
    const key = e.key ?? e.nativeEvent?.key;
    if (!enabled || (key !== 'ArrowLeft' && key !== 'ArrowRight')) return;
    e.preventDefault?.();
    step(key === 'ArrowRight');
  };

  const liveStyle = useAnimatedStyle(() => {
    const p = pose.value;
    const still = p.held < 0 && Object.keys(p.run).length === 0 && p.at === mounted.value;
    return { opacity: still ? 1 : 0 };
  });

  // 右边一摞是各张的正面，左边一摞是背面。两摞各自的上下次序固定，翻的时候不用改层级
  const hinge = SIDE + (two ? W : 0), total = two ? 2 * W : W;
  // 封面左边、最后一页右边没有纸，底座也不画
  const noLeft = two && spread === 0, noRight = two && spread * 2 >= count;
  // 左右的厚度跟着读到哪里变
  const read = count > 1 ? index / (count - 1) : 0;
  const before = Math.round(4 + 14 * read), after = Math.round(4 + 14 * (1 - read));
  const right: number[] = [], left: number[] = [];
  for (let k = Math.min(end, spread + SPARE); k >= Math.max(0, spread - SPARE); k--) right.push(k);
  if (two) for (let k = Math.max(0, spread - SPARE - 1); k < Math.min(end, spread + SPARE); k++) left.push(k);

  return (
    <GestureDetector gesture={gesture}>
      <View testID="v3-book" collapsable={false} {...webKeyProps(onKey)} style={{ width: total + SIDE * 2, height: H }}>
        <View style={[styles.base, { left: noLeft ? hinge : SIDE - before, right: noRight ? SIDE + W : SIDE - after }]}>
          {!noLeft && <Edge width={before} night={night} />}
          <View style={{ flex: 1 }} />
          {!noRight && <Edge width={after} night={night} />}
        </View>
        {left.map(k => k * 2 + 1 < count && (
          <Sheet key={`b${k}`} pose={pose} leaf={k} back top={k === spread - 1} x={SIDE} width={W} height={H}>{renderPage(k * 2 + 1)}</Sheet>
        ))}
        {right.map(k => (two ? k * 2 : k) < count && (
          <Sheet key={`f${k}`} pose={pose} leaf={k} top={k === spread} x={hinge} width={W} height={H}>{renderPage(two ? k * 2 : k)}</Sheet>
        ))}
        {two && (
          <View pointerEvents="none" style={[styles.gutter, { left: SIDE + W - 35 }]}>
            <Shade stops={[[0, 0], [0.48, 0.14], [0.5, 0.2], [0.54, 0.08], [1, 0]]} />
          </View>
        )}
        {live && <Animated.View style={[styles.live, { width: total }, liveStyle]} pointerEvents="box-none">{live}</Animated.View>}
        {/* 点书的厚度边也能翻，读屏也靠它们 */}
        <Tap testID="page-prev" accessibilityLabel="上一页" disabled={spread <= 0} onPress={() => press(false)} style={[styles.side, { left: 0 }]} />
        <Tap testID="page-next" accessibilityLabel="下一页" disabled={spread >= end} onPress={() => press(true)} style={[styles.side, { right: 0 }]} />
      </View>
    </GestureDetector>
  );
}

/** 书口：一叠纸的侧面。 */
function Edge({ width, night }: { width: number; night: boolean }) {
  return (
    <View style={[styles.edge, { width }, night && { backgroundColor: '#39433e' }]}>
      {Array.from({ length: Math.ceil(width / 3) }, (_, k) => <View key={k} style={[styles.line, night && { backgroundColor: '#26302c' }]} />)}
    </View>
  );
}

const WEB = Platform.OS === 'web';

interface SheetProps { pose: SharedValue<Pose>; leaf: number; back?: boolean; /** 落定后露在最上面的那一面，只有它能点 */ top: boolean; x: number; width: number; height: number; children: React.ReactNode }

/** 一张纸的一面。里面拍成图片，外面只转角度、改影子浓淡。 */
function Sheet({ pose, leaf, back = false, top, x, width, height, children }: SheetProps) {
  const turn = useAnimatedStyle(() => {
    const a = angleOf(pose.value, leaf);
    const shown = back === a > 90;
    return {
      opacity: shown ? 1 : 0,
      // 网页上 pointerEvents 管不到图片里层，翻过去的那面看不见也会挡住点击
      ...(WEB ? { visibility: shown ? 'visible' : 'hidden' } : null),
      transform: [{ perspective: DEPTH }, { rotateY: `${back ? 180 - a : -a}deg` }],
    };
  });
  const dark = useAnimatedStyle(() => ({ opacity: 0.5 * Math.sin((angleOf(pose.value, leaf) * Math.PI) / 180) }));
  return (
    <Animated.View pointerEvents={top ? 'box-none' : 'none'}
      style={[{ position: 'absolute', left: x, top: 0, width, height, transformOrigin: back ? 'right center' : 'left center' }, turn]}>
      <View shouldRasterizeIOS renderToHardwareTextureAndroid style={StyleSheet.absoluteFill}>{children}</View>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, dark]}>
        <Shade color="#000000" stops={back ? [[0, 0.9], [1, 0.35]] : [[0, 0.35], [1, 0.9]]} />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  gutter: { position: 'absolute', top: 0, bottom: 0, width: 70 },
  side: { position: 'absolute', top: 0, bottom: 0, width: SIDE },
  base: { position: 'absolute', top: 0, bottom: 0, flexDirection: 'row', borderRadius: 2, boxShadow: '0 22px 50px rgba(0,0,0,.42)' },
  live: { position: 'absolute', left: SIDE, top: 0, bottom: 0 },
  edge: { flexDirection: 'row', gap: 2, backgroundColor: '#d9d8cd', overflow: 'hidden', borderRadius: 2 },
  line: { width: 1, backgroundColor: '#b9b9ac' },
});
