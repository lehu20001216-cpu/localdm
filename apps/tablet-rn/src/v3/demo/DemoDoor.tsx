import type { ImageSource } from 'expo-image';
import React, { useState } from 'react';
import { Connect } from '../Connect';
import { Download, type DownloadProps } from '../Download';
import { Leave } from '../Leave';
import { Shelf, type TopBarProps, Wait, type WaitState } from '../Lobby';

/** 开局前的样张：t01、t02、t03、t04、t08、t09、t47、t51，door- 开头的是其余状态。 */
export const isDoor = (state: string) => /^(t0[1-489]|t47|t51|door-)/.test(state);

const noop = () => {};
const BOOKS = [['请将我深埋', 6, 300, '剧-深埋'], ['血色唐人街', 6, 240, '剧-唐人街'], ['瑾园孤花', 6, 270, '剧-瑾园'], ['年轮', 5, 0, ''], ['孽岛疑云', 5, 0, ''], ['加个V呗', 4, 0, '']] as const;

export function DemoDoor({ state, file }: { state: string; file: (name: string) => ImageSource }) {
  const [code, setCode] = useState(state === 't02' ? '482' : state === 'door-code' ? '48' : '');
  const [mode, setMode] = useState<'code' | 'address'>(state === 't02' || state === 'door-ip' ? 'address' : 'code');
  const [address, setAddress] = useState('192.168.1.20:5188');
  const [index, setIndex] = useState(0);
  const [size, setSize] = useState<number | null>(null);
  const [leaving, setLeaving] = useState(state === 't47');
  const [picked, setPicked] = useState(false);
  const [covers] = useState(() => new Map(BOOKS.map(b => [b[0], b[3] ? file(b[3]) : null])));
  const bar: TopBarProps = { onChangePc: () => setLeaving(true), devices: 6, onDevices: noop, onSettings: noop };

  if (/^t0[12]|door-(code|ip|nocam|find|busy)/.test(state)) return (
    <Connect camera={null} noCamera={state === 'door-nocam' ? { text: '没有相机权限，扫不了码', onOpen: noop } : undefined} finding={state === 'door-find' ? '正在找上次那台电脑' : undefined}
      onFindAgain={state === 'door-find' ? undefined : noop} mode={mode} onMode={setMode} code={code} onCode={setCode} address={address} onAddress={setAddress} remembered busy={state === 'door-busy'}
      onConnect={noop} onSettings={noop}
      error={state === 't02' ? { title: '没有这个房间', text: '码每次开局都会换，看一眼电脑上现在的数字。平板和电脑还要连同一个 Wi-Fi。' } : undefined} />
  );
  if (/^t0[89]|^t51|door-dl/.test(state)) {
    const now: DownloadProps['state'] = state === 't09' ? 'done' : state === 't51' ? 'shortage' : state === 'door-dl-off' ? 'offline' : state === 'door-dl-fail' ? 'failed' : 'downloading';
    const at = state === 't09' ? [100, 100, 100, 100] : state === 'door-dl-start' ? [32, 0, 0, 0] : [100, 46, 0, 0];
    return <Download state={now} shortMb={37} freeMb={380} canRead={at[0] === 100} onRead={noop} onRetry={noop} onClean={noop} onDismissTip={noop} onSettings={noop}
      books={([['role', '角色本', '封-0'], ['cards', '线索卡', 'c5-0-f'], ['handbook', '手册', '册-1'], ['truth', '真相', '真-1']] as const).map(([key, label, image], k) => ({
        key, label, percent: at[k]!, image: state === 'door-dl-start' ? null : file(image), none: state === 'door-dl-off' && key === 'truth' }))} />;
  }
  const wait: WaitState | null = state === 't04' ? 'opened' : state === 'door-wait' ? 'waiting' : state === 'door-prep' ? 'preparing' : state === 'door-lost' ? 'reconnecting' : null;
  if (wait) return <><Wait bar={bar} state={wait} title={wait === 'waiting' ? '' : '请将我深埋'} cover={covers.get('请将我深埋')!} players={6} ready={{ role: true, cards: true, handbook: false, truth: false }}
    onPick={noop} onRetry={noop} onGames={noop} onDismissTip={noop} /><Leave visible={leaving} onLeave={noop} onStay={() => setLeaving(false)} /></>;
  const books = state === 'door-empty' || state === 'door-fail' || state === 'door-load' ? [] : BOOKS.filter(b => (state === 'door-two' ? b[1] === 5 : !size || b[1] === size)).map(([title, players, minutes]) => ({
    id: title, title, players, minutes: minutes || undefined, cover: covers.get(title)!, synopsis: title === '请将我深埋' ? '深夜零点半，六位失忆者在一片白雾笼罩的教学楼走廊中醒来。' : undefined,
    roles: Array.from({ length: players }, (_, k) => ({ name: `角色${k + 1}`, intro: '公开的人物介绍。' })) }));
  return <>
    <Shelf bar={{ ...bar, onAdmin: state === 'door-guest' ? noop : undefined, onRefresh: noop }} books={books} index={index} onIndex={setIndex} sizes={books.length ? [4, 5, 6] : []} size={size} onSize={n => { setSize(n); setIndex(0); }}
      here={state === 'door-guest' ? 4 : 6} state={state === 'door-fail' ? 'failed' : state === 'door-load' ? 'loading' : 'ready'} onReload={noop} canPick={state !== 'door-guest'} waitFor="等管理员选剧本" picked={picked} busy={false}
      holdMs={900} onHoldStart={noop} onHoldCancel={noop} onPick={() => setPicked(true)} onGames={noop} onDismissTip={noop} />
    <Leave visible={leaving} onLeave={noop} onStay={() => setLeaving(false)} />
  </>;
}
