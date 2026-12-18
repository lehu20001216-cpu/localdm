import { CardInspectionQueue, inspectionKey } from '../src/data/cardInspections';
import { getPref, resetMemoryKeyValueStore } from '../src/data/storage';
import { cardFaceAspectRatio, parseClueCard, type ClueCard } from '../src/data/models';
import type { TabletApi } from '../src/data/api';
import { clueMentions, extractClueFacets, groupPath, matchesClue, matchesClueFilters } from '../src/utils/clueIndex';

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

test('extractClueFacets 去重提取回合与人物，扁平组名返回空数组', () => {
  const structured = [
    card('第一轮随身物品-小甲', 1),
    card('第一轮随身物品-小甲', 2),
    card('第一轮随身物品-小乙', 3),
    card('第二轮环境线索', 4),
    card('深入线索', 5),
  ];
  expect(extractClueFacets(structured)).toEqual({
    rounds: ['第一轮', '第二轮'],
    persons: ['小甲', '小乙'],
  });
  expect(extractClueFacets([{ group: '第一轮随身物品-小甲' }, { group: '第二轮随身物品-小乙' }])).toEqual({
    rounds: ['第一轮', '第二轮'],
    persons: ['小甲', '小乙'],
  });
  expect(extractClueFacets([card('深入线索', 1), card('警方卷宗', 2), card('图册-51-55', 3)])).toEqual({
    rounds: [],
    persons: [],
  });
});

test('matchesClueFilters 组合已读、收藏、回合、人物与搜索，且不泄露未翻开正文', () => {
  const c = { ...card('第一轮随身物品-小甲', 2), inspected: true, inspectedText: '隐藏密信内容' };
  expect(matchesClueFilters(c, { read: 'opened', bookmarkedOnly: true, round: '第一轮', person: '小甲', query: '密信' }, { opened: true, bookmarked: true })).toBe(true);
  expect(matchesClueFilters(c, { read: 'new', bookmarkedOnly: true }, { opened: true, bookmarked: true })).toBe(false);
  expect(matchesClueFilters(c, { bookmarkedOnly: true }, { opened: true, bookmarked: false })).toBe(false);
  expect(matchesClueFilters(c, { round: '第二轮' }, { opened: true, bookmarked: true })).toBe(false);
  expect(matchesClueFilters(c, { person: '小乙' }, { opened: true, bookmarked: true })).toBe(false);
  // 未翻开卡片严禁读取正文
  const blocked = Object.defineProperty({ ...c }, 'inspectedText', { get: () => { throw Error('not authorized'); } });
  expect(matchesClueFilters(blocked, { read: 'new', round: '第一轮', person: '小甲', query: '密信' }, { opened: false, bookmarked: true })).toBe(false);
  expect(matchesClueFilters(blocked, { read: 'new', round: '第一轮', person: '小甲', query: '小甲2' }, { opened: false, bookmarked: true })).toBe(true);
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

test('clueMentions 缓存编译后的正则并保持精确匹配、消歧与尾数标签一致性', () => {
  const digitSuffixCard = card('房间1', 2);
  const cards = [...list, digitSuffixCard];
  const sample = '请看深入线索 4、小甲的第2张、第二轮环境线索03、以及房间12和房间1-2。';

  const first = clueMentions(sample, cards);
  const second = clueMentions(sample, cards);
  expect(second).toEqual(first);
  expect(first.map(m => m.card)).toEqual([list[0], list[1], list[2], digitSuffixCard, digitSuffixCard]);
  // 无数字文本快速返回空数组
  expect(clueMentions('这里没有任何编号引用', cards)).toEqual([]);
  // 同一 cards 数组再次调用对不同文本也能重置 lastIndex 正确命中
  expect(clueMentions('深入线索 4 和 深入线索 04', cards).map(m => [m.from, m.to, m.card.cardId])).toEqual([
    [0, 6, 'id4'],
    [9, 16, 'id4'],
  ]);
});
