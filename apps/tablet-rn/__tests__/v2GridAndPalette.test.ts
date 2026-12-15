import presets from '../../../design/tokens/runtime-presets.json';
import { currentTablePalette, mergePalette } from '../src/theme/ThemeContext';
import { parseTableUi } from '../src/data/models';
import { gridCoverTitle } from '../src/v2/fanLayout';
import { resolveV2Colors } from '../src/v2/theme';

jest.mock('../src/theme/designEasing', () => ({ EASE: {} }));
jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => () => 0 } }));

test('铺开的卡背组名始终在内框中居中一列，保留完整字符', () => {
  for (const height of [113.25, 151, 178, 271.8, 320.4]) {
    const pitch = height * (height < 240 ? 0.126 : 0.1) * 1.14;
    const title = gridCoverTitle('甲乙丙𠮷戊己庚辛壬癸', height, pitch);
    expect(title).toMatch(/^甲乙丙𠮷.*…$/u);
    expect([...title].length * pitch).toBeLessThanOrEqual(height * 0.72);
    expect(gridCoverTitle('甲乙', height, pitch)).toBe('甲乙');
    expect(gridCoverTitle('甲\n乙', height, pitch)).toBe('甲 乙');
  }
});

test.each([true, false])('第二版只消费当前局和代次授权的日夜颜色，切出立即回落 %s', dark => {
  const {light, dark: night} = presets[0]!.themes;
  const ui = parseTableUi({ sessionId: 'live', contentGeneration: 7, paletteOverrides: { dark: night, light } });
  const active = mergePalette(dark, currentTablePalette('inGame', 'live', 7, ui));
  const tone = dark ? night : light;
  const colors = resolveV2Colors(dark, active);
  expect(colors).toMatchObject({bg: tone.bg, pop: tone.panel, glow: tone.high, acc: tone.brass, on: tone.onBrass, ink: tone.ink});
  for (const p of [
    currentTablePalette('inGame', 'live', 8, ui),
    currentTablePalette('inGame', 'other', 7, ui),
    currentTablePalette('waitingStory', 'live', 7, ui),
  ]) {
    const fallback = mergePalette(dark);
    expect(resolveV2Colors(dark, mergePalette(dark, p))).toMatchObject({bg: fallback.bg, glow: fallback.glow});
  }
});
