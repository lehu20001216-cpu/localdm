import { androidGlassAlpha, talkInputBottom } from '../src/components/androidLayout';

test('adjustResize avoids adding Android keyboard height twice', () => {
  expect(talkInputBottom(true, 0)).toBe(12);
  expect(talkInputBottom(false, 0)).toBe(94);
  expect(talkInputBottom(false, 300)).toBe(312);
});

test.each([false, true])('Android clear and regular glass remain distinct, dark=%s', dark => {
  const clear = androidGlassAlpha('clear', dark, 0.1, 0.1);
  const regular = androidGlassAlpha('regular', dark, 0.1, 0.1);
  expect(clear[0]).toBeLessThan(regular[0]);
  expect(clear[1]).toBeLessThan(regular[1]);
  expect(androidGlassAlpha('solid', dark, 0.96, 0.94)).toEqual([0.96, 0.94]);
});
