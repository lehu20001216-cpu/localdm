import { androidGlassAlpha, talkInputBottom, v2ChatInputBottom, v2ChatListBottom, v2NavGap, v2NavMetrics } from '../src/components/androidLayout';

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

test('v2NavGap stays 56 on standard/16:10 tablets and tightens on compact Android widths', () => {
  expect(v2NavGap(1280)).toBe(56);
  expect(v2NavGap(1194)).toBe(56);
  expect(v2NavGap(800)).toBe(56);
  expect(v2NavGap(700)).toBe(36);
  expect(v2NavGap(600)).toBe(24);
});

test.each([false, true])('Android clear and regular glass remain distinct, dark=%s', dark => {
  const clear = androidGlassAlpha('clear', dark, 0.1, 0.1);
  const regular = androidGlassAlpha('regular', dark, 0.1, 0.1);
  expect(clear[0]).toBeLessThan(regular[0]);
  expect(clear[1]).toBeLessThan(regular[1]);
  expect(androidGlassAlpha('solid', dark, 0.96, 0.94)).toEqual([0.96, 0.94]);
});

test.each([1194, 768, 540])('P0-3: 7-tab bottom nav fits safely within %ipx width without overflow or dot overlap', width => {
  const labels = ['角色本', '线索', '手册', '对话', '私聊', '黑板', '时间线'];
  const totalChars = labels.reduce((sum, label) => sum + label.length, 0);
  const metrics = v2NavMetrics(width, labels.length);
  const totalWidth =
    totalChars * metrics.fontSize +
    labels.length * metrics.itemPaddingHorizontal * 2 +
    (labels.length - 1) * metrics.gap;

  // Must leave at least 12px safe margin on each side (24px total)
  expect(totalWidth).toBeLessThanOrEqual(width - 24);
  // Gap + horizontal item padding must clear the 7px unread dot without touching the next tab
  expect(metrics.gap + metrics.itemPaddingHorizontal * 2).toBeGreaterThan(Math.abs(metrics.dotRight) + 7);
  expect(v2NavGap(width, labels.length)).toBe(metrics.gap);
});
