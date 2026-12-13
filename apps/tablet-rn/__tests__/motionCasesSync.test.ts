import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 防手改：`__tests__/generated/motionCases.generated.ts` 必须与生成器输出逐字节一致。
 *
 * 生成器在 docs/ui-redesign/parity/tools/spec/gen-tablet-motion-tests.mjs，
 * 数据源是 parity/spec/*.json 加 tablet-map.json。改了 spec 或映射表之后必须重新生成。
 * 生成器内部还会与 `src/theme/designSpec.generated.ts` 的 MOTION 对账，
 * 两处口径不一致时生成器直接失败（不会生成一份和组件不同的期望值）。
 */
const designRoot: string = require('../scripts/design-source.cjs');
const APP_ROOT = path.resolve(__dirname, '..');
const OUT = path.join(APP_ROOT, '__tests__/generated/motionCases.generated.ts');
const GEN = path.join(designRoot, 'parity/tools/spec/gen-tablet-motion-tests.mjs');

describe('动效用例数据同步', () => {
  it('生成器存在且带贝塞尔自测', () => {
    expect(fs.existsSync(GEN)).toBe(true);
    expect(fs.existsSync(path.join(path.dirname(GEN), 'tablet-map.json'))).toBe(true);
    expect(() =>
      execFileSync(process.execPath, [GEN, '--selftest'], { cwd: APP_ROOT, encoding: 'utf8' }),
    ).not.toThrow();
  });

  it('motionCases.generated.ts 与生成器输出一字不差', () => {
    const raw = execFileSync(process.execPath, [GEN, '--stdout'], {
      cwd: APP_ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    const generated = raw.replace(/\r\n/g, '\n');
    const current = fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n');
    // MOTION_OWNERS 由生成器扫源码得到，另一个 worker 改组件时它会合法地变化，
    // 不参与逐字节比较（用例数据、采样值、顺序仍逐字节比）。
    const stripOwners = (text: string) => {
      const start = text.indexOf('export const MOTION_OWNERS');
      const end = text.indexOf('export const MOTION_CASES');
      if (start < 0 || end < 0) return text;
      return `${text.slice(0, start)}export const MOTION_OWNERS = <dynamic>;\n\n${text.slice(end)}`;
    };
    const a = stripOwners(current).split('\n');
    const b = stripOwners(generated).split('\n');
    const limit = Math.max(a.length, b.length);
    let diff = '';
    for (let i = 0; i < limit; i += 1) {
      if (a[i] !== b[i]) {
        diff = `第 ${i + 1} 行：\n  文件里 = ${JSON.stringify(a[i])}\n  生成器 = ${JSON.stringify(b[i])}`;
        break;
      }
    }
    expect(diff).toBe('');
    expect(stripOwners(current)).toBe(stripOwners(generated));
  });

  it('生成文件里带「自动生成，勿手改」标记', () => {
    expect(fs.readFileSync(OUT, 'utf8').slice(0, 200)).toContain('自动生成，勿手改');
  });
});
