import { samePalette } from '../../../design/tokens/runtimePalette';
import presets from '../../../design/tokens/runtime-presets.json';
import { parseTableUi } from '../src/data/models';
import { mergePalette } from '../src/theme/ThemeContext';
import { NIGHT_PALETTE, DAY_PALETTE } from '../src/theme/tokens';

// Native worklets are unavailable to Jest. Only isolate animation timing;
// parsing, palette validation, design tokens and ThemeContext stay real.
jest.mock('../src/theme/designEasing', () => ({ EASE: {} }));

describe('runtime palette on the authenticated tablet projection', () => {
  const {dark,light} = presets[0]!.themes;
  test('applies both color modes without losing non-theme slots', () => {
    const p = parseTableUi({paletteOverrides:{dark, light}}).paletteOverrides;
    expect(mergePalette(true, p)).toMatchObject({bg:dark.bg, ink:dark.ink, warn:NIGHT_PALETTE.warn});
    expect(mergePalette(false, p)).toMatchObject({bg:light.bg, on:light.onBrass, warn:DAY_PALETTE.warn});
  });
  test('a heartbeat with a fresh object does not invalidate both theme layers', () => {
    const current = {dark, light};
    expect(samePalette(current, {dark: {...dark}, light: {...light}})).toBe(true);
    expect(samePalette(current, {dark, light: {...light, line: dark.line}})).toBe(false);
    expect(samePalette(current, undefined)).toBe(false);
    expect(samePalette(undefined, undefined)).toBe(true);
  });
  test('older, malformed, incomplete or low contrast data cannot partially change either mode', () => {
    for (const payload of [undefined, '{', {dark}, {dark,light:{...light, ink:light.bg}},
      {dark:{...dark, title:dark.bg},light}, {dark:{...dark, bg:'url(no)'},light}, {dark,light, css:'none'}]) {
      const pair = parseTableUi({paletteOverrides:payload}).paletteOverrides;
      expect(mergePalette(true, pair)).toBe(NIGHT_PALETTE);
      expect(mergePalette(false, pair)).toBe(DAY_PALETTE);
    }
  });
});
