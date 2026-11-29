import { parseScratchInk, scratchInkKey, scratchPoint, loadScratchInk, saveScratchInk } from '../src/data/androidScratchInk';

test('草稿页按局、代、角色、页隔离且按比例保存笔迹', async () => {
  const a = scratchInkKey('s_1', 'r', 'scratch_1');
  const b = scratchInkKey('s_2', 'r', 'scratch_1');
  const c = scratchInkKey('s_1', 'r', 'scratch_2');
  expect(new Set([a,b,c]).size).toBe(3);
  expect(scratchPoint(50, 100, 100, 200)).toEqual({x: .5, y: .5});
  expect(scratchPoint(5, 5, 0, 10)).toBeNull();
  expect(parseScratchInk('bad')).toEqual([]);
  expect(parseScratchInk('[[{"x":2,"y":0}]]')).toEqual([]);
  await saveScratchInk(a, [[{x:.5,y:.5}]]);
  expect(await loadScratchInk(a)).toEqual([[{x:.5,y:.5}]]);
  expect(await loadScratchInk(b)).toEqual([]);
  expect(await loadScratchInk(c)).toEqual([]);
  await saveScratchInk(a, []);
  expect(await loadScratchInk(a)).toEqual([]);
});
