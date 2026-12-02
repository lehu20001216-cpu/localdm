import { getPhaseGroups, getPhaseProgress } from '../src/utils/phaseGroups';

function makePhases(...titles: string[]) {
  return titles.map((title) => ({ title, status: 'Upcoming' }));
}

test('八环以内共用一段进度线，空路线没有分组', () => {
  expect(getPhaseGroups([])).toEqual([]);
  expect(getPhaseGroups(makePhases('序章', '第一幕', '第二幕', '终章')))
    .toEqual([{ label: '全剧', start: 0, end: 4 }]);
});

test('没有幕次标记的 28 环均匀分成五段，覆盖全部环节', () => {
  expect(getPhaseGroups(makePhases(...Array.from({ length: 28 }, (_, i) => `环节 ${i + 1}`))))
    .toEqual([
      { label: '第 1 段', start: 0, end: 6 },
      { label: '第 2 段', start: 6, end: 11 },
      { label: '第 3 段', start: 11, end: 17 },
      { label: '第 4 段', start: 17, end: 22 },
      { label: '第 5 段', start: 22, end: 28 },
    ]);
});

test('明确的幕次前缀决定边界，同幕的后续标记延续当前分组', () => {
  expect(getPhaseGroups(makePhases(
    '开场说明', '第一幕 · 阅读', '分发材料', '第一幕 · 讨论', '补充发言',
    '第二幕 · 阅读', '整理线索', '讨论', '投票', '终章 · 揭晓', '收尾',
  ))).toEqual([
    { label: '开篇', start: 0, end: 1 },
    { label: '第一幕', start: 1, end: 5 },
    { label: '第二幕', start: 5, end: 9 },
    { label: '终章', start: 9, end: 11 },
  ]);
});

test('总进度使用当前环序号，超出流程的值限制在有效区间', () => {
  expect(getPhaseProgress(0, 0)).toBe(0);
  expect(getPhaseProgress(8, 28)).toBe(8 / 28);
  expect(getPhaseProgress(29, 28)).toBe(1);
});
