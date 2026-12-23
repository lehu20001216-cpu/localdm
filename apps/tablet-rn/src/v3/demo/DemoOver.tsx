import type { ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { MBTI_AVATARS } from '../../data/mbtiAvatars';
import { asset } from '../../screens/avatars';
import type { Device } from '../Devices';
import { Devices } from '../Devices';
import { Faces, type FacesProps } from '../Faces';
import { Phase, type PhaseProps } from '../Phase';
import { Seat } from '../Seat';
import type { SwapBook } from '../Swap';
import { Takeover } from '../Takeover';

/** 局内弹层的样张：t34、t41、t42、t43、t45、t46，over- 开头的是其余状态。 */
export const isOver = (state: string) => /^(t34|t4[12356]|over-)/.test(state);

const noop = () => {};
const PHASES = ['上篇阅本', '自我介绍', '下篇阅本', '第一轮搜证', '补充调查', '第一次讨论', '第二轮搜证', '集中讨论', '投票', '复盘'];
const BOOKS = [['血色唐人街', 6, '剧-唐人街'], ['瑾园孤花', 6, '剧-瑾园'], ['年轮', 5, ''], ['孽岛疑云', 5, ''], ['加个V呗', 4, ''], ['请将我深埋', 6, '剧-深埋']] as const;

export function DemoOver({ state, file, names }: { state: string; file: (name: string) => ImageSource; names: readonly string[] }) {
  const [open, setOpen] = useState(true);
  const [face, setFace] = useState('role:0');
  const [listing, setListing] = useState(false);
  useEffect(() => { if (state === 't46' || state === 'over-two') setListing(true); }, [state]);
  const [at, setAt] = useState(state === 'over-pre' ? -1 : state === 'over-last' ? 9 : state === 'over-first' ? 0 : 3);
  const [paused, setPaused] = useState(state === 'over-pause');
  const [taking, setTaking] = useState(state === 't45');
  const bare = state === 'over-bare';
  const devices: Device[] = names.map((name, k) => ({ id: String(k), name, face: bare ? null : file(`脸-${k}`), isSelf: k === 1, isAdmin: k === 0, online: state === 't42' || k !== 3 }));
  const books: SwapBook[] = BOOKS.map(([title, players, cover]) => ({ id: title, title, players, cover: cover ? file(cover) : null }));
  const faces = (onClose: () => void): FacesProps => ({
    visible: true, target: state === 'over-host' ? 'host' : 'me', selectedId: face, modelLabel: 'claude/opus-5.5', busy: state === 'over-busy', error: state === 'over-err' ? '照片没传上去，再试一次' : null,
    featured: [...(state === 'over-host' ? [{ id: 'codex', label: '模型', kind: 'model' as const }] : []), ...names.map((label, k) => ({ id: `role:${k}`, label, kind: 'image' as const, source: file(`脸-${k}`) }))],
    mbti: MBTI_AVATARS.map(row => ({ id: row.id, label: row.label, kind: 'image', source: asset(row.source) })), onSelect: setFace, onPickPhoto: noop, onReset: () => setFace('role:0'), onClose,
  });
  const takeover = <Takeover visible={taking} onClose={() => setTaking(false)} onSubmit={async pin => { await new Promise(done => setTimeout(done, 600)); return pin === '391000' ? { ok: true, isAdmin: true, code: 'OK', message: '' } : { ok: false, isAdmin: false, code: 'INVALID_PIN', message: '接管码不对，还能试 4 次' }; }} />;
  const close = () => setOpen(false);
  if (/^(t34|over-(host|busy|err))/.test(state)) return open ? <Faces {...faces(close)} /> : null;
  if (/^(t43|over-bare)/.test(state)) return <Seat visible={open} name={names[0]!} face={bare ? null : file('脸-0')} art={bare ? null : file('画-0')} faces={faces} address="192.168.1.20" onChangePc={noop} onSettings={noop} onRelease={close} onClose={close} />;
  if (/^(t42|t45|over-away)/.test(state)) return <><Devices visible={open && !taking} devices={devices} onClose={close} onTakeover={() => setTaking(true)} />{takeover}</>;
  const phase: PhaseProps = {
    visible: open, onClose: close, scope: `${at}${paused}`, isAdmin: state !== 'over-guest', admins: names[0]!, phases: state === 'over-long' ? PHASES.map(x => `${x}和一个很长很长的环节名字`) : PHASES, current: at, paused,
    hint: at === 3 ? '每人三次行动点，不能查自己那张人物卡，抽到的必须公开。' : undefined, devices, checkpoints: state === 'over-gate' ? 2 : 0,
    correction: state === 'over-fix' ? { text: '主持人提议退回上一环节，先把没读完的读完。', onConfirm: noop, onDismiss: noop } : null, feedback: state === 'over-fix' ? '电脑没回应，再试一次' : null,
    primary: at >= 9 ? { hint: '按住', label: '结束这一局', end: true, onDone: noop } : { hint: at < 0 ? '按住' : '按住进入', label: at < 0 ? '开始这一局' : PHASES[at + 1]!, onDone: () => setAt(at + 1) },
    speech: state === 't41' ? { paused: false, onToggle: noop } : null, off: key => key === 'reveal' && at < 8, onAskSwap: () => setListing(true), books: listing ? (state === 'over-two' ? books.slice(2, 4) : books) : null, onSwap: () => setListing(false), onCloseSwap: () => setListing(false),
    onCommand: key => { if (key === 'pause') setPaused(!paused); if (key === 'revert') setAt(at - 1); }, onTakeover: state === 'over-guest' ? () => setTaking(true) : undefined,
  };
  return <><Phase {...phase} />{takeover}</>;
}
