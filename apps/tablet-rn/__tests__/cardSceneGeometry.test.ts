import type { ClueCard } from '../src/data/models';
import {
  buildScenes,
  density,
  flatRows,
  projectCard,
  projectPoint,
  seenFraction,
  splitTitle,
  titleSize,
} from '../src/utils/cardScene';

const make = (n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      ({
        cardId: String(i),
        groupName: '组',
        displayName: '资料' + i,
        sourceOrder: i,
        isAvailable: true,
        hasBack: true,
        frontWidth: i % 2 ? 800 : 1500,
        frontHeight: i % 2 ? 1200 : 1000,
      }) as ClueCard,
  );

test.each([1, 4, 7, 24])('%i 张横竖混排，场景与平铺的宽高、顺序及拆幕边界', (n) => {
  const cards = make(n);
  for (const [w, h] of [
    [1194, 834],
    [834, 1194],
    [720, 570],
  ] as const) {
    const scenes = buildScenes([{ name: '组', cards }], w, h, 156);
    expect(scenes.flatMap((s) => s.items.map((o) => o.card))).toEqual(cards);
    if (n === 1) expect(scenes).toHaveLength(1);
    if (n === 24 && w === 720) expect(scenes.length).toBeGreaterThan(1);
    for (const scene of scenes) {
      expect(scene.group).toBe('组');
      expect(new Set(scene.items.map((o) => o.y)).size).toBeLessThanOrEqual(3);
      scene.items.forEach((box, i) => {
        expect(box.h).toBeGreaterThanOrEqual(90);
        expect(box.h).toBeLessThanOrEqual(156 * 1.38);
        expect(box.x - box.w / 2).toBeGreaterThan(0);
        expect(box.x + box.w / 2).toBeLessThan(w);
        const prev = scene.items[i - 1];
        if (prev && prev.y === box.y) expect(box.x - box.w / 2).toBeGreaterThan(prev.x + prev.w / 2);
        const p = projectCard(box, i, scene.items.length, scene.cy, scene.widest, w, h, 0, { x: 0, y: 0 }, 0);
        expect(p.ry * (box.x - w / 2)).toBeLessThanOrEqual(0);
        expect(p.seen).toBe(1);
        expect(
          projectCard(box, i, scene.items.length, scene.cy, scene.widest, w, h, 0, { x: 0, y: 0 }, 1).z,
        ).toBeGreaterThan(p.z);
      });
    }
    const width = w - 296;
    const rows = flatRows(cards, width, 156);
    expect(rows.flat().map((o) => o.card)).toEqual(cards);
    for (const row of rows) {
      expect(new Set(row.map((o) => o.height)).size).toBe(1);
      expect(row.reduce((x, o) => x + o.width, 26 * (row.length - 1))).toBeLessThanOrEqual(width + 0.01);
      row.forEach((o) => expect(o.width / o.height).toBeCloseTo(o.card.frontWidth! / o.card.frontHeight!));
    }
  }
});

test('所有牌共享同一消失点，侧叠、收拢、倾角与投影深度连续', () => {
  const center = projectPoint(500, 460, 200, 1000, 1000, { x: 0, y: 0 });
  expect(center.x).toBeCloseTo(500);
  expect(center.y).toBeCloseTo(460);
  const a = projectPoint(800, 500, 250, 1000, 1000, { x: 0, y: 0 });
  expect(a.scale).toBeCloseTo(1.25);
  expect(a.x).toBeCloseTo(875);
  expect(a.y).toBeCloseTo(510);
  const box = { x: 390, y: 480, w: 170, h: 150 };
  const frame = (d: number) => projectCard(box, 0, 4, 480, 170, 1194, 834, d, { x: 7, y: 4.5 }, 0);
  expect(frame(-1).x).toBeLessThan(80);
  expect(frame(1).x).toBeGreaterThan(1100);
  expect(frame(0.35).x).toBeGreaterThan(frame(0).x);
  expect(frame(0.35).seen).toBeLessThan(1);
  expect(frame(0.35001).x).toBeCloseTo(frame(0.35).x, 0);
});

test('前缀、超长组名、只有一组、无可用卡以及整组已看比例', () => {
  expect(splitTitle('第一轮-资料')).toEqual({ pre: '第一轮', main: '资料', round: '第一轮' });
  expect(splitTitle('第二幕资料').main).toBe('资料');
  expect(titleSize('资料', 1194, 834)).toBe(88);
  expect(titleSize('资料', 834, 1194)).toBe(80);
  expect(titleSize('资料'.repeat(100), 834, 1194) * 200 * 1.14).toBeLessThan(834);
  expect([density(10), density(500)]).toEqual([90, 340]);
  const cards = make(3);
  const hidden = { ...cards[2]!, isAvailable: false };
  const group = [cards[0]!, cards[1]!, hidden];
  expect(seenFraction(group, (id) => id === '0')).toBe(0.5);
  expect(seenFraction(group, () => true)).toBe(1);
  expect(buildScenes([{ name: '组', cards: [hidden] }], 1194, 834, 156)).toEqual([]);
  expect(
    flatRows(group, 816, 156)
      .flat()
      .map((i) => i.card.cardId),
  ).toEqual(['0', '1']);
});
