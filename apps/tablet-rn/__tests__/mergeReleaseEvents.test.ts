import type { PublicMessage } from '../src/data/models';
import { mergeReleaseEvents } from '../src/utils/mergeReleaseEvents';

test('连发的材料合成一行，一份都不漏；隔着别的消息不合并', () => {
  const msg = (sequence: number, text: string, kind = 'FlowEvent') => ({ sequence, text, kind }) as PublicMessage;
  const shown = mergeReleaseEvents([
    msg(1, '已进入「搜证」。'), msg(2, '已发放：甲'), msg(3, '已发放：乙'), msg(4, '已发放：丙'),
    msg(5, '大家看一下', 'HostReply'), msg(6, '已发放：丁'),
  ]);
  expect(shown.map((m) => [m.sequence, m.text])).toEqual([
    [1, '已进入「搜证」。'], [2, '已发放：甲、乙、丙'], [5, '大家看一下'], [6, '已发放：丁'],
  ]);
});
