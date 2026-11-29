import { getMeteorPage, pickMeteorPage } from '../src/data/meteorPage';
import { resetMemoryKeyValueStore } from '../src/data/storage';

test('流星页限定在第二页到末页', () => {
  expect(pickMeteorPage(1)).toBeNull();
  expect(pickMeteorPage(5, () => 0)).toBe(2);
  expect(pickMeteorPage(5, () => 0.999)).toBe(5);
});

test('同一局角色保持选页，换局重新抽取', async () => {
  resetMemoryKeyValueStore();
  expect(await getMeteorPage('s1', 'r', 5, () => 0)).toBe(2);
  expect(await getMeteorPage('s1', 'r', 5, () => 0.999)).toBe(2);
  expect(await getMeteorPage('s2', 'r', 5, () => 0.999)).toBe(5);
});
