import { chineseNumber, slidingFan, slidingSlot, staticFan, verticalColumns } from '../src/v2/fanLayout';

const land = { width: 1050, height: 560, maxCard: 430 };
const tall = { width: 770, height: 900, maxCard: 470 };
const same = (n: number) => Array.from({ length: n }, () => 0.72);

describe('线索扇形', () => {
  it.each([1, 2, 6, 8])('%i 张都排在可用宽度里', n => {
    for (const size of [land, tall]) {
      const { cardHeight, slots } = staticFan(same(n), size);
      expect(slots).toHaveLength(n);
      expect(cardHeight).toBeLessThanOrEqual(size.maxCard);
      const half = (cardHeight * 0.72) / 2;
      for (const slot of slots) expect(Math.abs(slot.x) + half).toBeLessThanOrEqual(size.width / 2 + 1);
    }
  });

  it('竖屏六张分两把，横屏三张一把', () => {
    expect(new Set(staticFan(same(6), tall).slots.map(slot => Math.sign(slot.y))).size).toBe(2);
    expect(staticFan(same(3), land).cardHeight).toBe(430);
  });

  it.each([9, 10, 33])('%i 张能从第一张拨到最后一张', n => {
    const width = 1070;
    const { centers, max } = slidingFan(same(n), 330, width);
    expect(slidingSlot(centers[0]!, 0, width).x).toBeGreaterThan(-width / 2);
    expect(slidingSlot(centers[n - 1]!, max, width).x).toBeLessThan(width / 2);
    expect(Math.abs(slidingSlot(centers[n - 1]!, 0, width).rotate)).toBeLessThanOrEqual(12.8);
  });

  it('空组不报错', () => {
    expect(staticFan([], land).slots).toEqual([]);
    expect(slidingFan([], 330, 1070).max).toBe(0);
  });
});

it('竖排长简介分列，标点不落列首', () => {
  const text = '甲乙丙丁戊己庚辛壬，癸子丑寅卯辰巳。';
  const columns = verticalColumns(text, 9);
  expect(columns.join('')).toBe(text);
  expect(columns.every(column => !'，。'.includes(column[0]!))).toBe(true);
  expect(verticalColumns('一二\n三四', 10)).toEqual(['一二', '三四']);
});

it('环节数字写成中文', () => {
  expect([1, 10, 15, 20, 28].map(chineseNumber)).toEqual(['一', '十', '十五', '二十', '二十八']);
});
