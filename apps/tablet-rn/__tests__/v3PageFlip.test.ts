import { firstPageOf, placePage, spreadOf, springStep } from '../src/v3/pageFlip';

test('两页并排时封面独占一边，之后 1|2、3|4', () => {
  expect([0, 1, 2, 3, 4, 5].map(p => spreadOf(p, true))).toEqual([0, 1, 1, 2, 2, 3]);
  expect([0, 1, 2, 3].map(s => firstPageOf(s, true))).toEqual([0, 1, 3, 5]);
  expect(firstPageOf(spreadOf(7, false), false)).toBe(7);
});

test('裁白边：正文框整个留在纸面里并居中，笔迹跟着原页放大', () => {
  const box = { x: 0.1, y: 0.2, width: 0.6, height: 0.5 }, ratio = 0.7;
  const at = placePage(box, ratio, 500, 700);
  expect(at.width / at.height).toBeCloseTo(ratio);
  const left = at.left + box.x * at.width, top = at.top + box.y * at.height;
  const right = left + box.width * at.width, bottom = top + box.height * at.height;
  expect(left).toBeGreaterThanOrEqual(-0.01);
  expect(top).toBeGreaterThanOrEqual(-0.01);
  expect(left).toBeCloseTo(500 - right);
  expect(top).toBeCloseTo(700 - bottom);
});

test('没有正文框或者框是坏的，就放整张原页', () => {
  const whole = { left: 0, top: 0, width: 490, height: 700 };
  for (const box of [null, { x: 0, y: 0, width: 0, height: 1 }]) {
    const at = placePage(box, 0.7, 490, 700);
    for (const key of ['left', 'top', 'width', 'height'] as const) expect(at[key]).toBeCloseTo(whole[key]);
  }
});

test('弹簧一定停在终点，不会越过书脊', () => {
  for (const [from, v, to] of [[60, 0, 180], [150, -900, 0], [20, 900, 0]] as [number, number, number][]) {
    let s = { angle: from, velocity: v, done: false }, n = 0;
    while (!s.done && n++ < 400) {
      s = springStep(s.angle, s.velocity, to, 1 / 120);
      expect(s.angle).toBeGreaterThanOrEqual(0);
      expect(s.angle).toBeLessThanOrEqual(180);
    }
    expect(s.angle).toBe(to);
    expect(n).toBeLessThan(160);
  }
});
