import { androidGlassAlpha, talkInputBottom, v2ChatInputBottom, v2ChatListBottom } from '../src/components/androidLayout';

test('adjustResize avoids adding Android keyboard height twice', () => {
  expect(talkInputBottom(true, 0)).toBe(12);
  expect(talkInputBottom(false, 0)).toBe(94);
  expect(talkInputBottom(false, 300)).toBe(312);
});

test('v2ChatInputBottom drops bottom-nav gap when Android IME is open and preserves iOS inset', () => {
  expect(v2ChatInputBottom(true, 0, 16)).toBe(12);
  expect(v2ChatInputBottom(false, 0, 0)).toBe(72);
  expect(v2ChatInputBottom(false, 0, 16)).toBe(88);
  expect(v2ChatInputBottom(false, 300, 16)).toBe(312);
});

test('v2ChatListBottom tracks resting, Android IME, and iPadOS keyboard states', () => {
  expect(v2ChatListBottom(true, 0, 16)).toBe(148);
  expect(v2ChatListBottom(false, 0, 0)).toBe(208);
  expect(v2ChatListBottom(false, 0, 12)).toBe(220);
  expect(v2ChatListBottom(false, 360, 12)).toBe(508);
});

test.each([false, true])('Android clear and regular glass remain distinct, dark=%s', dark => {
  const clear = androidGlassAlpha('clear', dark, 0.1, 0.1);
  const regular = androidGlassAlpha('regular', dark, 0.1, 0.1);
  expect(clear[0]).toBeLessThan(regular[0]);
  expect(clear[1]).toBeLessThan(regular[1]);
  expect(androidGlassAlpha('solid', dark, 0.96, 0.94)).toEqual([0.96, 0.94]);
});
