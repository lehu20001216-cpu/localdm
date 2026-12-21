import type { ImageSource } from 'expo-image';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Face, Icon, Mark, T, Tap } from './kit';
import { MARK, NOW, RAIL, RAIL_TALL, useV3 } from './theme';

export type V3Tab = 'read' | 'look' | 'say';
const TABS: readonly (readonly [V3Tab, string])[] = [['read', '读'], ['look', '查'], ['say', '说']];

export interface ShellProps<Sub extends string = string> {
  tab: V3Tab;
  onTab: (tab: V3Tab) => void;
  /** 有新东西的那几个，点亮小圆点 */
  fresh?: readonly V3Tab[];
  seat: { name: string; face: ImageSource | null };
  onSeat: () => void;
  /** 按住说，松手即 onMicEnd。不传 onMic 就不画话筒 */
  onMic?: () => void;
  onMicEnd?: () => void;
  /** 顶栏左边那一句：现在该干什么，点开看全部环节 */
  now: { text: string; time?: string; onPress: () => void };
  /** 断线时顶栏整条换成重连提示，看本不受影响。正在重连时不传 onReconnect */
  offline?: { text: string; onReconnect?: () => void; onChangePc?: () => void } | null;
  subs?: readonly { key: Sub; label: string; fresh?: boolean }[];
  sub?: Sub;
  onSub?: (key: Sub) => void;
  tools?: React.ReactNode;
  /** 放大读时收起导航和顶栏，内容不重新挂载 */
  bare?: boolean;
  overlay?: React.ReactNode;
  children: React.ReactNode;
}

/** 局内外框：横屏导航在左，竖屏在底。 */
export function Shell<Sub extends string>({ bare, overlay, children, ...p }: ShellProps<Sub>) {
  const { c, tall, top, bottom, left, right, w, h, main } = useV3();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <View testID="v3-main" role="main" style={[styles.abs, bare ? { left: 0, top: 0, width: w, height: h } : main]}>{children}</View>
      {!bare && <Now {...p} />}
      {!bare && (
        <View testID="v3-rail" role="navigation" accessibilityLabel="主导航"
          style={[styles.abs, styles.rail, { backgroundColor: c.bg2 }, tall
            ? { left: 0, right: 0, bottom: 0, height: RAIL_TALL + bottom, paddingBottom: bottom, paddingLeft: 28 + left, paddingRight: 28 + right, flexDirection: 'row', justifyContent: 'space-between' }
            : { left: 0, top: 0, bottom: 0, width: RAIL + left, paddingLeft: left, paddingTop: 20 + top, paddingBottom: 20 + bottom }]}>
          <Tap testID="nav-seat" accessibilityLabel={`我的座位，${p.seat.name}`} onPress={p.onSeat} hitSlop={8} style={{ borderRadius: 26 }}>
            <Face source={p.seat.face} name={p.seat.name} size={52} />
          </Tap>
          {!tall && <View style={{ height: 26 }} />}
          {TABS.map(([key, label]) => {
            const on = key === p.tab, dot = !on && p.fresh?.includes(key);
            return (
              <Tap key={key} testID={`nav-${key}`} accessibilityRole="tab" accessibilityState={{ selected: on }}
                accessibilityLabel={dot ? `${label}，有新内容` : label} onPress={() => p.onTab(key)} style={styles.tab}>
                <View style={[styles.chip, on && { backgroundColor: c.ln }]}>
                  <T song size={26} dim={on ? undefined : 3} style={{ lineHeight: 34 }}>{label}</T>
                </View>
                {dot && <View style={styles.dot} />}
              </Tap>
            );
          })}
          {!tall && <View style={{ flex: 1 }} />}
          {p.onMic && (
            <Tap testID="nav-mic" accessibilityLabel="按住问主持人" onPressIn={p.onMic} onPressOut={p.onMicEnd} hitSlop={8}
              style={[styles.mic, { backgroundColor: c.btn }]}>
              <Icon name="mic" size={25} color={c.btnf} />
            </Tap>
          )}
        </View>
      )}
      {overlay}
    </View>
  );
}

function Now<Sub extends string>({ now, offline, subs, sub, onSub, tools }: Omit<ShellProps<Sub>, 'children'>) {
  const { c, tall, top, left, right } = useV3();
  return (
    <View testID="v3-now" style={[styles.abs, styles.now, { left: (tall ? 0 : RAIL) + left, right, top, height: NOW }]}>
      {offline ? (
        <>
          <View accessibilityLiveRegion="polite" style={{ flexShrink: 1 }}><Mark>{offline.text}</Mark></View>
          {!tall && <T dim={2} lines={1}>先看本，不耽误</T>}
          <View style={{ flex: 1 }} />
          {offline.onReconnect && <Tap onPress={offline.onReconnect} style={styles.sub}><T dim={2}>现在重连</T></Tap>}
          {offline.onChangePc && <Tap onPress={offline.onChangePc} style={styles.sub}><T dim={2}>换电脑</T></Tap>}
        </>
      ) : (
        <>
          <Tap testID="nav-now" accessibilityLabel={`${now.text}，看全部环节`} onPress={now.onPress} hitSlop={{ top: 9, bottom: 9 }} style={{ flexShrink: 1 }}>
            <Mark>{now.text}</Mark>
          </Tap>
          {!!now.time && <T song bold size={22} style={{ fontVariant: ['tabular-nums'] }}>{now.time}</T>}
          <View style={{ flex: 1 }} />
          <View accessibilityRole="tablist" style={styles.row}>
            {subs?.map(x => (
              <Tap key={x.key} testID={`sub-${x.key}`} accessibilityRole="tab" accessibilityState={{ selected: x.key === sub }}
                accessibilityLabel={x.fresh ? `${x.label}，有新内容` : x.label} onPress={() => onSub?.(x.key)} style={styles.sub}>
                <T bold={x.key === sub} dim={x.key === sub ? undefined : 3}>{x.label}</T>
                {x.fresh && x.key !== sub && <View style={[styles.dot, { top: 8, right: 2 }]} />}
              </Tap>
            ))}
          </View>
          {!!subs?.length && !!tools && <View style={{ width: 1, height: 24, backgroundColor: c.ln2 }} />}
          <View style={[styles.row, { gap: 14 }]}>{tools}</View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  rail: { alignItems: 'center' },
  tab: { width: 88, height: 84, alignItems: 'center', justifyContent: 'center' },
  chip: { width: 60, height: 60, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 20, right: 20, width: 8, height: 8, borderRadius: 4, backgroundColor: MARK },
  mic: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  now: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 24, paddingRight: 18 },
  row: { flexDirection: 'row', alignItems: 'center' },
  sub: { height: 48, paddingHorizontal: 11, justifyContent: 'center' },
});
