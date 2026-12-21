import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import presets from '../../../design/tokens/runtime-presets.json';
import { currentTablePalette, mergePalette } from '../src/theme/ThemeContext';
import { parseTableUi } from '../src/data/models';
import { gridCoverTitle } from '../src/v2/fanLayout';
import { resolveV2Colors } from '../src/v2/theme';

jest.mock('../src/theme/designEasing', () => ({ EASE: {} }));
jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => () => 0 } }));

function parseRgba(color: string): [number, number, number, number] {
  if (color.startsWith('#')) {
    return [
      parseInt(color.slice(1, 3), 16),
      parseInt(color.slice(3, 5), 16),
      parseInt(color.slice(5, 7), 16),
      1,
    ];
  }
  const m = color.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!m) throw new Error(`Unsupported color format: ${color}`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function compositeOver(fg: string, bg: string): [number, number, number] {
  const [fr, fgC, fb, fa] = parseRgba(fg);
  const [br, bgC, bb] = parseRgba(bg);
  return [
    fr * fa + br * (1 - fa),
    fgC * fa + bgC * (1 - fa),
    fb * fa + bb * (1 - fa),
  ];
}

function rgbLuminance([r, g, b]: [number, number, number]): number {
  const [rl, gl, bl] = [r / 255, g / 255, b / 255].map(v =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * rl! + 0.7152 * gl! + 0.0722 * bl!;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = rgbLuminance(compositeOver(fg, bg));
  const l2 = rgbLuminance(compositeOver(bg, '#000000'));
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

test.each([true, false])('第三版固定日夜色板不随单本动态覆盖漂移（V5） %s', dark => {
  const {light, dark: night} = presets[0]!.themes;
  const ui = parseTableUi({ sessionId: 'live', contentGeneration: 7, paletteOverrides: { dark: night, light } });
  const active = mergePalette(dark, currentTablePalette('inGame', 'live', 7, ui));
  const expected = mergePalette(dark);
  const colors = resolveV2Colors(dark, active);
  expect(colors).toMatchObject({
    bg: expected.bg, pop: expected.panel, glow: expected.glow, acc: expected.brass, on: expected.on, ink: expected.ink,
    paper: expected.paper, paperInk: expected.paperInk,
  });
  for (const p of [
    currentTablePalette('inGame', 'live', 8, ui),
    currentTablePalette('inGame', 'other', 7, ui),
    currentTablePalette('waitingStory', 'live', 7, ui),
  ]) {
    expect(p).toBeUndefined();
    expect(resolveV2Colors(dark, mergePalette(dark, p))).toMatchObject({bg: expected.bg, glow: expected.glow});
  }
});

test('平板默认日夜主题对齐第三版固定灰绿日夜基色，无酒红回退或单本染色', () => {
  const defaultNight = mergePalette(true);
  const defaultDay = mergePalette(false);
  expect(defaultNight.bg).toBe('#1a2420');
  expect(defaultNight.panel).toBe('#26322d');
  expect(defaultNight.glow).toBe('#26322d');
  expect(defaultNight.brass).toBe('#e6d35a');
  expect(defaultNight.blobA).toBe('#26322d');
  expect(defaultNight.blobB).toBe('#1a2420');
  expect(defaultNight.blobC).toBe('#141c19');

  expect(defaultDay.bg).toBe('#dfe4dd');
  expect(defaultDay.panel).toBe('#eef1eb');
  expect(defaultDay.brass).toBe('#17201c');

  expect(resolveV2Colors(true, defaultNight)).toMatchObject({
    bg: '#1a2420',
    pop: '#26322d',
    glow: '#26322d',
    acc: '#e6d35a',
    on: '#17201c',
  });
  expect(resolveV2Colors(false, defaultDay)).toMatchObject({
    bg: '#dfe4dd',
    pop: '#eef1eb',
    acc: '#17201c',
    on: '#f3f5ef',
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

test('ink3 次级状态文字（>= 4.5:1）与 controlBorder 交互边框（>= 3:1）在默认与自定义色板下满足 WCAG AA', () => {
  const v2Cases = [
    resolveV2Colors(true),
    resolveV2Colors(false),
    ...presets.flatMap(preset => [
      resolveV2Colors(true, mergePalette(true, { dark: preset.themes.dark, light: preset.themes.light })),
      resolveV2Colors(false, mergePalette(false, { dark: preset.themes.dark, light: preset.themes.light })),
    ]),
  ];

  for (const c of v2Cases) {
    expect(contrastRatio(c.ink3, c.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.ink3, c.pop)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.controlBorder, c.bg)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(c.controlBorder, c.pop)).toBeGreaterThanOrEqual(3.0);
  }

  const semanticCases = [
    mergePalette(true),
    mergePalette(false),
    ...presets.flatMap(preset => [
      mergePalette(true, { dark: preset.themes.dark, light: preset.themes.light }),
      mergePalette(false, { dark: preset.themes.dark, light: preset.themes.light }),
    ]),
  ];

  for (const p of semanticCases) {
    expect(contrastRatio(p.ink3, p.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(p.ink3, p.panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(p.controlBorder, p.bg)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(p.controlBorder, p.panel)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(p.controlBorder, p.high)).toBeGreaterThanOrEqual(3.0);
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
