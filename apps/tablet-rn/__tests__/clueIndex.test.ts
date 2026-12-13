import { CardInspectionQueue, inspectionKey } from '../src/data/cardInspections';
import { getPref, resetMemoryKeyValueStore } from '../src/data/storage';
import { cardFaceAspectRatio, parseClueCard, type ClueCard } from '../src/data/models';
import type { TabletApi } from '../src/data/api';
import { clueMentions, groupPath, matchesClue } from '../src/utils/clueIndex';

function card(groupName: string, sourceOrder: number): ClueCard {
  return { cardId: 'id' + sourceOrder, groupName, displayName: String(sourceOrder).padStart(2, '0'),
    sourceOrder, hasBack: true, isAvailable: true };
}
const list = [card('深入线索', 4), card('第一轮随身物品-小甲', 2), card('第二轮环境线索', 3)];

test('三级目录、未知组名、连续简称和编号；不能命中另一张卡', () => {
  expect(groupPath(list[1]!.groupName)).toEqual({ round: '第一轮', category: '随身物品', person: '小甲' });
  expect(groupPath('图册-51-55')).toEqual({ round: '', category: '图册-51-55', person: '' });
  for (const [i, term] of ['深入4', '小甲2', '二轮环境3'].entries()) {
    expect(list.filter(c => matchesClue(c, term, false))).toEqual([list[i]]);
  }
  expect(clueMentions('深入线索 4、小甲的第2张、第二轮环境线索03', list).map(m => m.card)).toEqual(list);
  expect(clueMentions('深入线索 40、数字4、未知组1', list)).toEqual([]);
  expect(clueMentions('小甲2', [...list, card('第二轮随身物品-小甲', 2)])).toEqual([]);
});

test('正文搜索防止未翻、旧角色、手工已看与无授权数据混入', () => {
  const c = { ...list[1]!, inspected: true, inspectedText: '测试正文' };
  expect(matchesClue(c, '正文', true)).toBe(true);
  const blocked = Object.defineProperty({ ...c }, 'inspectedText', { get: () => { throw Error('not authorized'); } });
  expect(matchesClue(blocked, '正文', false)).toBe(false);
  expect(parseClueCard({ ...c, inspected: false }).inspectedText).toBeNull();
  const shape = { ...c, frontWidth: 6, frontHeight: 9, backWidth: 9, backHeight: 6 };
  expect(cardFaceAspectRatio(shape, false)).toBe(6 / 9);
  expect(cardFaceAspectRatio(shape, true)).toBe(9 / 6);
});

const scope = { sessionId: 'unique', generation: 9, roleId: 'r', claimEpoch: 4 };
const ack = (status: number, roleId = 'r') => ({ status, text: async () =>
  JSON.stringify({ ok: true, inspected: true, cardId: 'a', roleId, claimEpoch: 4 }) });
beforeEach(resetMemoryKeyValueStore);

test('掉线、重启、错误回执和 503 保留第一次时间；重登匹配后补报并去重', async () => {
  const inspect = jest.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(ack(503))
    .mockResolvedValueOnce(ack(200, 'wrong')).mockResolvedValue(ack(200));
  const api = { base: 'localhost', device: 'one', inspectCard: inspect, clearEtags: jest.fn() } as unknown as TabletApi;
  const first = new CardInspectionQueue(api, scope, () => true, jest.fn());
  await first.enqueue('a', 'chat');
  expect(first.has('a')).toBe(true);
  for (const override of [{ generation: 10 }, { claimEpoch: 5 }, { roleId: 'x' }, { sessionId: 'other' }]) {
    const other = new CardInspectionQueue(api, { ...scope, ...override }, () => true, jest.fn());
    await other.flush();
    expect(other.has('a')).toBe(false);
  }
  expect(inspect).toHaveBeenCalledTimes(1);
  const restored = new CardInspectionQueue(api, scope, () => true, jest.fn());
  await restored.flush();
  await restored.flush();
  expect(await getPref(inspectionKey(api, scope))).not.toBeNull();
  await Promise.all([restored.flush(), restored.enqueue('a', 'cards')]);
  await restored.flush();
  expect(inspect).toHaveBeenCalledTimes(4);
  expect(inspect.mock.calls[0][2].firstSeenAt).toMatch(/Z$/);
  for (const call of inspect.mock.calls) expect(call).toEqual(inspect.mock.calls[0]);
  expect(await getPref(inspectionKey(api, scope))).toBeNull();
});

test.each([403, 409])('旧身份被拒绝 %i 后不再投递给新角色', async status => {
  const inspect = jest.fn().mockResolvedValue(ack(status));
  const api = { base: 'localhost', device: 'one', inspectCard: inspect } as unknown as TabletApi;
  const queue = new CardInspectionQueue(api, scope, () => true, jest.fn());
  await queue.enqueue('a', 'whisper');
  await queue.flush();
  expect(inspect).toHaveBeenCalledTimes(1);
  expect(queue.has('a')).toBe(false);
});
