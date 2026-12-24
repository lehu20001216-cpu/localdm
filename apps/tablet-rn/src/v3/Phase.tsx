import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LiveStatusRegion } from '../v2/kit';
import { Devices, type Device } from './Devices';
import { Button, Dialog, Face, Hold, Icon, Mark, Panel, T, Tap, TextTap, type IconName } from './kit';
import { Swap, type SwapBook } from './Swap';
import { gateText } from './talkText';
import { MARK, useV3 } from './theme';

export type PhaseCommand = 'pause' | 'replay' | 'opening' | 'ask-status' | 'ask-rules' | 'revert' | 'reveal' | 'swap' | 'restart' | 'end';
type HoldKey = 'primary' | 'revert' | 'reveal';

export interface PhaseProps {
  visible: boolean;
  onClose: () => void;
  /** 同一轮次才执行按住时看到的动作：变了就作废正在按的、收起问话 */
  scope: string;
  isAdmin: boolean;
  admins: string;
  phases: readonly string[];
  /** 还没开局是 -1 */
  current: number;
  hint?: string;
  paused?: boolean;
  /** 还差几个卡点没过 */
  checkpoints?: number;
  /** 没做完的必过卡点名称（公开议题名或第 N 项） */
  checkpointLabels?: readonly string[];
  correction?: { text: string; onConfirm?: () => void; onDismiss?: () => void } | null;
  feedback?: string | null;
  busy?: boolean;
  devices: readonly Device[];
  /** 底下那个大按钮。end 按满后还要再问一句 */
  primary: { hint: string; label: string; disabled?: boolean; end?: boolean; onDone: () => void } | null;
  holdMs?: number;
  /** 主持人正在念：别念了、接着念 */
  speech?: { paused: boolean; onToggle: () => void } | null;
  /** 现在做不了的 */
  off: (key: PhaseCommand) => boolean;
  onCommand: (key: Exclude<PhaseCommand, 'swap'>) => void;
  onAskSwap: () => void;
  /** 书目取回来才有 */
  books: readonly SwapBook[] | null;
  onSwap: (id: string) => void;
  onCloseSwap: () => void;
  onTakeover?: () => void;
  onHoldSound?: (name: 'down' | 'done') => void;
}

const ASK = {
  restart: { title: '重新开始这一局？', text: '现在的进度先存一份，再从头开始。大家重新选角色，管理员还是你。', ok: '重新开始' },
  end: { title: '结束这一局？', text: '进度会存好，所有平板回到选剧本那一页。管理员还是你。', ok: '结束' },
};

/** 带本（t41）：管理员在这里推进环节，其他人看现在到哪了。 */
export function Phase(p: PhaseProps) {
  const { c, w } = useV3();
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState<keyof typeof ASK | SwapBook | null>(null);
  const [listing, setListing] = useState(false);
  // 一次只认一个按住：另一只手再碰别的，或者按到一半局面变了，都不算
  const holding = useRef<{ key: HoldKey; scope: string } | null>(null);
  const [active, setActive] = useState<HoldKey | null>(null);
  const cancel = useCallback(() => { holding.current = null; setActive(null); }, []);
  useEffect(() => { cancel(); setAsking(null); setMore(false); }, [cancel, p.scope, p.visible]);
  useEffect(() => { if (!p.visible) setListing(false); }, [p.visible]);
  const hold = (key: HoldKey, act: () => void) => ({
    onStart: () => {
      if (p.busy || holding.current) { cancel(); return; }
      holding.current = { key, scope: p.scope };
      setActive(key);
      p.onHoldSound?.('down');
    },
    onCancel: cancel,
    onDone: () => {
      const mine = holding.current;
      if (p.busy || mine?.key !== key || mine.scope !== p.scope) return;
      cancel();
      p.onHoldSound?.('done');
      act();
    },
    holdMs: p.holdMs,
  });
  const stuck = active !== null || !!p.busy;
  const off = (key: PhaseCommand) => stuck || p.off(key);
  const holdOff = (key: 'revert' | 'reveal') => !!p.busy || p.off(key) || (active !== null && active !== key);

  const started = p.current >= 0;
  const title = p.phases[Math.max(0, p.current)] ?? '等待开局', before = started ? p.phases[p.current - 1] : undefined;
  const wide = Math.min(620, w * 0.9), inner = wide - 68;
  const big = Math.max(28, Math.min(46, inner / (title.length + 0.8)));
  const away = p.devices.filter(d => !d.online);
  const tool = (key: string, icon: IconName, label: string, onPress: () => void, disabled: boolean, on?: boolean) => (
    <Tap testID={`phase-tool-${key}`} accessibilityLabel={label} accessibilityState={on === undefined ? { disabled } : { disabled, expanded: on }} disabled={disabled} onPress={onPress} style={styles.tool}>
      <Icon name={icon} size={20} color={on ? c.fg : c.fg2} /><T size={17} bold={on} dim={on ? undefined : 2}>{label}</T>
    </Tap>
  );
  const command = (key: 'opening' | 'ask-status' | 'ask-rules', label: string) => <TextTap testID={`phase-more-${key}`} label={label} disabled={off(key)} onPress={() => p.onCommand(key)} />;
  const ask = !asking ? null : typeof asking === 'string' ? ASK[asking]
    : { title: `换成《${asking.title}》？`, text: '这局会先存着，大家重新选角色，管理员还是你。', ok: '换本' };
  const agree = () => {
    if (stuck || !asking) return;
    setAsking(null);
    if (typeof asking === 'string') { if (!p.off(asking)) p.onCommand(asking); } else p.onSwap(asking.id);
  };

  const feedback = !!p.feedback && <LiveStatusRegion mode="status" testID="phase-feedback-live"><T size={17} style={{ lineHeight: 26, marginBottom: 10 }}>{p.feedback}</T></LiveStatusRegion>;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} onTouchStart={e => { if (e.nativeEvent.touches.length > 1) cancel(); }}>
      <Panel visible={p.visible} title={p.isAdmin ? '带本' : '现在到哪了'} testID="phase" wide={620} onClose={p.onClose} onSwipe={cancel}
        head={<View style={styles.row}>
          <T size={17} dim={2} lines={1} style={{ flexShrink: 1 }}>{before ?? (started ? '刚开局' : '还没开始')}</T>
          {p.paused && <T testID="phase-paused-badge" size={17} bold>已暂停</T>}
        </View>}
        footer={p.isAdmin ? (
          <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: c.ln }}>
            {feedback}
            {more && <View testID="phase-more-subpanel" style={styles.tools}>
              {command('opening', '念开场白')}{command('ask-status', '问进度')}{command('ask-rules', '问规则')}
              <TextTap testID="phase-more-restart" label="重新开始" disabled={off('restart')} onPress={() => setAsking('restart')} />
              <TextTap testID="phase-more-end" label="结束这一局" disabled={off('end')} onPress={() => setAsking('end')} />
              <Hold testID="phase-more-reveal" key={`reveal|${p.scope}`} look="soft" label="按住公开真相" disabled={holdOff('reveal')} {...hold('reveal', () => p.onCommand('reveal'))} style={styles.reveal} />
            </View>}
            <View style={[styles.tools, { marginBottom: 14 }]}>
              {tool('pause', p.paused ? 'play' : 'pause', p.paused ? '接着玩' : '暂停', () => p.onCommand('pause'), off('pause'))}
              {p.speech ? tool('speech', p.speech.paused ? 'talk' : 'mute', p.speech.paused ? '接着念' : '别念了', p.speech.onToggle, stuck)
                : tool('replay', 're', '重念一遍', () => p.onCommand('replay'), off('replay'))}
              {tool('devices', 'dev', '平板', () => setListing(true), stuck)}
              {tool('swap', 'books', '换本', p.onAskSwap, off('swap'))}
              {tool('more', 'more', '更多', () => setMore(v => !v), stuck, more)}
            </View>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              {!!before && <Hold testID="phase-more-revert" key={`revert|${p.scope}`} look="soft" hint="按住退回" label={before} disabled={holdOff('revert')} {...hold('revert', () => p.onCommand('revert'))} style={{ width: Math.min(170, inner * 0.34), minWidth: 0, height: 88 }} />}
              <Hold testID="phase-hold-dial" key={`primary|${p.scope}`} hint={p.primary?.hint} label={p.primary?.label ?? '等主持人'} busy={p.busy}
                disabled={!p.primary || p.primary.disabled || (active !== null && active !== 'primary')} {...hold('primary', () => { if (p.primary?.end) setAsking('end'); else p.primary?.onDone(); })} style={{ flex: 1, minWidth: 0, height: 88 }} />
            </View>
          </View>
        ) : (
          <View testID="phase-player-footer" style={{ borderTopWidth: 1, borderTopColor: c.ln, paddingTop: 10 }}>
            {feedback}
            <View style={[styles.row, { minHeight: 46 }]}>
              <T size={17} dim={2} style={{ flex: 1 }}>{p.admins ? `管理员是${p.admins}` : '还没有管理员'}</T>
              {p.onTakeover && <TextTap testID="phase-takeover-admin-btn" label="换我来当管理员" bold onPress={p.onTakeover} />}
            </View>
          </View>
        )}>
        <View accessible accessibilityRole="header" accessibilityLabel={title} style={{ flexDirection: 'row', marginBottom: 20, marginLeft: -big * 0.1 }}><Mark size={big}>{title}</Mark></View>
        {!!p.hint && <T testID="phase-hint" size={18} style={{ lineHeight: 32 }}>{p.hint}</T>}
        {p.devices.length > 0 && (
          <Tap testID="phase-people" accessibilityLabel={`看谁连着${away.length ? `，${away.map(d => d.name).join('、')}没连上` : ''}`} onPress={() => setListing(true)} style={styles.people}>
            {p.devices.map(d => <View key={d.id} style={!d.online && { opacity: 0.35 }}><Face source={d.face} name={d.name} size={44} /></View>)}
            <View style={{ flexGrow: 1 }} />
            {away.length > 0 && <T size={17} dim={2}>{away.length === 1 ? `${away[0]!.name}没连上` : `${away.length} 台没连上`}</T>}
          </Tap>
        )}
        {p.isAdmin && p.correction && (
          <View testID="phase-correction-card" style={[styles.card, { backgroundColor: c.ln }]}>
            <T dim={2}>主持人想改一下</T>
            <T size={18} style={{ lineHeight: 30, marginTop: 6 }}>{p.correction.text}</T>
            <View style={[styles.row, { marginTop: 8, marginLeft: -10 }]}>
              <TextTap testID="phase-correction-confirm" label="就这么改" bold disabled={stuck || !p.correction.onConfirm} onPress={p.correction.onConfirm} />
              <TextTap testID="phase-correction-dismiss" label="不用改" disabled={stuck || !p.correction.onDismiss} onPress={p.correction.onDismiss} />
            </View>
          </View>
        )}
        {!!p.checkpoints && <LiveStatusRegion mode="status" testID="phase-checkpoint-live"><T testID="phase-checkpoint-hint" size={18} bold style={{ marginTop: 14 }}>{gateText(p.checkpoints, p.checkpointLabels)}</T></LiveStatusRegion>}
        {p.phases.length > 1 && <View testID="phase-list" style={{ marginTop: 22, marginBottom: 12 }}>
          {p.phases.map((name, k) => {
            const now = k === p.current;
            return (
              <View key={k} testID={`phase-drawer-row-${k}`} accessible accessibilityLabel={now ? `${name}，现在在这` : name} style={[styles.step, { borderTopColor: c.ln }]}>
                <View style={[styles.dot, now && { backgroundColor: MARK }]} />
                <T song bold={now} size={18} lines={1} dim={now ? undefined : k < p.current ? 3 : 2} style={{ flex: 1 }}>{name}</T>
              </View>
            );
          })}
        </View>}
      </Panel>
      {p.visible && p.books && <Swap books={p.books} onPick={setAsking} onClose={p.onCloseSwap} />}
      <Devices visible={p.visible && listing} devices={p.devices} onClose={() => setListing(false)} onTakeover={p.onTakeover && (() => { setListing(false); p.onTakeover!(); })} />
      <Dialog visible={p.visible && !!ask} title={ask?.title ?? ''} width={560} testID="phase-confirm-layer" onClose={() => setAsking(null)}>
        <T song bold size={30} style={{ lineHeight: 42 }}>{ask?.title}</T>
        <T size={18} dim={2} style={{ lineHeight: 32, marginTop: 14, marginBottom: 30 }}>{ask?.text}</T>
        <View style={[styles.row, { gap: 22 }]}>
          <Button testID="phase-confirm-ok" label={ask?.ok ?? ''} disabled={stuck} onPress={agree} />
          <TextTap testID="phase-confirm-cancel" label="算了" onPress={() => setAsking(null)} />
        </View>
      </Dialog>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6, marginLeft: -10 },
  tool: { minHeight: 46, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  reveal: { height: 46, borderRadius: 13, minWidth: 0, marginLeft: 10 },
  people: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, minHeight: 60, marginTop: 14 },
  card: { borderRadius: 16, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 8, marginTop: 14 },
  step: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 14, borderTopWidth: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
