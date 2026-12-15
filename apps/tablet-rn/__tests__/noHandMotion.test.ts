import { COLORS, LEADING, SHAPE, SPACE, SURFACE, TYPE_SCALE } from '../src/theme/semantic.generated';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 锁住「组件里不准手写设计数字」。
 *
 * 规则（本轮 ROUND3 定）：
 * 1. `duration:` / `delay:` 后面不准出现数字字面量，`withDelay(N, …)` 同理，
 *    `Easing.bezier(...)` 的四个数也不准直接写。组件只能用 `design.ts` 的
 *    `timing('语义名')` / `dur()` / `del()` / `EASE`，或 `appMotion.ts` 的 `APP_MOTION`。
 * 2. 颜色十六进制 / rgb(a) 字面量只能出现在 `src/theme/appColors.ts` 及两份生成的主题文件里。
 * 3. 白名单：动效里的 0 与 1（非设计值，如"从 0 到 1 的进度"），以及数组下标。
 *
 * 说明：设计数字来自 parity/spec 和 paletale.tokens.json 生成的两份主题文件；
 * 设计稿没有覆盖的应用内微反馈集中在 `appMotion.ts`，两处都在 `src/theme/` 下，
 * 所以主题层允许出现数字，组件层不允许。
 */
const APP_ROOT = path.resolve(__dirname, '..');
const THEME_DIR = path.join(APP_ROOT, 'src/theme');
/** 第二版界面自己的主题层 */
const V2_THEME = path.join(APP_ROOT, 'src/v2/theme.tsx');
/** 允许写颜色字面量的文件（各自文件头写明了理由）。 */
const COLOR_ALLOWED = [
  // 生成文件：颜色字面量的唯一合法来源
  path.join(THEME_DIR, 'designSpec.generated.ts'),
  path.join(THEME_DIR, 'semantic.generated.ts'),
  // 应用自有色出口：颜色字面量只允许出现在「批准例外」段，由本文件末尾的专项断言守住
  path.join(THEME_DIR, 'appColors.ts'),
  // alpha() 在这里把设计色拼成 rgba(…)，是全仓唯一的 rgba 字符串构造函数
  path.join(THEME_DIR, 'design.ts'),
  // 第二版界面的颜色只在这一处，数值来自第二版设计稿
  V2_THEME,
];
/** 动效数字允许出现的目录：设计规格与应用自有微交互都在这一层。 */
const isThemeFile = (file: string) => file.startsWith(THEME_DIR) || file === V2_THEME;
/** 非设计值白名单：0 / 1 这类表示进度端点的数字。 */
const VALUE_WHITELIST = new Set(['0', '1']);

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      out.push(...listSourceFiles(full));
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

const FILES = [...listSourceFiles(path.join(APP_ROOT, 'src')), path.join(APP_ROOT, 'App.tsx')].filter(
  (file) => fs.existsSync(file),
);

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

/** 把数组下标 `[0]` 之类排除掉，避免误报"从生成文件里取第几个数"。 */
function stripIndexAccess(source: string): string {
  return source.replace(/\[\s*\d+\s*\]/g, '[i]');
}

describe('组件里不准手写设计数字', () => {
  it('产品语义色、排版和间距均与令牌原稿一致，不再按旧色值命名等价别名', () => {
    const source = JSON.parse(fs.readFileSync(path.resolve(APP_ROOT, '../../design/tokens/paletale.tokens.json'), 'utf8'));
    for (const [theme, mode] of [['dark', 'night'], ['light', 'day']] as const) {
      const colors = COLORS[mode];
      for (const role of ['deep', 'bg', 'panel', 'high', 'ink', 'ink2', 'ink3', 'line'] as const) {
        expect(colors[role]).toBe(source[theme][role].$value.hex);
      }
      expect(SURFACE[mode]).toEqual([colors.deep, colors.bg, colors.panel, colors.high]);
    }
    for (const role of ['display', 'title', 'section', 'body', 'meta', 'tabular'] as const) {
      expect(TYPE_SCALE[role]).toBe(source.shared['type-' + role].$value.value);
    }
    expect(Object.values(SPACE)).toEqual([4, 8, 12, 16, 20, 24, 28, 32]);
    for (const role of ['meta', 'control', 'body', 'prose'] as const) {
      expect(LEADING[role]).toBe(source.shared['lead-' + role].$value.value);
    }
    expect(SHAPE.touch).toBeGreaterThanOrEqual(44);
    expect(SHAPE.androidTouch).toBeGreaterThanOrEqual(48);
    const app = fs.readFileSync(path.join(THEME_DIR, 'appColors.ts'), 'utf8');
    expect(app).not.toMatch(/tint[\dA-F]{6}: [ND]\.(?:deep|bg|panel|high|ink[23]?|line|text),/);
  });

  it('扫描范围覆盖组件与入口', () => {
    expect(FILES.length).toBeGreaterThan(20);
    expect(FILES.some((f) => f.endsWith(path.join('src', 'screens', 'ReaderScreen.tsx')))).toBe(true);
  });

  it('duration / delay 里没有数字字面量（主题层除外）', () => {
    const violations: string[] = [];
    for (const file of FILES) {
      if (isThemeFile(file)) continue;
      const text = stripIndexAccess(fs.readFileSync(file, 'utf8'));
      const pattern = /\b(?:duration|delay)\s*:\s*(-?\d+(?:\.\d+)?)/g;
      for (const match of text.matchAll(pattern)) {
        const value = match[1] ?? '';
        if (VALUE_WHITELIST.has(value)) continue;
        violations.push(`${path.relative(APP_ROOT, file)}:${lineOf(text, match.index ?? 0)} ${match[0]}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('withDelay 的第一个参数不是数字字面量（主题层除外）', () => {
    const violations: string[] = [];
    for (const file of FILES) {
      if (isThemeFile(file)) continue;
      const text = stripIndexAccess(fs.readFileSync(file, 'utf8'));
      const pattern = /\b(safeWithDelay|withDelay)\(\s*(-?\d+(?:\.\d+)?)/g;
      for (const match of text.matchAll(pattern)) {
        const value = match[2] ?? '';
        if (VALUE_WHITELIST.has(value)) continue;
        violations.push(`${path.relative(APP_ROOT, file)}:${lineOf(text, match.index ?? 0)} ${match[0]}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('Easing.bezier 的四个数不是字面量（主题层除外）', () => {
    const violations: string[] = [];
    for (const file of FILES) {
      if (isThemeFile(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const pattern = /Easing\.bezier\(([^)]*)\)/g;
      for (const match of text.matchAll(pattern)) {
        const args = (match[1] ?? '').trim();
        // 允许 ...bezierParams('name') / ...EASE 之类；只要出现裸数字就算违规
        if (!/(?<![\w.$])-?\d/.test(args.replace(/\[\s*\d+\s*\]/g, ''))) continue;
        violations.push(`${path.relative(APP_ROOT, file)}:${lineOf(text, match.index ?? 0)} Easing.bezier(${args})`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('颜色字面量只在生成文件与 alpha() 里', () => {
    const violations: string[] = [];
    for (const file of FILES) {
      if (COLOR_ALLOWED.includes(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      // `rgb(${…})` / `rgba(${…})` 是插值构造（亮度换算等），不是颜色字面量，跳过
      const pattern = /#[0-9a-fA-F]{3,8}\b|\brgba?\((?!\$)/g;
      for (const match of text.matchAll(pattern)) {
        violations.push(`${path.relative(APP_ROOT, file)}:${lineOf(text, match.index ?? 0)} ${match[0]}`);
      }
    }
    expect(violations).toEqual([]);
  });

  // ---- 第四轮堵后门 / 第五轮批准例外：两个「应用自有」文件只放行具名例外键 ----
  const stripComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const stripStrings = (source: string) => source.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''");

  type Block = { code: string[]; raw: string[]; outsideCode: string[] };
  /**
   * 取出 BEGIN/END 之间的行，并校验每条例外都写了依据。
   * 块注释换成等量空行再切行，既保留行号对齐，又能让「依据」注释仍被读到。
   */
  function exceptionBlock(file: string, label: string): Block {
    const source = fs.readFileSync(file, 'utf8');
    const rawLines = source.split('\n');
    const codeLines = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).split('\n');
    const begin = codeLines.findIndex((l) => l.includes('BEGIN APPROVED-EXCEPTIONS'));
    const end = codeLines.findIndex((l) => l.includes('END APPROVED-EXCEPTIONS'));
    expect({ label, marked: begin >= 0 && end > begin }).toEqual({ label, marked: true });
    const code = codeLines.slice(begin + 1, end);
    const raw = rawLines.slice(begin + 1, end);
    const outsideCode = [...codeLines.slice(0, begin), ...codeLines.slice(end + 1)];
    // 每条例外前面（同一行或上方 4 行的注释块）必须写明依据，否则「例外」会变成新的后门
    const entries = code.map((line, i) => ({ line, i })).filter((row) => /^\s{2}\S+\s*:/.test(row.line));
    expect({ label, entries: entries.length }).not.toEqual({ label, entries: 0 });
    const noReason = entries
      .filter((row) => !raw.slice(Math.max(0, row.i - 4), row.i + 1).join('\n').includes('依据：'))
      .map((row) => row.line);
    expect({ label, noReason }).toEqual({ label, noReason: [] });
    return { code, raw, outsideCode };
  }

  it('appColors.ts 的颜色字面量只在「批准例外」段里，且每条注明依据', () => {
    const file = path.join(THEME_DIR, 'appColors.ts');
    const { code, outsideCode } = exceptionBlock(file, 'appColors');
    const colorRe = /#[0-9a-fA-F]{3,8}\b|\brgba?\((?!\$)/;
    expect(outsideCode.filter((line) => colorRe.test(line))).toEqual([]);
    // 例外段里的颜色字面量必须都是具名键的值（`key: '#…'`），不允许散落
    const values = code.filter((l) => /^\s{2}\S+\s*:\s*'#[0-9a-fA-F]{3,8}'/.test(l));
    expect(values.length).toBeGreaterThan(0);
    expect(code.filter((l) => /#[0-9a-fA-F]{3,8}/.test(l)).length).toBe(values.length);
  });

  it('appMotion.ts 的数字只在「批准例外」段里，且每条注明依据', () => {
    const file = path.join(THEME_DIR, 'appMotion.ts');
    const { code, outsideCode } = exceptionBlock(file, 'appMotion');
    const numbersOf = (text: string) => [...stripStrings(text).matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => m[0]);
    expect(outsideCode.flatMap(numbersOf)).toEqual([]);
    expect(code.flatMap(numbersOf).length).toBeGreaterThan(0);
  });
});
