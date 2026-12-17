import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import presets from '../../../design/tokens/runtime-presets.json';
import { currentTablePalette, mergePalette } from '../src/theme/ThemeContext';
import { parseTableUi } from '../src/data/models';
import { gridCoverTitle } from '../src/v2/fanLayout';
import { resolveV2Colors } from '../src/v2/theme';

jest.mock('../src/theme/designEasing', () => ({ EASE: {} }));
jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => () => 0 } }));

function hexLuminance(hex: string): number {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = rgb.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(a: string, b: string): number {
  const l1 = hexLuminance(a);
  const l2 = hexLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'demo') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectTsFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) results.push(full);
  }
  return results;
}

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
  expect(colors).toMatchObject({
    bg: tone.bg, pop: tone.panel, glow: tone.high, acc: tone.brass, on: tone.onBrass, ink: tone.ink,
    paper: tone.paper, paperInk: tone.paperInk,
  });
  for (const p of [
    currentTablePalette('inGame', 'live', 8, ui),
    currentTablePalette('inGame', 'other', 7, ui),
    currentTablePalette('waitingStory', 'live', 7, ui),
  ]) {
    const fallback = mergePalette(dark);
    expect(resolveV2Colors(dark, mergePalette(dark, p))).toMatchObject({bg: fallback.bg, glow: fallback.glow});
  }
});

test('平板默认日夜主题对齐第二版深墨绿基色，无酒红回退或酒红背景光斑', () => {
  const defaultNight = mergePalette(true);
  const defaultDay = mergePalette(false);
  expect(defaultNight.bg).toBe('#090C0B');
  expect(defaultNight.panel).toBe('#131816');
  expect(defaultNight.glow).toBe('#46564F');
  expect(defaultNight.brass).toBe('#EDD19A');
  expect(defaultNight.blobA).toBe('#46564F');
  expect(defaultNight.blobB).toBe('#1E2623');
  expect(defaultNight.blobC).toBe('#131816');

  expect(defaultDay.bg).toBe('#EBE8E1');
  expect(defaultDay.panel).toBe('#F5F3ED');
  expect(defaultDay.brass).toBe('#7C5A1C');

  expect(resolveV2Colors(true, defaultNight)).toMatchObject({
    bg: '#090C0B',
    pop: '#131816',
    glow: '#46564F',
    acc: '#EDD19A',
    on: '#1C150A',
  });
  expect(resolveV2Colors(false, defaultDay)).toMatchObject({
    bg: '#EBE8E1',
    pop: '#F5F3ED',
    acc: '#7C5A1C',
    on: '#FFFAF0',
  });
});

test('语义纸色、封印字色、画笔色与封面降级色在日夜与自定义剧本色板下保持可读对比度', () => {
  const cases = [
    { dark: true, c: resolveV2Colors(true) },
    { dark: false, c: resolveV2Colors(false) },
    ...presets.flatMap(preset => [
      { dark: true, c: resolveV2Colors(true, mergePalette(true, { dark: preset.themes.dark, light: preset.themes.light })) },
      { dark: false, c: resolveV2Colors(false, mergePalette(false, { dark: preset.themes.dark, light: preset.themes.light })) },
    ]),
  ];
  for (const { dark, c } of cases) {
    expect(contrastRatio(c.paper, c.paperInk)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.paperEye, c.paperEyeInk)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.paperNightRead, c.paperNightReadInk)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.pen.ink, c.pop)).toBeGreaterThanOrEqual(4.5);
    if (dark) {
      expect(contrastRatio(c.pen.ink, c.paperNightRead)).toBeGreaterThanOrEqual(4.5);
    }
    expect(c.pen.ink).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(c.pen.brass).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(c.pen.red).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(c.modelClaude).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(c.coverPalettes.length).toBeGreaterThanOrEqual(6);
  }
});

test('src/v2 与 src/v2-pages 非 demo 文件除 theme.tsx 外零残留 APP_COLORS / COLORS 引用', () => {
  const files = [
    ...collectTsFiles(join(__dirname, '../src/v2')),
    ...collectTsFiles(join(__dirname, '../src/v2-pages')),
  ].filter(f => !f.endsWith('/src/v2/theme.tsx') && !f.endsWith('\\src\\v2\\theme.tsx'));

  const violations: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    if (/\b(APP_COLORS|COLORS)\b/.test(content)) {
      violations.push(file);
    }
  }
  expect(violations).toEqual([]);
});
