import type { ImageSource } from 'expo-image';
import React, { useRef } from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import { Face, Icon, IconButton, Mark, T, Tap } from './kit';
import { micProps, type MicHandlers } from './mic';
import { INK, MARK, NOW, RAIL, RAIL_TALL, useV3 } from './theme';

export type V3Tab = 'read' | 'look' | 'say';
const TABS: readonly (readonly [V3Tab, string])[] = [['read', '读'], ['look', '查'], ['say', '说']];

export interface ShellProps<Sub extends string = string> {
  tab: V3Tab;
  onTab: (tab: V3Tab) => void;
  /** 有新东西的那几个，点亮小圆点 */
  fresh?: readonly V3Tab[];
  seat: { name: string; face: ImageSource | null };
  onSeat: () => void;
  /** 等人时玩一把。常驻左下角，不传就不画 */
  onGames?: () => void;
  /** 按住说。不传就不画话筒 */
  mic?: MicHandlers | null;
  /** 顶栏左边那一句：现在该干什么，点开看全部环节 */
  now: { text: string; time?: React.ReactNode; onPress: () => void };
  /** 断线时左边那句换成重连提示，换页和工具照常。正在重连时不传 onReconnect */
  offline?: { text: string; onReconnect?: () => void; onChangePc?: () => void } | null;
  subs?: readonly { key: Sub; label: string; fresh?: boolean }[];
  sub?: Sub;
  onSub?: (key: Sub) => void;
  tools?: React.ReactNode;
  /** 放大读时收起导航和顶栏，内容不重新挂载 */
  bare?: boolean;
  /** 只收起导航，如安卓竖屏弹出键盘时 */
  noRail?: boolean;
  /** 内容占的位置，默认是导航和顶栏以外 */
  box?: ViewStyle;
  overlay?: React.ReactNode;
  children: React.ReactNode;
}

/** 局内外框：横屏导航在左，竖屏在底。 */
export function Shell<Sub extends string>({ bare, noRail, box, overlay, children, ...p }: ShellProps<Sub>) {
  const { c, tall, top, bottom, left, right, w, h, now, main } = useV3();
  const mainRef = useRef<React.ComponentRef<typeof View>>(null);
  const games = p.onGames && <IconButton testID="nav-games" icon="game" label="小游戏" onPress={p.onGames} />;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      {Platform.OS === 'web' && !bare && <SkipLink onPress={() => mainRef.current?.focus()} />}
      <View ref={mainRef} testID="v3-main" role="main" {...WEB_FOCUSABLE} style={[styles.abs, box ?? (bare ? { left: 0, top: 0, width: w, height: h } : main)]}>{children}</View>
      {!bare && <Now {...p} rows={!box && now > NOW} />}
      {!bare && !noRail && (
        <View testID="v3-rail" role="navigation" accessibilityLabel="主导航"
          style={[styles.abs, styles.rail, { backgroundColor: c.bg2 }, tall
            ? { left: 0, right: 0, bottom: 0, height: RAIL_TALL + bottom, paddingBottom: bottom, paddingLeft: 28 + left, paddingRight: 28 + right, flexDirection: 'row', justifyContent: 'space-between' }
            : { left: 0, top: 0, bottom: 0, width: RAIL + left, paddingLeft: left, paddingTop: 20 + top, paddingBottom: 20 + bottom }]}>
          <Tap testID="nav-seat" accessibilityLabel={`我的座位，${p.seat.name}`} onPress={p.onSeat} hitSlop={8} style={{ borderRadius: 26 }}>
            <Face source={p.seat.face} name={p.seat.name} size={52} />
          </Tap>
          {tall && games}
          {!tall && <View style={{ height: 26 }} />}
          <View accessibilityRole="tablist" style={tall && styles.tabsTall}>{TABS.map(([key, label]) => {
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
          })}</View>
          {!tall && <View style={{ flex: 1 }} />}
          {!tall && games && <View style={{ marginBottom: 14 }}>{games}</View>}
          {p.mic && (
            <View testID="nav-mic" {...micProps(p.mic)} hitSlop={8} style={[styles.mic, { backgroundColor: c.btn }]}>
              <Icon name="mic" size={25} color={c.btnf} />
            </View>
          )}
        </View>
      )}
      {overlay}
    </View>
  );
}

/** 网页上键盘用户按一次 Tab 就能跳过导航，平时看不见。 */
function SkipLink({ onPress }: { onPress: () => void }) {
  const [shown, setShown] = React.useState(false);
  return (
    <Tap testID="skip-to-main" accessibilityRole="link" accessibilityLabel="跳到主内容" onPress={onPress}
      onFocus={() => setShown(true)} onBlur={() => setShown(false)} style={[styles.abs, styles.skip, { opacity: shown ? 1 : 0, pointerEvents: shown ? 'auto' : 'none' }]}>
      <T bold style={{ color: INK }}>跳到主内容</T>
    </Tap>
  );
}

function Now<Sub extends string>({ now, offline, subs, sub, onSub, tools, rows }: Omit<ShellProps<Sub>, 'children'> & { rows: boolean }) {
  const { c, tall, top, left, right, main } = useV3();
  return (
    <View testID="v3-now" role="banner" style={[styles.abs, styles.now, { left: (tall ? 0 : RAIL) + left, right, top, height: rows ? main.top - top : NOW }, rows && styles.rows]}>
      <Tap testID="nav-phase" accessibilityLabel={`${offline ? `${offline.text}，` : ''}${now.text}，看全部环节`} accessibilityLiveRegion="polite"
        onPress={now.onPress} hitSlop={{ top: 9, bottom: 9 }} style={{ flexShrink: 1 }}>
        <Mark>{offline?.text ?? now.text}</Mark>
      </Tap>
      {offline ? (
        <>
          {offline.onReconnect && <Tap testID="nav-reconnect" onPress={offline.onReconnect} style={styles.sub}><T dim={2}>现在重连</T></Tap>}
          {!tall && offline.onChangePc && <Tap onPress={offline.onChangePc} style={styles.sub}><T dim={2}>换电脑</T></Tap>}
        </>
      ) : now.time}
      <View style={rows ? { width: '100%' } : { flex: 1 }} />
      <View accessibilityRole="tablist" style={[styles.row, rows && { marginLeft: -11, flex: 1 }]}>
        {subs?.map(x => (
          <Tap key={x.key} testID={`sub-${x.key}`} accessibilityRole="tab" accessibilityState={{ selected: x.key === sub }}
            accessibilityLabel={x.fresh ? `${x.label}，有新内容` : x.label} onPress={() => onSub?.(x.key)} style={styles.sub}>
            <T bold={x.key === sub} dim={x.key === sub ? undefined : 3}>{x.label}</T>
            {x.fresh && x.key !== sub && <View style={[styles.dot, { top: 8, right: 2 }]} />}
          </Tap>
        ))}
      </View>
      {!!subs?.length && !!tools && <View style={{ width: 1, height: 24, backgroundColor: c.ln2 }} />}
      <View style={styles.row}>{tools}</View>
    </View>
  );
}

// 内容区只在网页上能接焦点，给「跳到主内容」用
const WEB_FOCUSABLE = Platform.OS === 'web' ? { tabIndex: -1 as const } : null;

const styles = StyleSheet.create({
  skip: { top: 12, left: 16, zIndex: 9, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 12, backgroundColor: MARK },
  tabsTall: { flex: 1, flexDirection: 'row', justifyContent: 'space-evenly' },
  abs: { position: 'absolute' },
  rail: { alignItems: 'center' },
  tab: { width: 88, height: 84, alignItems: 'center', justifyContent: 'center' },
  chip: { width: 60, height: 60, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 20, right: 20, width: 8, height: 8, borderRadius: 4, backgroundColor: MARK },
  mic: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center' },
  now: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 24, paddingRight: 18 },
  rows: { flexWrap: 'wrap', alignContent: 'center', rowGap: 0 },
  row: { flexDirection: 'row', alignItems: 'center' },
  sub: { height: 48, paddingHorizontal: 11, justifyContent: 'center' },
});
