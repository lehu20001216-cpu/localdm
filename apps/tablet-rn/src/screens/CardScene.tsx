import { ActionPressable } from '../components/ActionPressable';
import { SPACE, TYPE_SCALE, LEADING } from '../theme/design';
import { FONT } from '../theme/tokens';
import React, { useEffect, useMemo, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  SensorType,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedSensor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { groupLabel } from '../utils/clueIndex';
import { CardTitle } from './CardTitle';
import { APP_COLORS } from '../theme/appColors';
import { APP_MOTION } from '../theme/appMotion';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import {
  clamp,
  projectCard,
  projectPoint,
  splitTitle,
  titleSize,
  type Box,
  type Scene,
  type Tilt,
} from '../utils/cardScene';
import { rubberPosition, swipeSpring, swipeTarget, usePagedPosition } from '../utils/pagedPosition';
import type { ClueCard } from '../data/models';

export type Orientation = SharedValue<Tilt>;
export function DeviceTilt({ tilt }: { tilt: Orientation }) {
  const gravity = useAnimatedSensor(SensorType.GRAVITY, {
    interval: 'auto',
    adjustToInterfaceOrientation: true,
  });
  const sample = gravity.sensor;
  const anchor = useSharedValue<{ x: number; y: number; screen: number } | null>(null);
  useAnimatedReaction(
    () => sample.value,
    (g) => {
      if (!g || !Number.isFinite(g.x + g.y) || Math.hypot(g.x, g.y, g.z) < 0.1) return;
      const screen = g.interfaceOrientation;
      const base = anchor.value;
      if (!base || base.screen !== screen) {
        anchor.value = { x: g.x, y: g.y, screen };
        tilt.value = { x: 0, y: 0 };
        return;
      }
      const cfg = APP_MOTION.clueTilt;
      const dx = g.x - base.x,
        dy = g.y - base.y;
      anchor.value = { x: base.x + dx * cfg.center, y: base.y + dy * cfg.center, screen };
      const old = tilt.value;
      const x = clamp(dx * 3, -cfg.maxX, cfg.maxX),
        y = clamp(-dy * 2, -cfg.maxY, cfg.maxY);
      tilt.value = { x: old.x + (x - old.x) * cfg.follow, y: old.y + (y - old.y) * cfg.follow };
    },
  );
  // useAnimatedSensor 自带卸载清理。减弱动态/退出页面直接移除本组件。
  useEffect(
    () => () => {
      tilt.value = { x: 0, y: 0 };
    },
    [tilt],
  );
  return null;
}

type Frame = { w: number; h: number; tilt: Orientation; position: SharedValue<number>; n: number };
function Heading({ w, h, position, n, tilt, group, progress }: Frame & { group: string; progress: number }) {
  const theme = useTheme();
  const reduced = useAppReducedMotion();
  const { main, pre } = splitTitle(group);
  const size = Math.min(TYPE_SCALE.display, titleSize(main, w, h));
  const top = Math.max(152, Math.min(172, h * 0.16));
  const style = useAnimatedStyle(() => {
    const d = n - position.value;
    const a = projectPoint(w / 2 + d * w * 0.98, top + size * 0.6, -190, w, h, tilt.value);
    return {
      opacity: clamp(1.15 - Math.abs(d) * 1.15, 0, 1),
      transform: [
        { translateX: a.x - w / 2 },
        { translateY: a.y - top - size * 0.6 - 26 },
        { scale: Math.min(1, 1.15 * a.scale) },
      ],
    };
  });
  const preStyle = useAnimatedStyle(() => ({ opacity: clamp(1 - Math.abs(n - position.value) * 3.5, 0, 1) }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', width: w, alignItems: 'center', top }, style]}
    >
      <Animated.View style={[{ height: 28 }, preStyle]}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={{ fontFamily: FONT.serif, fontSize: TYPE_SCALE.body, lineHeight: LEADING.control,
            color: theme.ink2, maxWidth: w - SPACE[8] * 2 }}
        >
          {pre}
        </Text>
      </Animated.View>
      <View
        accessible
        testID={'progress-' + group}
        accessibilityRole="progressbar"
        accessibilityLabel={group + '，已翻开 ' + Math.round(progress * 100) + '%'}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
        style={{ alignItems: 'center' }}
      >
        <CardTitle name={main} progress={progress} size={size} width={w} reduced={reduced} />
      </View>
    </Animated.View>
  );
}

export type TileRender = (
  card: ClueCard,
  w: number,
  h: number,
  handlers: {
    onPressIn: () => void;
    onPressOut: () => void;
    onPress: () => void;
    active: boolean;
  },
) => React.ReactNode;
function Tile({
  w,
  h,
  position,
  n,
  tilt,
  cy,
  widest,
  count,
  index,
  box,
  selected,
  children,
  seen,
  cardId,
  number,
}: Frame & {
  number: number;
  cardId: string;
  cy: number;
  widest: number;
  count: number;
  index: number;
  box: Box;
  selected: boolean;
  children: (down: () => void, up: () => void) => React.ReactNode;
  seen: boolean;
}) {
  const theme = useTheme();
  const reduced = useAppReducedMotion();
  const lift = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    lift.value = reduced ? 0 : withTiming(selected ? 1 : 0, APP_MOTION.pressUp);
  }, [lift, reduced, selected]);
  const project = () => {
    'worklet';
    return projectCard(box, index, count, cy, widest, w, h, n - position.value, tilt.value, lift.value);
  };
  const transform = useAnimatedStyle(() => {
    const a = project();
    // Limited fan: the title, card labels and neighbouring rows stay in their measured slots.
    const offset = (box.x - w / 2) / Math.max(1, w / 2);
    const angle = Math.min(7, 900 / Math.max(1, box.w)) * offset * a.seen;
    return {
      zIndex: 2000 + Math.round(a.z),
      transform: [
        { translateX: a.x - box.w / 2 },
        { translateY: a.y - box.h / 2 + (offset * offset - 0.3) * SPACE[4] * a.seen },
        { perspective: 1250 },
        { rotateY: a.ry + 'deg' },
        { rotateX: tilt.value.y + 'deg' },
        { rotateZ: (a.rz + angle) + 'deg' },
        { scale: a.scale },
      ],
    };
  });
  const label = useAnimatedStyle(() => ({ opacity: project().seen }));
  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        {
          position: 'absolute',
          left: 0,
          top: 0,
          width: box.w,
          height: box.h,
          shadowColor: APP_COLORS.black,
          shadowOffset: { width: 0, height: SPACE[4] },
          shadowRadius: SPACE[5],
          shadowOpacity: theme.isDark ? 0.42 : 0.18,
        },
        transform,
      ]}
    >
      {children(
        () => {
          if (!reduced) lift.value = withTiming(1, APP_MOTION.pressDown);
        },
        () => {
          if (!reduced) lift.value = withTiming(0, APP_MOTION.pressUp);
        },
      )}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: box.h + 6, alignSelf: 'center',
        flexDirection: 'row', gap: SPACE[1], alignItems: 'center' }, label]}>
        <Text testID={'wall-number-' + cardId} style={[{ fontSize: TYPE_SCALE.tabular, color: theme.ink, fontWeight: '500' }, FONT.tabularNums]}>
          {number}
        </Text>
        {seen && <Text testID={'wall-seen-mark-' + cardId} style={{ fontSize: TYPE_SCALE.meta, color: theme.ink2 }}>
          已看过
        </Text>}
      </Animated.View>
    </Animated.View>
  );
}

function NextGroup({ name }: { name: string }) {
  const theme = useTheme();
  return <Text numberOfLines={2} adjustsFontSizeToFit style={{ fontSize: TYPE_SCALE.body, color: theme.ink2, fontFamily: FONT.serif }}>
    下一组　{groupLabel(name)}
  </Text>;
}

export function CardScene({
  scenes,
  current,
  w,
  h,
  tilt,
  change,
  resize,
  open,
  render,
  progress,
  highlight,
  seen,
}: {
  scenes: Scene[];
  current: number;
  w: number;
  h: number;
  tilt: Orientation;
  change: (n: number) => void;
  resize: (scale: number) => void;
  open: (card: ClueCard) => void;
  render: TileRender;
  progress: (group: string) => number;
  highlight: string | null;
  seen: (card: ClueCard) => boolean;
}) {
  const reduced = useAppReducedMotion();
  const { position, settle } = usePagedPosition(current, w + ':' + h + ':' + scenes.length, reduced);
  const start = useSharedValue(current);
  const multi = useSharedValue(false);
  const last = scenes.length - 1;
  const step = w * 0.56;
  const advance = useRef(change);
  advance.current = change;
  const commit = useRef((dest: number) => {
    settle(dest);
    advance.current(dest);
  }).current;
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-7, 7])
      .maxPointers(1)
      .onTouchesDown((e) => {
        if (e.numberOfTouches > 1) {
          multi.value = true;
          position.value = current;
        }
      })
      .onStart(() => {
        multi.value = false;
        start.value = position.value;
        position.value = start.value;
      })
      .onUpdate((e) => {
        if (e.numberOfPointers > 1) multi.value = true;
        if (!multi.value && !reduced)
          position.value = rubberPosition(
            start.value - e.translationX / step,
            Math.max(0, current - 1),
            Math.min(last, current + 1),
          );
      })
      .onEnd((e, ok) => {
        if (ok === false || multi.value) return;
        const dest = swipeTarget(current, e.translationX, e.velocityX, step * 0.16, 0, last);
        position.value = reduced
          ? dest
          : withSpring(dest, { ...swipeSpring(-e.velocityX / step), ...APP_MOTION.clueDeck });
        if (dest !== current) runOnJS(commit)(dest);
      })
      .onFinalize((_, ok) => {
        if (!ok || multi.value) position.value = reduced ? current : withSpring(current, APP_MOTION.clueDeck);
        multi.value = false;
      });
    const pinch = Gesture.Pinch()
      .onStart(() => {
        multi.value = true;
        position.value = current;
      })
      .onEnd((e, ok) => {
        if (ok !== false) runOnJS(resize)(e.scale);
      });
    return Gesture.Simultaneous(pan, pinch);
  }, [commit, current, last, multi, position, reduced, resize, start, step]);
  return (
    <GestureDetector gesture={gesture}>
      <View style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} collapsable={false}>
        {[current - 1, current, current + 1].map((n) => {
          const scene = scenes[n];
          if (!scene) return null;
          const frame = { w, h, n, tilt, position };
          const { group, items, cy, widest } = scene;
          return (
            <React.Fragment key={items[0]!.card.cardId}>
              <Heading {...frame} group={group} progress={progress(group)} />
              {items.map(({ card, x, y, w: width, h: height }, i) => (
                <Tile
                  key={card.cardId}
                  cardId={card.cardId}
                  number={card.sourceOrder}
                  {...frame}
                  cy={cy}
                  widest={widest}
                  index={i}
                  count={items.length}
                  box={{ x, y, w: width, h: height }}
                  selected={highlight === card.cardId}
                  seen={seen(card)}
                >
                  {(down, up) =>
                    render(card, width, height, {
                      onPressIn: down,
                      onPressOut: up,
                      active: n === current,
                      onPress: () => (n === current ? open(card) : change(n)),
                    })
                  }
                </Tile>
              ))}
            </React.Fragment>
          );
        })}
        {scenes[current + 1] && (
          <ActionPressable accessibilityRole="button" accessibilityLabel={'接下来 ' + scenes[current + 1]!.group}
            onPress={() => change(current + 1)}
            style={{ position: 'absolute', right: 24, top: 86, width: Math.max(120, w - 670),
              minHeight: 48, justifyContent: 'center', alignItems: 'flex-end' }}>
            <NextGroup name={scenes[current + 1]!.group} />
          </ActionPressable>
        )}
        {[-1, 1].map(
          (delta) =>
            scenes[current + delta] && (
              <Pressable
                key={delta}
                accessibilityRole="button"
                accessibilityLabel={delta < 0 ? '上一组' : '下一组'}
                onPress={() => change(current + delta)}
                style={{
                  position: 'absolute',
                  zIndex: 5000,
                  width: 48,
                  height: h * 0.3,
                  top: h * 0.41,
                  ...(delta < 0 ? { left: 0 } : { right: 0 }),
                }}
              />
            ),
        )}
      </View>
    </GestureDetector>
  );
}
