import { samePalette } from '../../../design/tokens/runtimePalette';
import presets from '../../../design/tokens/runtime-presets.json';
import { parseTableUi } from '../src/data/models';

describe('runtime palette on the authenticated tablet projection', () => {
  const {dark,light} = presets[0]!.themes;
  test('a heartbeat with a fresh object does not invalidate both theme layers', () => {
    const current = {dark, light};
    expect(samePalette(current, {dark: {...dark}, light: {...light}})).toBe(true);
    expect(samePalette(current, {dark, light: {...light, line: dark.line}})).toBe(false);
    expect(samePalette(current, undefined)).toBe(false);
    expect(samePalette(undefined, undefined)).toBe(true);
  });
  test('older, malformed, incomplete or low contrast data is dropped whole', () => {
    for (const payload of [undefined, '{', {dark}, {dark,light:{...light, ink:light.bg}},
      {dark:{...dark, title:dark.bg},light}, {dark:{...dark, bg:'url(no)'},light}, {dark,light, css:'none'}]) {
      expect(parseTableUi({paletteOverrides:payload}).paletteOverrides).toBeUndefined();
    }
  });
});
