import { Image } from 'expo-image';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Hold, Panel, Seg, Switch, T, Tap, TextTap } from './kit';
import { TINT, type Tone } from './Reader';
import { INK, MARK, PAPER, SONG, useV3 } from './theme';

export interface SettingsProps {
  visible: boolean;
  onClose: () => void;
  tone: Tone;
  onTone: (tone: Tone) => void;
  two: boolean;
  onTwo: (two: boolean) => void;
  /** 翻页：跟手的书页，还是直接换 */
  turn: 'book' | 'swap';
  onTurn: (turn: 'book' | 'swap') => void;
  tapToFlip: boolean;
  onTapToFlip: (on: boolean) => void;
  trim: boolean;
  onTrim: (on: boolean) => void;
  finger: boolean;
  onFinger: (on: boolean) => void;
  /** 系统开了「减弱动态效果」时传 locked，开关点不动 */
  motion: { on: boolean; locked?: boolean; onChange: (on: boolean) => void };
  theme: 'night' | 'day' | 'sys';
  onTheme: (theme: 'night' | 'day' | 'sys') => void;
  glass: 'clear' | 'regular' | 'solid';
  onGlass: (glass: 'clear' | 'regular' | 'solid') => void;
  /** text 如「412 MB」或出错原因；没连过电脑、不能检查时不传 onCheck */
  offline: { text: string; busy?: boolean; onCheck?: () => void; onCancel?: () => void; onClear?: () => void };
  wallpaper: { uri: string | null; busy?: boolean; error?: string | null; onPick?: () => void; onReset?: () => void };
  /** 这局的记录 */
  records?: { busy?: boolean; onList: () => void; onData: () => void } | null;
  onPlay?: () => void;
  reset?: { busy?: boolean; onReset: () => void } | null;
}

const TONES: readonly (readonly [Tone, string])[] = [['orig', '原色'], ['eye', '米黄'], ['soft', '柔光'], ['night', '夜读']];

/** 设置（t44）。看书常用的在上面，存储和外观往下滚，恢复默认在最底下。 */
export function Settings(p: SettingsProps) {
  const { c } = useV3();
  const [resetting, setResetting] = useState(false);
  const row = (label: string, right: React.ReactNode, key?: string) => (
    <View key={key ?? label} style={[styles.row, { borderColor: c.ln }]}>
      <T bold size={17} style={{ flexGrow: 1 }}>{label}</T>
      <View style={styles.right}>{right}</View>
    </View>
  );
  const flip = (label: string, on: boolean, onChange: (on: boolean) => void, id: string, disabled?: boolean) => (
    <View style={{ borderTopWidth: 1, borderColor: c.ln }}><Switch testID={`set-${id}`} label={label} on={on} onChange={onChange} disabled={disabled} /></View>
  );
  const close = () => { setResetting(false); p.onClose(); };
  return (
    <Panel visible={p.visible} title="看着舒服点" onClose={close} testID="settings">
      <View accessibilityRole="radiogroup" accessibilityLabel="纸色" style={styles.tones}>
        {TONES.map(([tone, label]) => {
          const on = tone === p.tone;
          return (
            <Tap key={tone} testID={`set-tone-${tone}`} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={label} onPress={() => { if (!on) p.onTone(tone); }} style={{ flex: 1, alignItems: 'center', gap: 10 }}>
              <View style={[styles.tone, { backgroundColor: tone === 'night' ? '#26302c' : PAPER, boxShadow: on ? `0 0 0 3px ${c.sf}, 0 0 0 6px ${MARK}` : `0 0 0 1px ${c.ln2}` }]}>
                <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 13, lineHeight: 23, color: tone === 'night' ? '#d9d4c4' : INK }}>雾从走廊尽头漫过来</Text>
                <View style={[StyleSheet.absoluteFill, { backgroundColor: TINT[tone] }]} />
              </View>
              <T bold={on} dim={on ? undefined : 2}>{label}</T>
            </Tap>
          );
        })}
      </View>
      {row('一次看', <Seg testID="set-pages" label="一次看几页" items={[['one', '一页'], ['two', '两页']]} value={p.two ? 'two' : 'one'} onChange={v => p.onTwo(v === 'two')} />)}
      {row('翻页', <Seg testID="set-turn" label="怎么翻页" items={[['book', '像翻书'], ['swap', '直接换']]} value={p.turn} onChange={p.onTurn} />)}
      {flip('点左右边也翻页', p.tapToFlip, p.onTapToFlip, 'tap')}
      {flip('裁掉白边，字大一点', p.trim, p.onTrim, 'trim')}
      {flip('角色本里手指也能写', p.finger, p.onFinger, 'finger')}
      {flip('动效', p.motion.on, p.motion.onChange, 'motion', p.motion.locked)}
      {row('屏幕', <Seg testID="set-theme" label="屏幕亮暗" items={[['night', '熄灯'], ['day', '亮灯'], ['sys', '跟系统']]} value={p.theme} onChange={p.onTheme} />)}
      {row('存在本机', <>
        <T size={15} dim={2} testID="set-offline">{p.offline.text}</T>
        {p.offline.busy ? <TextTap label="停下" onPress={p.offline.onCancel} />
          : <>{p.offline.onCheck && <TextTap label="检查" onPress={p.offline.onCheck} />}{p.offline.onClear && <TextTap label="清掉" onPress={p.offline.onClear} />}</>}
      </>)}
      {row('壁纸', <>
        {p.wallpaper.uri && <Image source={{ uri: p.wallpaper.uri }} alt="现在的壁纸" style={styles.wall} />}
        <TextTap label={p.wallpaper.busy ? '正在换' : '选照片'} disabled={p.wallpaper.busy} onPress={p.wallpaper.onPick} />
        {p.wallpaper.uri && <TextTap label="用回原来的" disabled={p.wallpaper.busy} onPress={p.wallpaper.onReset} />}
      </>)}
      {!!p.wallpaper.error && <View accessibilityRole="alert"><T size={15} dim={2} style={{ paddingBottom: 14 }}>{p.wallpaper.error}</T></View>}
      {row('浮着的按钮', <Seg testID="set-glass" label="浮着的按钮" items={[['clear', '清透'], ['regular', '磨砂'], ['solid', '实色']]} value={p.glass} onChange={p.onGlass} />)}
      <View style={[styles.links, { borderColor: c.ln }]}>
        {p.onPlay && <TextTap testID="set-play" label="玩会儿小游戏" onPress={() => { close(); p.onPlay?.(); }} />}
        {p.records && <TextTap testID="set-list" label="导出这局的榜单" disabled={p.records.busy} onPress={p.records.onList} />}
        {p.records && <TextTap testID="set-data" label="导出这局的数据" disabled={p.records.busy} onPress={p.records.onData} />}
        {p.reset && !resetting && <TextTap testID="set-reset" label={p.reset.busy ? '正在清' : '恢复默认'} disabled={p.reset.busy} onPress={() => setResetting(true)} />}
      </View>
      {p.reset && resetting && (
        <View testID="set-reset-ask" accessibilityRole="alert" style={{ gap: 16, paddingBottom: 20 }}>
          <T size={16} dim={2} style={{ lineHeight: 26 }}>这台平板上写的字、便签、收藏、时间线、黑板、翻卡记录、下载的本子和壁纸都会清掉，找不回来。</T>
          <Hold testID="set-reset-hold" label="按住，全部清掉" holdMs={1200} busy={p.reset.busy} onDone={() => { setResetting(false); p.reset?.onReset(); }} />
          <View style={{ alignSelf: 'center' }}><TextTap label="先留着" onPress={() => setResetting(false)} /></View>
        </View>
      )}
    </Panel>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 62, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, borderTopWidth: 1, paddingVertical: 7 },
  right: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  tones: { flexDirection: 'row', gap: 18, padding: 6, marginBottom: 20 },
  tone: { width: '100%', height: 118, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 10, overflow: 'hidden' },
  wall: { width: 44, height: 44, borderRadius: 8, marginRight: 6 },
  links: { flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 1, paddingVertical: 10, marginLeft: -10 },
});
