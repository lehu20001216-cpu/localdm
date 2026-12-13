import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 杠杆 4 的守卫（第一层）：生成结果同步 + 与设计稿原文逐字一致。
 *
 * 生成器在 `scripts/gen-design-keyframes.mjs`，数据源是设计稿的 `@keyframes` 原文。
 * 这两件事都必须成立：
 * 1. `designKeyframes.generated.ts` 与生成器输出一字不差（不许手改数据）；
 * 2. 生成文件里每条 `css` 字段与设计稿同名 `@keyframes` 原文逐字相同（不许「接近」设计稿）。
 */
const designRoot: string = require('../scripts/design-source.cjs');
const APP_ROOT = path.resolve(__dirname, '..');
const OUT = path.join(APP_ROOT, 'src/theme/designKeyframes.generated.ts');
const GEN = path.join(APP_ROOT, 'scripts/gen-design-keyframes.mjs');
const DESIGN_SRC = path.join(designRoot, '_work/all.src.html');

function readStyleText(html: string): string {
  const out: string[] = [];
  const re = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) out.push(match[1] as string);
  return out.join('\n');
}

/** 从设计稿里抽同名 @keyframes 的原文（与生成器同一归一化口径：去掉换行缩进）。 */
function designKeyframeTexts(): Map<string, string> {
  const source = readStyleText(fs.readFileSync(DESIGN_SRC, 'utf8'));
  const out = new Map<string, string>();
  const re = /@keyframes\s+([A-Za-z0-9_-]+)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const name = match[1] as string;
    const open = match.index + match[0].length - 1;
    let depth = 0;
    let end = open;
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = source.slice(open + 1, end);
    out.set(name, `@keyframes ${name}{${body}}`.replace(/\s*\n\s*/g, ''));
    re.lastIndex = end;
  }
  return out;
}

describe('设计关键帧生成结果同步', () => {
  it('生成器存在且自测通过（单位 / transform / 选择器转换）', () => {
    expect(fs.existsSync(GEN)).toBe(true);
    expect(() =>
      execFileSync(process.execPath, [GEN, '--selftest'], { cwd: APP_ROOT, encoding: 'utf8' }),
    ).not.toThrow();
  });

  it('designKeyframes.generated.ts 与生成器输出一字不差', () => {
    const raw = execFileSync(process.execPath, [GEN, '--stdout'], {
      cwd: APP_ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const generated = raw.replace(/\r\n/g, '\n');
    const current = fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n');
    const a = current.split('\n');
    const b = generated.split('\n');
    const limit = Math.max(a.length, b.length);
    let diff = '';
    for (let i = 0; i < limit; i += 1) {
      if (a[i] !== b[i]) {
        diff = `第 ${i + 1} 行：\n  文件里 = ${JSON.stringify(a[i])}\n  生成器 = ${JSON.stringify(b[i])}`;
        break;
      }
    }
    expect(diff).toBe('');
    expect(current).toBe(generated);
  });

  it('生成文件里带「自动生成，勿手改」标记', () => {
    expect(fs.readFileSync(OUT, 'utf8').slice(0, 200)).toContain('自动生成，勿手改');
  });

  it('生成文件里每条关键帧的 css 原文与设计稿逐字相同', () => {
    const design = designKeyframeTexts();
    // 生成文件是数据模块：用正则读回 css 字段，避免把 TS 当模块 require
    const text = fs.readFileSync(OUT, 'utf8');
    const entries = [...text.matchAll(/"([A-Za-z0-9_]+)": \{\n    css: ("(?:[^"\\]|\\.)*")/g)];
    expect(entries.length).toBeGreaterThanOrEqual(78);
    const mismatched: string[] = [];
    for (const entry of entries) {
      const name = entry[1] as string;
      const css = JSON.parse(entry[2] as string) as string;
      const expected = design.get(name);
      if (!expected) mismatched.push(`${name}: 设计稿里没有这条 @keyframes`);
      else if (expected !== css) mismatched.push(`${name}:\n  设计稿 = ${expected}\n  生成   = ${css}`);
    }
    expect(mismatched).toEqual([]);
  });

  it('生成文件里的关键帧覆盖设计稿全部 @keyframes（78 条）', () => {
    const design = designKeyframeTexts();
    const text = fs.readFileSync(OUT, 'utf8');
    const missing = [...design.keys()].filter((name) => !text.includes(`"${name}": {`));
    expect(missing).toEqual([]);
    expect(design.size).toBe(78);
  });
});
