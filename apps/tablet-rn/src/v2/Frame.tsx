import type { ImageSource } from 'expo-image';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { IconButton } from '../v3/kit';
import type { MicHandlers } from '../v3/mic';
import { Shell, type V3Tab } from '../v3/Shell';
import { RAIL, RAIL_TALL, useV3 } from '../v3/theme';

export type V2Section = 'book' | 'cards' | 'manual' | 'talk' | 'whisper' | 'board' | 'timeline';
type Sub = V2Section | 'truth';
const GROUPS: Record<V3Tab, readonly { key: Sub; label: string }[]> = {
  read: [{ key: 'book', label: '角色本' }, { key: 'manual', label: '手册' }, { key: 'truth', label: '真相' }],
  look: [{ key: 'cards', label: '线索' }, { key: 'board', label: '黑板' }, { key: 'timeline', label: '时间线' }],
  say: [{ key: 'talk', label: '对话' }, { key: 'whisper', label: '只给主持人' }],
};
const TABS = Object.keys(GROUPS) as V3Tab[];
const tabOf = (section: V2Section) => TABS.find(tab => GROUPS[tab].some(x => x.key === section))!;
// 每一页各有自己的 Frame，换页就重新挂载，所以「上次看到哪」只能记在外面
const last: Record<V3Tab, Sub> = { read: 'book', look: 'cards', say: 'talk' };

/** 局内每一页共用的导航和顶栏，数据来自 useSessionFrame。 */
export interface FrameProps {
  section: V2Section;
  onSection: (section: V2Section) => void;
  /** 有新内容、要亮圆点的页 */
  fresh: readonly V2Section[];
  /** 当前能去的页；不传时全部都能去 */
  availableSections?: readonly V2Section[];
  /** 真相和手册共用一页，用它切换。这本没有真相页时不传 */
  truth?: { viewing: boolean; only: boolean; onView: (truth: boolean) => void };
  seat: { name: string; avatar: ImageSource | null; admin: boolean };
  onSeat: () => void;
  onDevices: () => void;
  phase: { number: number; name: string } | null;
  onPhase: () => void;
  /** 本环节倒计时，没有就不画 */
  time?: React.ReactNode;
  network: 'online' | 'offline' | 'reconnecting' | 'back';
  onReconnect: () => void;
  onChangePc?: () => void;
  onSettings: () => void;
  /** 小游戏，不传就没有入口 */
  onGames?: () => void;
  /** 按住说，不传就没有话筒 */
  mic?: MicHandlers | null;
}

export function Frame({ tools, hideNav = false, hideChrome = false, fit = false, overlay, children, ...p }: FrameProps & {
  tools?: React.ReactNode;
  /** 安卓竖屏弹键盘时收起底部导航 */
  hideNav?: boolean;
  /** 收起导航和顶栏但不卸载内容，手势不会断 */
  hideChrome?: boolean;
  /** 第三版的页传 true：内容只占导航和顶栏以外。第二版的页自己留顶栏和底栏的位置，换完就删掉这个开关 */
  fit?: boolean;
  /** 浮在内容上面的一层，如提示、底部输入条 */
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { tall, left } = useV3();
  const tab = tabOf(p.section);
  const sub: Sub = p.section === 'manual' && p.truth && (p.truth.viewing || p.truth.only) ? 'truth' : p.section;
  last[tab] = sub;
  const subsOf = (t: V3Tab) => GROUPS[t].filter(({ key }) =>
    key === 'truth' ? !!p.truth
      : key === 'manual' && p.truth?.only ? false
        : !p.availableSections || p.availableSections.includes(key));
  const go = (key: Sub) => {
    if (key === 'manual' || key === 'truth') p.truth?.onView(key === 'truth');
    p.onSection(key === 'truth' ? 'manual' : key);
  };
  const box = fit ? undefined : hideChrome ? StyleSheet.absoluteFill
    : tall ? { left: 0, right: 0, top: 0, bottom: hideNav ? 0 : RAIL_TALL - 64 } : { left: RAIL + left, right: 0, top: 0, bottom: 0 };
  return (
    <Shell<Sub>
      tab={tab}
      onTab={next => {
        if (next === tab) return;
        const can = subsOf(next);
        go((can.find(x => x.key === last[next]) ?? can[0]!).key);
      }}
      fresh={TABS.filter(t => GROUPS[t].some(x => (p.fresh as readonly string[]).includes(x.key)))}
      seat={{ name: p.seat.name, face: p.seat.avatar }}
      onSeat={p.onSeat}
      mic={p.mic}
      onGames={p.onGames}
      now={{ text: p.phase?.name ?? '等待开局', time: p.time, onPress: p.onPhase }}
      offline={p.network === 'offline' ? { text: '和电脑断开了，正在重连', onReconnect: p.onReconnect, onChangePc: p.onChangePc }
        : p.network === 'reconnecting' ? { text: '正在重连' } : p.network === 'back' ? { text: '重新连上了' } : null}
      // 说只有一页，说给谁在输入条左边换
      subs={tab === 'say' ? undefined : subsOf(tab).map(x => ({ ...x, fresh: (p.fresh as readonly string[]).includes(x.key) }))}
      sub={sub}
      onSub={go}
      tools={<>
        {tools}
        {p.seat.admin && <IconButton testID="tool-devices-btn" icon="dev" label="查看平板设备" onPress={p.onDevices} />}
        <IconButton testID="tool-settings-btn" icon="set" label="设置" onPress={p.onSettings} />
      </>}
      bare={hideChrome}
      noRail={hideNav && tall}
      box={box}
      overlay={overlay && (box ? <View pointerEvents="box-none" style={[{ position: 'absolute' }, box]}>{overlay}</View> : overlay)}
    >
      {children}
    </Shell>
  );
}
