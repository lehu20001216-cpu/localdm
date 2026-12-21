import { samePalette } from '../../../design/tokens/runtimePalette';
import presets from '../../../design/tokens/runtime-presets.json';
import { parseTableUi } from '../src/data/models';
import { currentTablePalette, mergePalette } from '../src/theme/ThemeContext';
import { NIGHT_PALETTE, DAY_PALETTE } from '../src/theme/tokens';

// Native worklets are unavailable to Jest. Only isolate animation timing;
// parsing, palette validation, design tokens and ThemeContext stay real.
jest.mock('../src/theme/designEasing', () => ({ EASE: {} }));

describe('runtime palette on the authenticated tablet projection', () => {
  const {dark,light} = presets[0]!.themes;
  test('keeps third-edition fixed night/day palettes regardless of per-book paletteOverrides (V5)', () => {
    const p = parseTableUi({paletteOverrides:{dark, light}}).paletteOverrides;
    expect(mergePalette(true, p)).toBe(NIGHT_PALETTE);
    expect(mergePalette(false, p)).toBe(DAY_PALETTE);
    expect(mergePalette(true, p)).toMatchObject({bg:NIGHT_PALETTE.bg, ink:NIGHT_PALETTE.ink, warn:NIGHT_PALETTE.warn});
    expect(mergePalette(false, p)).toMatchObject({bg:DAY_PALETTE.bg, on:DAY_PALETTE.on, warn:DAY_PALETTE.warn});
  });
  test('currentTablePalette always returns undefined and both modes remain fixed across stage switches', () => {
    const payload = { sessionId: 'live', contentGeneration: 7, paletteOverrides: { dark, light } };
    const table = parseTableUi(payload);
    const live = currentTablePalette('inGame', 'live', 7, table);
    expect(live).toBeUndefined();
    expect(mergePalette(true, live)).toBe(NIGHT_PALETTE);
    expect(mergePalette(false, live)).toBe(DAY_PALETTE);
    for (const pair of [
      currentTablePalette('connect', 'live', 7, table),
      currentTablePalette('waitingStory', 'live', 7, table),
      currentTablePalette('inGame', null, 7, table),
      currentTablePalette('inGame', 'other', 7, table),
      currentTablePalette('inGame', 'live', 8, table),
      currentTablePalette('inGame', 'live', 7, parseTableUi({ ...payload, paletteOverrides: undefined })),
    ]) {
      expect(mergePalette(true, pair)).toBe(NIGHT_PALETTE);
      expect(mergePalette(false, pair)).toBe(DAY_PALETTE);
    }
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
